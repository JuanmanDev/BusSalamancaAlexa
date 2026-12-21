/**
 * What the Echo Show map shows: a stop and the lines calling there, one line, or the whole city.
 *
 * The skill asks `/api/alexa/map` once per screen. The answer carries the frame, the address of
 * the picture and the buses already placed on it; after that the skill only asks
 * `/api/alexa/vehicles` for the new positions on the same frame.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fetchPositions } from './positions'
import { fetchVehiclesFromHubs, type BusVehicle } from './vehicle_aggregator'
import { loadStops } from './catalogues'
import { fitFrame, frameQuery, isInside, project, type MapFrame } from './mapFrame'
import type { MapStop, MapTheme, RouteLine } from './mapRender'

/** Zoom of the stop view: about two kilometres across, enough to see the next buses coming. */
export const STOP_ZOOM = 15

/** Buses this far off the picture are still sent, so they glide in from the edge. */
const OFFSCREEN_MARGIN = 60

type Geometry = Record<string, { id: string, points: { lat: number, lng: number }[] }[]>

export interface MapVehicle {
    id: string
    line: string
    /** dp from the picture's top-left corner. */
    x: number
    y: number
    /** Placed from a timetable estimate rather than a GPS fix. */
    estimate: boolean
}

export interface MapScene {
    frame: MapFrame
    /** Lines whose routes are drawn bold, and whose buses are shown. Empty: every line. */
    lines: string[]
    stop?: { id: string, name: string, x: number, y: number, lines: string[] }
}

/** Points between the 3rd and 97th percentile in each direction. */
function core<T extends { lat: number, lng: number }>(points: T[]): T[] {
    if (points.length < 20) return points
    const pick = (values: number[]) => {
        const sorted = [...values].sort((a, b) => a - b)
        return [sorted[Math.floor(sorted.length * 0.03)]!, sorted[Math.ceil(sorted.length * 0.97) - 1]!]
    }
    const [south, north] = pick(points.map(p => p.lat))
    const [west, east] = pick(points.map(p => p.lng))
    return points.filter(p => p.lat >= south! && p.lat <= north! && p.lng >= west! && p.lng <= east!)
}

export async function mapStops(): Promise<MapStop[]> {
    const stops = await loadStops()
    return stops
        .filter((s: any) => Number.isFinite(s.latitude) && Number.isFinite(s.longitude))
        .map((s: any) => ({ id: String(s.id), lat: s.latitude, lng: s.longitude, lines: (s.lines ?? []).map(String) }))
}

/** Longest wait for the route geometry; it is warmed at start, so this only bites right after a deploy. */
const ROUTES_TIMEOUT_MS = 2500

/**
 * Route polylines, through the website's own (cached for a day) geometry route. Rejects rather
 * than waiting when the geometry is still being built: callers fall back to the stops.
 */
export async function mapRoutes(timeoutMs = ROUTES_TIMEOUT_MS): Promise<RouteLine[]> {
    const geometry = await Promise.race([
        $fetch<Geometry>('/api/bus/all-lines-geometry'),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error('route geometry not ready')), timeoutMs).unref?.()),
    ])
    return Object.entries(geometry).map(([lineId, directions]) => ({
        lineId,
        paths: directions.map(d => d.points).filter(p => p.length > 1),
    }))
}

/** Thrown for a stop or line that does not exist; the route answers 404. */
export class UnknownTarget extends Error { }

/** The picture's URL rounds the centre to 5 decimals (about a metre); round it here too, so bus
 *  positions are computed on exactly the frame the picture was drawn for. */
function rounded(scene: MapScene): MapScene {
    const frame = { ...scene.frame, lat: Number(scene.frame.lat.toFixed(5)), lng: Number(scene.frame.lng.toFixed(5)) }
    if (!scene.stop) return { ...scene, frame }
    return { ...scene, frame, stop: { ...scene.stop, x: 0, y: 0 } }
}

export async function buildScene(opts: { stop?: string, line?: string, width: number, height: number }): Promise<MapScene> {
    const scene = rounded(await sceneFor(opts))
    if (scene.stop) {
        const stop = (await mapStops()).find(s => s.id === scene.stop!.id)!
        const at = project(scene.frame, stop.lat, stop.lng)
        scene.stop.x = Math.round(at.x * 10) / 10
        scene.stop.y = Math.round(at.y * 10) / 10
    }
    return scene
}

