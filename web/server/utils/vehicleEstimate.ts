/**
 * Where a bus is, from what the stops say about it.
 *
 * Every stop that lists a bus gives its GPS position, how many metres of route it has left and
 * when it is expected. While the position is recent and agrees with the metres left, that is where
 * the bus is. When it is not (the bus dropped off the lists, or its position is nonsense), the bus
 * is placed on the streets of its line by the time it has left to its next stops, and marked as an
 * estimate.
 *
 * The heading comes from the street too: the feed rounds it to 45° and sends 0 both for north and
 * for "not known", which is what most buses standing still send.
 *
 * Pure, so it is tested with plain Node.
 */

interface Point { lat: number, lng: number }
/** One direction of a line; same shape as lineGeometry.ts. */
export interface Shape { id: string, points: Point[], stops: string[], at: number[] }

/** What a stop said about a bus. */
export interface StopCall {
    stopId: string
    /** Direction of the line, when the source says it. */
    directionId: string | null
    /** Metres of route left to the stop when it was read. */
    distance: number | null
    expectedMs: number
    readAt: number
}

export interface BusTrack {
    id: string
    lineId: string
    lineName: string
    destination: string
    latitude: number
    longitude: number
    /** As the feed gives it; 0: not known. */
    bearing: number
    /** When a stop last listed it. */
    seenAt: number
    calls: StopCall[]
    /** Metres left to each stop when this same position was first given: they drop if it is stuck. */
    since: Record<string, number>
}

export interface PlacedBus {
    latitude: number
    longitude: number
    /** Degrees from north, 1–360; 0: not known. */
    bearing: number
    isEstimate: boolean
}

/** A position read this long ago is still where the bus is, near enough (stops are read every 20 s). */
export const FRESH_MS = 45_000
/** Past this without news the bus is not drawn: the error grows with every minute. */
export const ESTIMATE_MAX_MS = 6 * 60_000
/** Metres a straight line may exceed the metres left by before the position is taken as wrong. */
const CONTRADICTION_M = 400
/**
 * Buses fall behind the times announced: this much of the way the time says is the best guess.
 * Measured on 28 Dec 2026 over eleven minutes and some 60 buses (metres off, median): after one,
 * three and five minutes without news, leaving the bus where it was last seen misses by 155, 455
 * and 710 m; going by the time alone, by about 140, 285 and 390; with this, by 110, 205 and 310.
 */
const PACE = 0.75
/** Metres covered with the same position as before: the receiver is stuck. */
const STUCK_M = 150
/** GPS error, plus the width of an avenue drawn as one line. */
const ON_STREET_M = 60
/** How far from the place the metres left say the bus may be found along its line. */
const ALONG_TOLERANCE_M = 350

const KY = 111_320
const kx = (lat: number) => KY * Math.cos(lat * Math.PI / 180)
export function metresBetween(a: Point, b: Point): number {
    return Math.hypot((a.lng - b.lng) * kx(a.lat), (a.lat - b.lat) * KY)
}

/** Metres from the start of a shape to each of its points. */
const lengths = new WeakMap<Point[], number[]>()
function along(points: Point[]): number[] {
    let sums = lengths.get(points)
    if (!sums) {
        sums = [0]
        for (let i = 1; i < points.length; i++) sums.push(sums[i - 1]! + metresBetween(points[i - 1]!, points[i]!))
        lengths.set(points, sums)
    }
    return sums
}

/** The point `metres` along the shape, and the way the street runs there. */
function pointAt(points: Point[], metres: number): Point & { bearing: number } {
    const sums = along(points)
    const m = Math.max(0, Math.min(sums.at(-1)!, metres))
    let i = 1
    while (i < points.length - 1 && (sums[i]! < m || sums[i] === sums[i - 1])) i++
    const a = points[i - 1]!, b = points[i]!
    const t = Math.min(1, (m - sums[i - 1]!) / (sums[i]! - sums[i - 1]! || 1))
    const degrees = Math.atan2((b.lng - a.lng) * kx(a.lat), (b.lat - a.lat) * KY) * 180 / Math.PI
    return { lat: a.lat + (b.lat - a.lat) * t, lng: a.lng + (b.lng - a.lng) * t, bearing: Math.round(degrees + 359) % 360 + 1 }
}

