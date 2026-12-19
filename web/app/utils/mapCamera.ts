/**
 * Where to put the camera so a set of points fills the map "window" of the page.
 *
 * The map is one full-screen canvas behind the page; each page leaves a window (MapPreview)
 * through which it is seen, and the rest of the canvas is covered by cards. Framing therefore
 * means: the zoom that fits the points in the window, and the padding that puts the camera's
 * centre in the middle of that window.
 *
 * MapLibre can do both, but `fitBounds`/`cameraForBounds` add the padding left by the previous
 * camera move to the one asked for, and offset the centre by the requested padding only — so
 * after any move with a different padding, the zoom or the centre came out wrong (the old code
 * subtracted the paddings, which fixed the zoom but shifted the centre by half the difference,
 * and read the padding mid-animation when a flight was still running). Computing the camera here,
 * from the window alone, and handing MapLibre an explicit centre, zoom and padding removes that
 * dependency on whatever the map was doing before.
 *
 * Pure functions, Web Mercator with MapLibre's 512 px tiles; no DOM, no MapLibre.
 */

export interface Insets { top: number, right: number, bottom: number, left: number }
export interface LngLatPoint { lng: number, lat: number }

export interface CameraRequest {
    points: LngLatPoint[]
    /** Map canvas size in CSS px. */
    width: number
    height: number
    /**
     * The window, as distances from each edge of the canvas to the window's edge (can be negative
     * or larger than the canvas while the window is scrolled partly or fully out of view).
     */
    window: Insets
    /** Space to keep between the points and the window's edge, on each side. */
    margin: number
    bearing?: number
    /** Zoom for a single point (or points that all coincide). */
    zoom?: number
    maxZoom?: number
    minZoom?: number
}

export interface Camera {
    center: [number, number]
    zoom: number
    bearing: number
    /** Padding to hand to MapLibre: never negative, always leaves room for the map. */
    padding: Insets
}

const TILE_SIZE = 512
const DEFAULT_SINGLE_ZOOM = 16
const DEFAULT_MAX_ZOOM = 17
const DEFAULT_MIN_ZOOM = 0
/** Smallest window, in px, worth framing into (smaller windows frame as if they were this big). */
const MIN_WINDOW = 48

export function isValidPoint(p: LngLatPoint | null | undefined): p is LngLatPoint {
    return !!p && Number.isFinite(p.lng) && Number.isFinite(p.lat)
        && Math.abs(p.lat) <= 85 && Math.abs(p.lng) <= 180
        && !(p.lng === 0 && p.lat === 0)
}

export function project(p: LngLatPoint): { x: number, y: number } {
    const x = (p.lng + 180) / 360 * TILE_SIZE
    const sin = Math.sin(p.lat * Math.PI / 180)
    const y = (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * TILE_SIZE
    return { x, y }
}

export function unproject(x: number, y: number): LngLatPoint {
    const lng = x / TILE_SIZE * 360 - 180
    const n = Math.PI - 2 * Math.PI * y / TILE_SIZE
    const lat = 180 / Math.PI * Math.atan(Math.sinh(n))
    return { lng, lat }
}

function rotate(x: number, y: number, radians: number) {
    const cos = Math.cos(radians)
    const sin = Math.sin(radians)
    return { x: x * cos - y * sin, y: x * sin + y * cos }
}

/**
 * Padding MapLibre accepts for a window: MapLibre throws on negative insets, and centres the
 * camera in the padded area — so a window partly off-screen is clamped to its visible part, and
 * one with no visible part keeps a sliver of canvas on the side where it is.
 */
export function clampPadding(window: Insets, margin: number, width: number, height: number): Insets {
    const p = {
        top: Math.max(0, window.top + margin),
        bottom: Math.max(0, window.bottom + margin),
        left: Math.max(0, window.left + margin),
        right: Math.max(0, window.right + margin),
    }
    const shrink = (a: number, b: number, size: number): [number, number] => {
        const room = Math.max(0, size - 1)
        if (a + b <= room) return [a, b]
        const total = a + b
        return total > 0 ? [a / total * room, b / total * room] : [0, 0]
    }
    ;[p.top, p.bottom] = shrink(p.top, p.bottom, height)
    ;[p.left, p.right] = shrink(p.left, p.right, width)
    // Floor, so two halves of a shrunk pair never add up to more than the room they share.
    return {
        top: Math.floor(p.top),
        bottom: Math.floor(p.bottom),
        left: Math.floor(p.left),
        right: Math.floor(p.right),
    }
}

/** The window's own size in px (what the points must fit in), whatever part of it is visible. */
export function windowSize(req: Pick<CameraRequest, 'width' | 'height' | 'window' | 'margin'>) {
    const w = req.width - req.window.left - req.window.right - 2 * req.margin
    const h = req.height - req.window.top - req.window.bottom - 2 * req.margin
    return { width: Math.max(MIN_WINDOW, w), height: Math.max(MIN_WINDOW, h) }
}

export function computeCamera(req: CameraRequest): Camera | null {
    if (!(req.width > 0) || !(req.height > 0)) return null
    const points = req.points.filter(isValidPoint)
    if (!points.length) return null

    const bearing = req.bearing ?? 0
    const maxZoom = req.maxZoom ?? DEFAULT_MAX_ZOOM
    const minZoom = req.minZoom ?? DEFAULT_MIN_ZOOM
    const padding = clampPadding(req.window, req.margin, req.width, req.height)
    const radians = -bearing * Math.PI / 180

    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
    for (const p of points) {
        const w = project(p)
        const r = rotate(w.x, w.y, radians)
        minX = Math.min(minX, r.x); maxX = Math.max(maxX, r.x)
        minY = Math.min(minY, r.y); maxY = Math.max(maxY, r.y)
    }
    const centerRotated = { x: (minX + maxX) / 2, y: (minY + maxY) / 2 }
    const centerWorld = rotate(centerRotated.x, centerRotated.y, -radians)
    const center = unproject(centerWorld.x, centerWorld.y)

    const spanX = maxX - minX
    const spanY = maxY - minY
    let zoom: number
    if (spanX < 1e-9 && spanY < 1e-9) {
        zoom = req.zoom ?? DEFAULT_SINGLE_ZOOM
    } else {
        const size = windowSize(req)
        const scaleX = spanX > 1e-9 ? size.width / spanX : Infinity
        const scaleY = spanY > 1e-9 ? size.height / spanY : Infinity
        zoom = Math.min(Math.log2(Math.min(scaleX, scaleY)), maxZoom)
    }
    zoom = Math.max(minZoom, zoom)

    return { center: [center.lng, center.lat], zoom, bearing, padding }
}

/**
 * Where each point lands on the canvas for a camera, in CSS px — the inverse check of
 * `computeCamera`, used by the tests and by the on-device verification.
 */
export function screenPosition(p: LngLatPoint, camera: Camera, width: number, height: number) {
    const scale = Math.pow(2, camera.zoom)
    const c = project({ lng: camera.center[0], lat: camera.center[1] })
    const w = project(p)
    const radians = -camera.bearing * Math.PI / 180
    const d = rotate((w.x - c.x) * scale, (w.y - c.y) * scale, radians)
    const cx = (camera.padding.left + width - camera.padding.right) / 2
    const cy = (camera.padding.top + height - camera.padding.bottom) / 2
    return { x: cx + d.x, y: cy + d.y }
}