async function sceneFor(opts: { stop?: string, line?: string, width: number, height: number }): Promise<MapScene> {
    const { width, height } = opts
    const stops = await mapStops()

    if (opts.stop) {
        const stop = stops.find(s => s.id === opts.stop)
        if (!stop) throw new UnknownTarget(`No stop ${opts.stop}`)
        const name = String(((await loadStops()) as any[]).find(s => String(s.id) === stop.id)?.name ?? '')
        const frame: MapFrame = { lat: stop.lat, lng: stop.lng, zoom: STOP_ZOOM, width, height }
        const at = project(frame, stop.lat, stop.lng)
        return { frame, lines: stop.lines, stop: { id: stop.id, name, x: at.x, y: at.y, lines: stop.lines } }
    }

    if (opts.line) {
        const routes = await mapRoutes().catch(() => [] as RouteLine[])
        const route = routes.find(r => r.lineId === opts.line)
        const points = route?.paths.flat() ?? stops.filter(s => s.lines.includes(opts.line!))
        if (!points.length) throw new UnknownTarget(`No line ${opts.line}`)
        return { frame: fitFrame(points, width, height, 28), lines: [opts.line] }
    }

    // The whole network at the closest zoom that holds the urban core: a couple of outlying
    // termini would otherwise push the city into a corner one zoom level further out.
    return { frame: fitFrame(core(stops), width, height, 16), lines: [] }
}

/**
 * The key that signs picture URLs. Only `/api/alexa/map` hands them out, so the picture route
 * renders frames this server chose, never arbitrary ones: an open renderer would let anyone make
 * this server bulk-download OpenStreetMap tiles, against their usage policy. Kept on disk so URLs
 * an Echo has cached stay valid across restarts.
 */
let signingKey: Buffer | undefined
function key(): Buffer {
    if (signingKey) return signingKey
    if (process.env.NUXT_MAP_SIGNING_KEY) return (signingKey = Buffer.from(process.env.NUXT_MAP_SIGNING_KEY))
    const path = join(process.env.NUXT_DATA_DIR || '/data', 'map-signing.key')
    try {
        signingKey = readFileSync(path)
    } catch {
        signingKey = randomBytes(32)
        try {
            mkdirSync(join(path, '..'), { recursive: true })
            writeFileSync(path, signingKey, { mode: 0o600 })
        } catch (error) {
            console.warn('[alexa-map] signing key not persisted:', (error as Error).message)
        }
    }
    return signingKey
}

function signature(params: string): string {
    return createHmac('sha256', key()).update(params).digest('base64url').slice(0, 22)
}

/** The picture's parameters in a fixed order, as they are signed. */
function canonical(query: Record<string, unknown>): string {
    const keys = ['lat', 'lng', 'z', 'w', 'h', 'theme', 'lines', 'stop']
    return keys.map(k => `${k}=${String(query[k] ?? '')}`).join('&')
}

/** True when the picture URL was signed by this server. */
export function verifyPicture(query: Record<string, unknown>): boolean {
    const given = Buffer.from(String(query.sig ?? ''))
    const expected = Buffer.from(signature(canonical(query)))
    return given.length === expected.length && timingSafeEqual(given, expected)
}

/** Address of the picture for a scene (relative to the website), signed. */
export function pictureUrl(scene: MapScene, theme: MapTheme): string {
    const query: Record<string, string> = Object.fromEntries(new URLSearchParams(frameQuery(scene.frame)))
    query.theme = theme
    if (scene.lines.length) query.lines = scene.lines.join(',')
    if (scene.stop) query.stop = scene.stop.id
    const params = new URLSearchParams(query)
    params.set('sig', signature(canonical(query)))
    return `/api/alexa/map.jpg?${params}`
}

/**
 * Live buses projected onto the frame. Same source and fallback as the website's map, so the
 * screen and the site never disagree about where a bus is.
 */
export async function frameVehicles(frame: MapFrame, lines: string[]): Promise<MapVehicle[]> {
    let vehicles: BusVehicle[] = []
    try {
        vehicles = await fetchPositions()
    } catch {
        // Logged by fetchPositions or the API's brake; the hubs answer instead.
    }
    if (!vehicles.length) vehicles = await fetchVehiclesFromHubs()

    const wanted = new Set(lines)
    const out: MapVehicle[] = []
    for (const v of vehicles) {
        if (!Number.isFinite(v.latitude) || !Number.isFinite(v.longitude) || v.latitude === 0) continue
        if (wanted.size && !wanted.has(String(v.lineId))) continue
        const p = project(frame, v.latitude, v.longitude)
        if (!isInside(frame, p, OFFSCREEN_MARGIN)) continue
        out.push({ id: String(v.id), line: String(v.lineId), x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10, estimate: Boolean(v.isEstimate) })
    }
    return out
}

export function parseLines(value: unknown): string[] {
    const raw = Array.isArray(value) ? value[0] : value
    if (typeof raw !== 'string' || !raw.trim()) return []
    return [...new Set(raw.split(',').map(s => s.trim()).filter(s => /^[A-Za-z0-9]{1,6}$/.test(s)))].slice(0, 40)
}

export function parseTheme(value: unknown): MapTheme {
    return value === 'light' ? 'light' : 'dark'
}