/** Where along the shape a position is, looking only around `near`: lines go up and down the same street. */
function project(points: Point[], bus: Point, near: number): number | null {
    const sums = along(points)
    const k = kx(bus.lat)
    let best: { off: number, metres: number } | null = null
    for (let i = 1; i < points.length; i++) {
        if (sums[i]! < near - ALONG_TOLERANCE_M || sums[i - 1]! > near + ALONG_TOLERANCE_M) continue
        const ax = (points[i - 1]!.lng - bus.lng) * k, ay = (points[i - 1]!.lat - bus.lat) * KY
        const dx = (points[i]!.lng - points[i - 1]!.lng) * k, dy = (points[i]!.lat - points[i - 1]!.lat) * KY
        const length2 = dx * dx + dy * dy
        if (!length2) continue
        const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / length2))
        const off = Math.hypot(ax + t * dx, ay + t * dy)
        if (off > ON_STREET_M || (best && off >= best.off)) continue
        best = { off, metres: sums[i - 1]! + t * Math.sqrt(length2) }
    }
    return best?.metres ?? null
}

/** The streets a bus runs along to reach a stop that listed it. */
interface Leg {
    points: Point[]
    /** The directions it covers: the one of the call, after the end of another when it is still on that. */
    parts: { shape: Shape, base: number }[]
    /** Metres from the start of `points` to the stop, and to the bus when it was read. */
    stopAt: number
    start: number
}

/** One direction followed by the next one, kept so that its lengths are worked out once. */
const joined = new WeakMap<Point[], WeakMap<Point[], Point[]>>()
function join(first: Point[], second: Point[]): Point[] {
    const known = joined.get(first) ?? new WeakMap<Point[], Point[]>()
    joined.set(first, known)
    let points = known.get(second)
    if (!points) known.set(second, points = [...first, ...second])
    return points
}

const metresOf = (shape: Shape, stopId: string): number | null => {
    const i = shape.stops.indexOf(stopId)
    return i < 0 ? null : along(shape.points)[shape.at[i]!]!
}

function legOf(track: BusTrack, call: StopCall, shapes: Shape[]): Leg | null {
    const { distance } = call
    if (distance === null || distance < 0) return null
    const legs: Leg[] = []
    for (const shape of shapes) {
        if (call.directionId && shape.id !== call.directionId) continue
        const stopAt = metresOf(shape, call.stopId)
        if (stopAt === null) continue
        if (stopAt - distance > -ALONG_TOLERANCE_M) {
            legs.push({ points: shape.points, parts: [{ shape, base: 0 }], stopAt, start: stopAt - distance })
            continue
        }
        // More metres left than the direction has before the stop: the bus is still ending another trip.
        for (const before of shapes) {
            const base = along(before.points).at(-1)!
            const start = base + stopAt - distance
            if (before === shape || start < -ALONG_TOLERANCE_M || metresBetween(before.points.at(-1)!, shape.points[0]!) > ALONG_TOLERANCE_M) continue
            legs.push({ points: join(before.points, shape.points), parts: [{ shape: before, base: 0 }, { shape, base }], stopAt: base + stopAt, start })
        }
    }
    if (legs.length < 2) return legs[0] ?? null
    const fix = { lat: track.latitude, lng: track.longitude }
    const off = (leg: Leg) => metresBetween(pointAt(leg.points, leg.start), fix)
    return legs.reduce((a, b) => off(b) < off(a) ? b : a)
}

export function isUsablePosition(p: { latitude?: number, longitude?: number } | null | undefined): boolean {
    return !!p && Number.isFinite(p.latitude) && Number.isFinite(p.longitude)
        // Around Salamanca: a receiver without signal says 0,0 or its last city.
        && Math.abs(p.latitude! - 40.96) < 0.25 && Math.abs(p.longitude! + 5.66) < 0.35
}

const keyOf = (call: StopCall) => `${call.stopId}/${call.directionId ?? ''}`

/** Whether the position can be true: nobody is further in a straight line than along the streets. */
function agrees(track: BusTrack, stops: Map<string, Point>): boolean {
    if (!isUsablePosition(track)) return false
    if (track.calls.some(call => call.distance !== null && (track.since[keyOf(call)] ?? call.distance) - call.distance > STUCK_M)) return false
    return track.calls.every((call) => {
        const stop = stops.get(call.stopId)
        if (!stop || call.distance === null || call.readAt !== track.seenAt) return true
        return metresBetween({ lat: track.latitude, lng: track.longitude }, stop) <= call.distance + CONTRADICTION_M
    })
}

