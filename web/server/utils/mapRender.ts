/**
 * Renders the Echo Show map picture: base tiles, the routes of the lines shown and their stops.
 *
 * Buses are not in the picture. They move every few seconds and the Echo Show draws them itself
 * on top (see the skill's MapAPL), so one picture serves a whole session and caches well: it only
 * depends on the frame, the lines drawn and the stop highlighted.
 *
 * Base tiles are OpenStreetMap's standard raster tiles, fetched by this server only (never by the
 * devices) and kept on disk for a month, so each street is downloaded once: Salamanca at the zooms
 * used is a few hundred tiles, well inside the OSM tile usage policy. The dark theme is the same
 * tiles in inverted greys, which reads like the website's dark map. Another provider can be set
 * with NUXT_MAP_TILE_URL (`{z}/{x}/{y}` template) and NUXT_MAP_TILE_PX (256, or 512 for @2x).
 * CARTO's basemaps, the obvious choice, now answer "API KEY REQUIRED" tiles without a key.
 */
import { createHash } from 'node:crypto'
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'
import { getLineColorHex } from '../../app/utils/bus'
import { project, simplify, tilesFor, TILE_SIZE, type MapFrame, type Point } from './mapFrame'

const DATA_DIR = process.env.NUXT_DATA_DIR || '/data'
const TILE_DIR = join(DATA_DIR, 'tiles')
const PICTURE_DIR = join(DATA_DIR, 'alexa-maps')

const TILE_URL = process.env.NUXT_MAP_TILE_URL || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png'
const TILE_PX = Number(process.env.NUXT_MAP_TILE_PX) || 256
const USER_AGENT = 'BusSalamanca/1.0 (+https://bussalamanca.juanman.tech; Echo Show map)'

/** Device pixels per dp in the picture: routes and stops stay sharp on every Echo Show. */
export const PICTURE_SCALE = 2

/** A picture is redrawn after a day, so route changes reach the screens without a deploy. */
const PICTURE_TTL_MS = 24 * 60 * 60 * 1000
/** Base tiles barely change; a month keeps the load on the tile server negligible. */
const TILE_TTL_MS = 30 * 24 * 60 * 60 * 1000

export type MapTheme = 'dark' | 'light'

const THEMES: Record<MapTheme, { background: string, stopFill: string, stopRing: string, casing: string, look: (s: sharp.Sharp) => sharp.Sharp }> = {
    dark: {
        background: '#151515',
        stopFill: '#1f2937',
        stopRing: '#e5e7eb',
        casing: '#000000',
        look: s => s.greyscale().negate({ alpha: false }).linear(0.85, 8),
    },
    light: {
        background: '#f2efe9',
        stopFill: '#ffffff',
        stopRing: '#374151',
        casing: '#ffffff',
        look: s => s,
    },
}

export interface RouteLine {
    lineId: string
    /** One polyline per direction. */
    paths: { lat: number, lng: number }[][]
}

export interface MapStop {
    id: string
    lat: number
    lng: number
    lines: string[]
}

export interface PictureRequest {
    frame: MapFrame
    theme: MapTheme
    routes: RouteLine[]
    stops: MapStop[]
    /** Drawn larger, with a ring, on top of everything. */
    highlightStop?: string
    /** Routes of these lines are drawn bold; the rest thin and faded. Empty: all bold. */
    focusLines?: string[]
    /** false: something is missing (the routes), so the picture must not be kept. */
    cacheable?: boolean
}

const inflight = new Map<string, Promise<Buffer | null>>()

async function fresh(path: string, ttl: number): Promise<boolean> {
    try {
        return Date.now() - (await stat(path)).mtimeMs < ttl
    } catch {
        return false
    }
}

