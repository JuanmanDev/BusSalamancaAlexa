/**
 * The geometry behind the Echo Show map: which piece of Salamanca a screen shows and where a
 * coordinate lands on it.
 *
 * APL has no map component and no JavaScript, so the Echo Show gets a picture of the map (the
 * base tiles with routes and stops drawn on top, rendered here) and places each bus over it at a
 * position computed with the same Web Mercator maths as the tiles. Everything is in dp: a 256 dp
 * tile is drawn from a 512 px "@2x" tile, so the picture stays sharp on every Echo Show.
 *
 * Kept free of Nuxt imports so `node --test` can check it directly.
 */

export const TILE_SIZE = 256

/** The area served, with room around it. Requests outside it are refused rather than rendered. */
export const SALAMANCA_BOUNDS = { west: -5.80, south: 40.90, east: -5.55, north: 41.03 }

export const MIN_ZOOM = 11
export const MAX_ZOOM = 17

/** Largest picture asked for, in dp (an Echo Show 21 is 1920×1080 dp). */
export const MAX_SIDE = 1920

export interface MapFrame {
    /** Centre of the picture. */
    lat: number
    lng: number
    /** Integer zoom: the tiles are used at their own scale, never resampled. */
    zoom: number
    /** Size of the picture in dp. */
    width: number
    height: number
}

export interface LatLng { lat: number, lng: number }

export interface Point { x: number, y: number }

/** Position of a coordinate on the whole world at `zoom`, in dp. */
export function worldPoint(lat: number, lng: number, zoom: number): Point {
    const scale = TILE_SIZE * 2 ** zoom
    const sin = Math.min(Math.max(Math.sin(lat * Math.PI / 180), -0.9999), 0.9999)
    return {
        x: (lng + 180) / 360 * scale,
        y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * scale,
    }
}

/** World position of the picture's top-left corner. */
export function frameOrigin(frame: MapFrame): Point {
    const centre = worldPoint(frame.lat, frame.lng, frame.zoom)
    return { x: centre.x - frame.width / 2, y: centre.y - frame.height / 2 }
}

/** Where a coordinate lands on the picture, in dp from its top-left corner. */
export function project(frame: MapFrame, lat: number, lng: number): Point {
    const origin = frameOrigin(frame)
    const p = worldPoint(lat, lng, frame.zoom)
    return { x: p.x - origin.x, y: p.y - origin.y }
}

/** True when the point is on the picture, or within `margin` dp of its edge. */
export function isInside(frame: MapFrame, p: Point, margin = 0): boolean {
    return p.x >= -margin && p.y >= -margin && p.x <= frame.width + margin && p.y <= frame.height + margin
}

/**
 * The frame that shows every point, as close as possible, with `padding` dp clear at the edges.
 * Integer zoom, so the result can be a little wider than it has to be.
 */
export function fitFrame(points: LatLng[], width: number, height: number, padding = 24, maxZoom = 16): MapFrame {
    if (!points.length) throw new Error('fitFrame needs at least one point')
    let south = Infinity, north = -Infinity, west = Infinity, east = -Infinity
    for (const p of points) {
        south = Math.min(south, p.lat); north = Math.max(north, p.lat)
        west = Math.min(west, p.lng); east = Math.max(east, p.lng)
    }
    const usableW = Math.max(1, width - 2 * padding)
    const usableH = Math.max(1, height - 2 * padding)

    let zoom = MIN_ZOOM
    for (let z = Math.min(maxZoom, MAX_ZOOM); z >= MIN_ZOOM; z--) {
        const a = worldPoint(north, west, z)
        const b = worldPoint(south, east, z)
        if (b.x - a.x <= usableW && b.y - a.y <= usableH) { zoom = z; break }
    }

    // Centre on the middle of the box in projected space, not in degrees.
    const a = worldPoint(north, west, zoom)
    const b = worldPoint(south, east, zoom)
    const centre = unproject({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, zoom)
    return { ...centre, zoom, width: Math.round(width), height: Math.round(height) }
}

/** The coordinate at a world position (inverse of `worldPoint`). */
export function unproject(p: Point, zoom: number): LatLng {
    const scale = TILE_SIZE * 2 ** zoom
    const lng = p.x / scale * 360 - 180
    const n = Math.PI - 2 * Math.PI * p.y / scale
    const lat = 180 / Math.PI * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)))
    return { lat, lng }
}