/** Where the bus is at `now`, or null when nothing honest can be said. */
export function placeBus(track: BusTrack, shapes: Shape[] | undefined, stops: Map<string, Point>, now: number): PlacedBus | null {
    const age = now - track.seenAt
    const trusted = agrees(track, stops)
    const calls = [...track.calls].sort((a, b) => a.expectedMs - b.expectedMs)

    if (trusted && age <= FRESH_MS) {
        let bearing = track.bearing
        for (const call of calls) {
            const leg = call.readAt === track.seenAt ? legOf(track, call, shapes ?? []) : null
            const metres = leg && project(leg.points, { lat: track.latitude, lng: track.longitude }, leg.start)
            if (!leg || metres === null) continue
            bearing = pointAt(leg.points, metres).bearing
            break
        }
        return { latitude: track.latitude, longitude: track.longitude, bearing, isEstimate: false }
    }

    if (age > ESTIMATE_MAX_MS || !shapes) return null
    let next: StopCall | undefined
    let leg: Leg | null = null
    for (const call of calls) {
        if (call.expectedMs <= now || !(leg = legOf(track, call, shapes))) continue
        next = call
        break
    }
    if (!next || !leg) return null
    const seen = trusted ? project(leg.points, { lat: track.latitude, lng: track.longitude }, leg.start) : null
    // Where it was and when: its last position, or the last stop on the way it was due at.
    let from = { at: next.readAt, metres: Math.max(0, seen ?? leg.start) }
    for (const call of calls) {
        if (call.expectedMs > now || call.expectedMs <= from.at) continue
        for (const { shape, base } of leg.parts) {
            const metres = !call.directionId || call.directionId === shape.id ? metresOf(shape, call.stopId) : null
            if (metres !== null && base + metres > from.metres && base + metres < leg.stopAt) from = { at: call.expectedMs, metres: base + metres }
        }
    }
    const done = Math.max(0, Math.min(1, (now - from.at) / Math.max(1, next.expectedMs - from.at)))
    const at = pointAt(leg.points, from.metres + (leg.stopAt - from.metres) * done * PACE)
    return { latitude: at.lat, longitude: at.lng, bearing: at.bearing, isEstimate: true }
}

/**
 * The same for a position of the operator's list of every bus, which is newer than the stops' but
 * knows neither the metres left nor the street: the stops check it and give it its heading.
 */
export function placeListed(
    listed: { lineId: string, latitude: number, longitude: number, bearing?: number },
    track: BusTrack | undefined, shapes: Shape[] | undefined, stops: Map<string, Point>, now: number,
): PlacedBus | null {
    const { latitude, longitude } = listed
    const bearing = listed.bearing || 0
    if (track?.lineId === listed.lineId && now - track.seenAt <= ESTIMATE_MAX_MS) {
        // Moved since the stops were read: that receiver is not stuck.
        const moved = metresBetween({ lat: latitude, lng: longitude }, { lat: track.latitude, lng: track.longitude }) > 1
        const checked = { ...track, latitude, longitude, bearing: bearing || track.bearing, since: moved ? {} : track.since }
        const recent = now - track.seenAt <= FRESH_MS
        if (recent || !isUsablePosition(listed)) {
            const placed = placeBus(checked, shapes, stops, now)
            if (placed) return placed
        }
    }
    return isUsablePosition(listed) ? { latitude, longitude, bearing, isEstimate: false } : null
}

/** Adds what a stop said, read at `readAt`, to what was known of the bus. */
export function updateTrack(old: BusTrack | undefined, seen: Omit<BusTrack, 'calls' | 'since'>, call: StopCall): BusTrack {
    const before = old?.lineId === seen.lineId ? old : undefined
    const calls = (before?.calls ?? []).filter(c => c.stopId !== call.stopId || (c.directionId !== call.directionId && c.readAt >= call.readAt))
    calls.push(call)
    // An older answer (another stop, read before) adds its call but not its position.
    if (before && before.seenAt > seen.seenAt) return { ...before, calls }
    const located = isUsablePosition(seen) || !before ? seen : { ...seen, latitude: before.latitude, longitude: before.longitude }
    const samePlace = before && located.latitude === before.latitude && located.longitude === before.longitude
    const since = samePlace ? { ...before.since } : {}
    if (call.distance !== null) since[keyOf(call)] ??= call.distance
    return { ...located, destination: seen.destination || before?.destination || '', calls, since }
}