/** One base tile, from disk when we have it, or `null` when the tile server cannot be reached. */
async function tile(z: number, x: number, y: number): Promise<Buffer | null> {
    const source = createHash('sha1').update(TILE_URL).digest('hex').slice(0, 8)
    const path = join(TILE_DIR, source, String(z), String(x), `${y}.png`)
    if (await fresh(path, TILE_TTL_MS)) return await readFile(path)

    const pending = inflight.get(path)
    if (pending) return await pending

    const load = (async () => {
        const url = TILE_URL.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y))
        try {
            const response = await fetch(url, {
                headers: { 'user-agent': USER_AGENT, referer: 'https://bussalamanca.juanman.tech/' },
                signal: AbortSignal.timeout(6000),
            })
            if (!response.ok) throw new Error(`HTTP ${response.status}`)
            const body = Buffer.from(await response.arrayBuffer())
            await mkdir(join(path, '..'), { recursive: true })
            await writeFile(path, body)
            return body
        } catch (error) {
            console.warn(`[map] tile ${z}/${x}/${y} failed:`, (error as Error).message)
            // An old copy beats a hole in the map.
            try { return await readFile(path) } catch { return null }
        }
    })()
    inflight.set(path, load)
    try {
        return await load
    } finally {
        inflight.delete(path)
    }
}

function pathData(points: Point[]): string {
    return points.map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join('')
}

/** The overlay as SVG in dp, scaled to the picture's pixels by the viewBox. */
export function overlaySvg(req: PictureRequest): string {
    const { frame } = req
    const theme = THEMES[req.theme]
    const focus = new Set(req.focusLines ?? [])
    const bold = (lineId: string) => focus.size === 0 || focus.has(lineId)
    const parts: string[] = []

    // Faded routes first, so the bold ones are never covered.
    const routes = [...req.routes].sort((a, b) => Number(bold(a.lineId)) - Number(bold(b.lineId)))
    for (const route of routes) {
        const strong = bold(route.lineId)
        const colour = getLineColorHex(route.lineId)
        for (const path of route.paths) {
            const projected = simplify(path.map(p => project(frame, p.lat, p.lng)), 0.75)
            if (projected.length < 2) continue
            const d = pathData(projected)
            if (strong) {
                parts.push(`<path d="${d}" fill="none" stroke="${theme.casing}" stroke-opacity="0.55" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>`)
                parts.push(`<path d="${d}" fill="none" stroke="${colour}" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/>`)
            } else {
                parts.push(`<path d="${d}" fill="none" stroke="${colour}" stroke-opacity="0.35" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>`)
            }
        }
    }

    // Stops: small rings, as the website draws them when zoomed out.
    const radius = frame.zoom >= 16 ? 5 : frame.zoom >= 15 ? 4 : 3
    let highlighted: string | undefined
    for (const stop of req.stops) {
        const p = project(frame, stop.lat, stop.lng)
        if (p.x < -10 || p.y < -10 || p.x > frame.width + 10 || p.y > frame.height + 10) continue
        if (stop.id === req.highlightStop) {
            highlighted = stopMarker(p, stop.lines)
            continue
        }
        const onFocus = focus.size === 0 || stop.lines.some(l => focus.has(l))
        if (!onFocus && frame.zoom < 15) continue
        // The whole city: hundreds of rings would bury the routes.
        if (frame.zoom < 14) continue
        parts.push(`<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${radius}" fill="${theme.stopFill}" stroke="${theme.stopRing}" stroke-width="1.5" opacity="${onFocus ? 1 : 0.5}"/>`)
    }
    if (highlighted) parts.push(highlighted)

    return `<svg xmlns="http://www.w3.org/2000/svg" width="${frame.width * PICTURE_SCALE}" height="${frame.height * PICTURE_SCALE}" viewBox="0 0 ${frame.width} ${frame.height}">${parts.join('')}</svg>`
}