/** The frame of a scene made for the part above the card, grown downwards to the whole picture. */
export function growDown(frame: MapFrame, height: number): MapFrame {
    const centre = worldPoint(frame.lat, frame.lng, frame.zoom)
    return { ...frame, ...unproject({ x: centre.x, y: centre.y + (height - frame.height) / 2 }, frame.zoom), height }
}

/** Tiles covering the frame, each with where its top-left corner goes on the picture (dp). */
export function tilesFor(frame: MapFrame): { x: number, y: number, z: number, left: number, top: number }[] {
    const origin = frameOrigin(frame)
    const count = 2 ** frame.zoom
    const firstX = Math.floor(origin.x / TILE_SIZE)
    const firstY = Math.floor(origin.y / TILE_SIZE)
    const lastX = Math.floor((origin.x + frame.width - 1e-9) / TILE_SIZE)
    const lastY = Math.floor((origin.y + frame.height - 1e-9) / TILE_SIZE)
    const tiles = []
    for (let ty = firstY; ty <= lastY; ty++) {
        if (ty < 0 || ty >= count) continue
        for (let tx = firstX; tx <= lastX; tx++) {
            tiles.push({
                x: ((tx % count) + count) % count,
                y: ty,
                z: frame.zoom,
                left: Math.round(tx * TILE_SIZE - origin.x),
                top: Math.round(ty * TILE_SIZE - origin.y),
            })
        }
    }
    return tiles
}

/**
 * Reads a frame from query parameters, or explains what is wrong with them. The picture and the
 * bus positions are both addressed by the frame, so both routes validate it the same way.
 */
export function parseFrame(query: Record<string, unknown>): { frame: MapFrame } | { error: string } {
    const num = (key: string) => Number(Array.isArray(query[key]) ? (query[key] as unknown[])[0] : query[key])
    const lat = num('lat'), lng = num('lng'), zoom = num('z'), width = num('w'), height = num('h')
    if (![lat, lng, zoom, width, height].every(Number.isFinite)) return { error: 'lat, lng, z, w and h are required numbers' }
    if (!Number.isInteger(zoom) || zoom < MIN_ZOOM || zoom > MAX_ZOOM) return { error: `z must be an integer from ${MIN_ZOOM} to ${MAX_ZOOM}` }
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 64 || height < 64 || width > MAX_SIDE || height > MAX_SIDE) {
        return { error: `w and h must be integers from 64 to ${MAX_SIDE}` }
    }
    const b = SALAMANCA_BOUNDS
    if (lat < b.south || lat > b.north || lng < b.west || lng > b.east) return { error: 'the centre must be in Salamanca' }
    return { frame: { lat, lng, zoom, width, height } }
}

/** The query string that addresses a frame, coordinates rounded so equal frames share a cache key. */
export function frameQuery(frame: MapFrame): string {
    return `lat=${frame.lat.toFixed(5)}&lng=${frame.lng.toFixed(5)}&z=${frame.zoom}&w=${frame.width}&h=${frame.height}`
}

/** Drops points closer than `tolerance` dp to the line through their neighbours (Douglas–Peucker). */
export function simplify(points: Point[], tolerance: number): Point[] {
    if (points.length <= 2) return points
    const keep = new Uint8Array(points.length)
    keep[0] = 1; keep[points.length - 1] = 1
    const stack: [number, number][] = [[0, points.length - 1]]
    while (stack.length) {
        const [first, last] = stack.pop()!
        const a = points[first]!, b = points[last]!
        const dx = b.x - a.x, dy = b.y - a.y
        const len2 = dx * dx + dy * dy
        let worst = -1, worstDist = tolerance
        for (let i = first + 1; i < last; i++) {
            const p = points[i]!
            let dist: number
            if (len2 === 0) {
                dist = Math.hypot(p.x - a.x, p.y - a.y)
            } else {
                const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2))
                dist = Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy))
            }
            if (dist > worstDist) { worst = i; worstDist = dist }
        }
        if (worst >= 0) {
            keep[worst] = 1
            stack.push([first, worst], [worst, last])
        }
    }
    return points.filter((_, i) => keep[i])
}
