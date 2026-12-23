import { loadLines, loadStops } from './catalogues'
import { registerContextSignalProvider } from './contextSignals'
import { lineShapes } from './lineGeometry'
import { madridTime } from './serviceCalendar'
import { type Closure, isActiveOn, parseClosures, runsAlong, stopsNearClosure } from './closureGeometry'

type Point = [number, number]

/**
 * Street closures published by the City of Salamanca as open data, with no key: the "Cortes de
 * Tráfico" dataset, a GeoJSON refreshed every morning with each closure's street, its line on the
 * map and its first and last day.
 *
 * What it does not say is how much a closure delays a bus, so nothing here moves a minute. A line
 * whose route runs along a closure that is active today is said as "approx.", and the closure is
 * named, so the rider knows why. How late the line actually runs today is measured by the arrival
 * model ("today"), from real arrivals.
 *
 * The route is the one drawn on the map (lineGeometry.ts). Without it, the line's stops joined in
 * order, which is close to the street the bus takes but not exact.
 */

export const CLOSURES_SOURCE = 'https://opendata.aytosalamanca.es/datosabiertos/catalogo/dataset/mapa-cortes-trafico'
const CLOSURES_URL = process.env.TRAFFIC_CLOSURES_URL
    || 'https://opendata.aytosalamanca.es/datosabiertos/catalogo/dataset/888e10b0-ec06-4c5c-a09b-d204af56edc6/resource/9d395296-d9a8-4488-8290-d6d7160a141f/download/cortes_trafico.geojson'
const ENABLED = process.env.TRAFFIC_CLOSURES !== '0'
const REFRESH_MS = 60 * 60_000
const RETRY_MS = 10 * 60_000
const FETCH_TIMEOUT_MS = 8000

// --- Live state -------------------------------------------------------------------------------

let closures: Closure[] = []
/** lineId → closures along its route (all dates; filtered by day when asked). */
let byLine = new Map<string, Closure[]>()
let nextFetchAt = 0
let inFlight: Promise<void> | null = null
let warned = false
let loaded = false

async function refresh(): Promise<void> {
    try {
        const response = await fetch(CLOSURES_URL, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) })
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        const fresh = parseClosures(await response.json())
        const [lines, stops, shapes] = await Promise.all([loadLines(), loadStops(), lineShapes().catch(() => null)])
        const where = new Map<string, Point>()
        for (const s of stops as any[]) {
            if (Number.isFinite(s.longitude) && Number.isFinite(s.latitude)) where.set(String(s.id), [s.longitude, s.latitude])
        }
        const matches = new Map<string, Closure[]>()
        for (const line of lines as any[]) {
            const drawn = shapes?.[String(line.id)]?.map(d => d.points.map(p => [p.lng, p.lat] as Point))
            const routes = drawn ?? (line.directions ?? []).map((d: any) => [...(d.stops ?? [])]
                .sort((a: any, b: any) => (a.order ?? 0) - (b.order ?? 0))
                .map((s: any) => where.get(String(s.id)))
                .filter(Boolean) as Point[])
            const along = fresh.filter(c => runsAlong(c, routes))
            if (along.length) matches.set(String(line.id), along)
        }
        closures = fresh
        byLine = matches
        nextFetchAt = Date.now() + REFRESH_MS
        warned = false
        loaded = true
    } catch (error) {
        // Keep the last good list; try again a little later.
        nextFetchAt = Date.now() + RETRY_MS
        if (!warned) console.warn('[closures] could not read the city\'s traffic closures:', (error as Error).message)
        warned = true
    }
}

function refreshIfStale(now: number) {
    if (!ENABLED || inFlight || now < nextFetchAt) return
    inFlight = refresh().finally(() => { inFlight = null })
}

function today(now: number): string {
    return madridTime(now).date
}

/** Closures active today along the line's route. Never waits: the list refreshes in the background. */
export function closuresOnLine(lineId: string, now = Date.now()): Closure[] {
    refreshIfStale(now)
    const day = today(now)
    return (byLine.get(String(lineId)) ?? []).filter(c => isActiveOn(c, day))
}

/**
 * Closures active today along the line, each with the ids of the line's stops within reach of
 * it (the bus may skip or divert around those). For the line page; the geometry stays here.
 */
export async function closuresWithStops(lineId: string, now = Date.now()) {
    const active = closuresOnLine(lineId, now)
    if (!active.length) return []
    const stops = ((await loadStops()) as any[])
        .filter(s => Array.isArray(s.lines) && s.lines.includes(String(lineId)) && Number.isFinite(s.longitude) && Number.isFinite(s.latitude))
        .map(s => ({ id: String(s.id), point: [s.longitude, s.latitude] as Point }))
    return active.map(c => ({ id: c.id, street: c.street, from: c.from, until: c.to, stopIds: stopsNearClosure(c, stops) }))
}

export const closuresLoaded = () => loaded
/** How long an answer may wait for the city's list, when there is none yet. */
const FIRST_LOAD_WAIT_MS = 2500

const linesOn = (closure: Closure) => [...byLine].filter(([, list]) => list.includes(closure)).map(([lineId]) => lineId)

/** Every closure active today with its shape, lines and stops, for the map. */
export async function networkClosures(now = Date.now()) {
    refreshIfStale(now)
    if (!loaded && inFlight) await Promise.race([inFlight, new Promise(resolve => setTimeout(resolve, FIRST_LOAD_WAIT_MS))])
    const day = today(now)
    const active = closures.filter(c => isActiveOn(c, day))
    if (!active.length) return []
    const stops = ((await loadStops()) as any[])
        .filter(s => Number.isFinite(s.longitude) && Number.isFinite(s.latitude))
        .map(s => ({ id: String(s.id), point: [s.longitude, s.latitude] as Point }))
    return active.map(c => ({ id: c.id, street: c.street, from: c.from, until: c.to, lines: linesOn(c), stopIds: stopsNearClosure(c, stops), parts: c.parts }))
}

/** Everything active today, with the lines it touches: for /api/bus/prediction-stats. */
export function activeClosures(now = Date.now()) {
    refreshIfStale(now)
    const day = today(now)
    return closures.filter(c => isActiveOn(c, day)).map(c => ({
        street: c.street,
        from: c.from,
        to: c.to,
        lines: linesOn(c),
    }))
}

registerContextSignalProvider({
    id: 'aytosalamanca-cortes-trafico',
    signals: ({ lineId, at }) => closuresOnLine(lineId, at).map(c => ({
        kind: 'road-closure' as const,
        lineIds: [lineId],
        from: Date.parse(`${c.from}T00:00:00+01:00`),
        to: Date.parse(`${c.to}T23:59:59+01:00`),
        source: CLOSURES_SOURCE,
        description: `Corte de tráfico en ${c.street}`,
    })),
})