/** The highlighted stop: one slice per line, white ring, as on the website (drawStopIcon). */
function stopMarker(p: Point, lines: string[]): string {
    const r = 11
    const cx = p.x.toFixed(1), cy = p.y.toFixed(1)
    const halo = `<circle cx="${cx}" cy="${cy}" r="${r + 9}" fill="#ffffff" fill-opacity="0.18"/>`
    const ring = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="#ffffff" stroke-width="3"/>`
    if (lines.length <= 1) {
        const fill = lines[0] ? getLineColorHex(lines[0]) : '#9CA3AF'
        return `${halo}<circle cx="${cx}" cy="${cy}" r="${r}" fill="${fill}"/>${ring}`
    }
    const step = Math.PI * 2 / lines.length
    const slices = lines.map((line, i) => {
        const a0 = i * step - Math.PI / 2, a1 = a0 + step
        const x0 = p.x + r * Math.cos(a0), y0 = p.y + r * Math.sin(a0)
        const x1 = p.x + r * Math.cos(a1), y1 = p.y + r * Math.sin(a1)
        const large = step > Math.PI ? 1 : 0
        return `<path d="M${cx} ${cy}L${x0.toFixed(2)} ${y0.toFixed(2)}A${r} ${r} 0 ${large} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}Z" fill="${getLineColorHex(line)}"/>`
    })
    return halo + slices.join('') + ring
}

function pictureKey(req: PictureRequest): string {
    const f = req.frame
    return createHash('sha1').update(JSON.stringify([
        f.lat.toFixed(5), f.lng.toFixed(5), f.zoom, f.width, f.height, req.theme,
        req.routes.map(r => r.lineId).sort(), [...(req.focusLines ?? [])].sort(), req.highlightStop ?? '',
        req.stops.length, TILE_URL,
    ])).digest('hex').slice(0, 20)
}

/**
 * The finished picture, from the disk cache when it is less than a day old. JPEG: a map at 2x is
 * 0.5–1 MB as PNG and around a fifth of that as JPEG, which is what an Echo Show waits for.
 */
export async function renderPicture(req: PictureRequest): Promise<Buffer> {
    const key = pictureKey(req)
    const path = join(PICTURE_DIR, `${key}.jpg`)
    if (req.cacheable !== false && await fresh(path, PICTURE_TTL_MS)) return await readFile(path)

    const { frame } = req
    const width = frame.width * PICTURE_SCALE
    const height = frame.height * PICTURE_SCALE
    const tiles = tilesFor(frame)
    const images = await Promise.all(tiles.map(t => tile(t.z, t.x, t.y)))

    const layers: sharp.OverlayOptions[] = []
    const size = TILE_SIZE * PICTURE_SCALE
    for (let i = 0; i < tiles.length; i++) {
        const image = images[i]
        if (!image) continue
        const t = tiles[i]!
        // sharp refuses overlays that stick out of the canvas: crop each tile to what is visible.
        const left = t.left * PICTURE_SCALE, top = t.top * PICTURE_SCALE
        const cropLeft = Math.max(0, -left), cropTop = Math.max(0, -top)
        const cropW = Math.min(size - cropLeft, width - Math.max(0, left))
        const cropH = Math.min(size - cropTop, height - Math.max(0, top))
        if (cropW <= 0 || cropH <= 0) continue
        const input = await THEMES[req.theme].look(sharp(image).removeAlpha())
            .resize(size, size, { kernel: 'lanczos3' })
            .extract({ left: cropLeft, top: cropTop, width: cropW, height: cropH })
            .toBuffer()
        layers.push({ input, left: Math.max(0, left), top: Math.max(0, top) })
    }
    layers.push({ input: Buffer.from(overlaySvg(req)), left: 0, top: 0 })

    const jpeg = await sharp({
        create: { width, height, channels: 3, background: THEMES[req.theme].background },
    })
        .composite(layers)
        .jpeg({ quality: 82, mozjpeg: true, chromaSubsampling: '4:4:4' })
        .toBuffer()

    // Only cache a complete map: a missing tile should be retried next time, not kept for a day.
    if (req.cacheable !== false && images.every(Boolean)) {
        await mkdir(PICTURE_DIR, { recursive: true })
        await writeFile(path, jpeg).catch(error => console.warn('[map] could not cache picture:', error.message))
    }
    return jpeg
}
