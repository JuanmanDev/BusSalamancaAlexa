/**
 * The pure part of the street-closure source (see trafficClosures.ts): reading the city's GeoJSON,
 * the dates a closure is active, and whether it runs along a bus route. No I/O, so it is tested
 * with plain Node.
 */

/** A point of the closure this close to the route is on it (metres). */
const NEAR_ROUTE_M = 30
/** Share of the closure that must run along the route: a side street that only touches it does not count. */
const ALONG_SHARE = 0.4
/** The closure is sampled every this many metres. */
const SAMPLE_M = 10

export interface Closure {
    id: string
    street: string
    /** First and last day, YYYY-MM-DD (Salamanca dates, both included). */
    from: string
    to: string
    /** [longitude, latitude] */
    path: [number, number][]
    /** The same, in its separate pieces: joined up they would draw streets that are open. */
    parts: [number, number][][]
}

type Point = [number, number]

/** "30/11/2026" → "2026-11-30"; anything else → null. */
function isoDay(value: unknown): string | null {
    const m = String(value ?? '').trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/)
    return m ? `${m[3]}-${m[2]!.padStart(2, '0')}-${m[1]!.padStart(2, '0')}` : null
}

export function parseClosures(geojson: any): Closure[] {
    const out: Closure[] = []
    for (const f of geojson?.features ?? []) {
        const from = isoDay(f?.properties?.fecha_inicio)
        const to = isoDay(f?.properties?.fecha_fin)
        const g = f?.geometry
        const lines: unknown[][] = g?.type === 'LineString' ? [g.coordinates] : g?.type === 'MultiLineString' ? g.coordinates : []
        const parts = lines.map(line => line
            .filter((c: any) => Array.isArray(c) && Number.isFinite(c[0]) && Number.isFinite(c[1]))
            .map((c: any) => [Number(c[0]), Number(c[1])] as Point)).filter(part => part.length)
        const path = parts.flat()
        if (!from || !to || path.length < 1) continue
        const street = String(f.properties.Name ?? '').trim()
        // The city's ID is the row in today's file. This one is still the same closure tomorrow,
        // which links to it and the map's filter count on.
        const base = `${street.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}-${from}`
        const twins = out.filter(c => c.id === base || c.id.startsWith(`${base}_`)).length
        out.push({ id: twins ? `${base}_${twins + 1}` : base, street, from, to, path, parts })
    }
    return out
}

export function isActiveOn(closure: Closure, day: string): boolean {
    return closure.from <= day && day <= closure.to
}

/** Local flat projection in metres around Salamanca: plenty for distances of a few hundred metres. */
function project([lng, lat]: Point): Point {
    return [lng * 111_320 * Math.cos((40.965 * Math.PI) / 180), lat * 110_540]
}

function pointToSegment(p: Point, a: Point, b: Point): number {
    const dx = b[0] - a[0]
    const dy = b[1] - a[1]
    const len2 = dx * dx + dy * dy
    const t = len2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2)) : 0
    return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy))
}

/** Points every SAMPLE_M metres along a path (projected). */
function sample(path: Point[]): Point[] {
    const pts = path.map(project)
    if (pts.length === 1) return pts
    const out: Point[] = [pts[0]!]
    for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1]!
        const b = pts[i]!
        const steps = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / SAMPLE_M))
        for (let s = 1; s <= steps; s++) out.push([a[0] + ((b[0] - a[0]) * s) / steps, a[1] + ((b[1] - a[1]) * s) / steps])
    }
    return out
}

/** Whether the closure runs along a route given as paths of [lng, lat] (one per direction). */
export function runsAlong(closure: Pick<Closure, 'path'>, routes: Point[][]): boolean {
    const segments: [Point, Point][] = []
    for (const route of routes) {
        const pts = route.map(project)
        for (let i = 1; i < pts.length; i++) segments.push([pts[i - 1]!, pts[i]!])
    }
    if (!segments.length) return false
    const samples = sample(closure.path)
    const near = samples.filter(p => segments.some(([a, b]) => pointToSegment(p, a, b) <= NEAR_ROUTE_M)).length
    return near / samples.length >= ALONG_SHARE
}

/** A stop this close to a closure is affected by it (metres). */
const NEAR_STOP_M = 40

/** Ids of the stops within NEAR_STOP_M of the closure's path. */
export function stopsNearClosure(closure: Pick<Closure, 'path'>, stops: { id: string, point: Point }[], maxM = NEAR_STOP_M): string[] {
    const pts = closure.path.map(project)
    if (!pts.length) return []
    return stops
        .filter(({ point }) => {
            const p = project(point)
            if (pts.length === 1) return Math.hypot(p[0] - pts[0]![0], p[1] - pts[0]![1]) <= maxM
            return pts.some((b, i) => i > 0 && pointToSegment(p, pts[i - 1]!, b) <= maxM)
        })
        .map(s => s.id)
}
