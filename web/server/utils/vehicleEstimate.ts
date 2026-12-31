/**
 * Where a bus is, from what the stops say about it.
 *
 * Every stop that lists a bus gives its GPS position, how many metres of route it has left and
 * when it is expected. That position is always some seconds old, so the bus is drawn further along
 * the streets of its line, by the time those buses usually take between its stops
 * (segmentTimes.ts). With no recent position, or one that cannot be true, it goes on the same way
 * from the last place that made sense, and is marked as an estimate.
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
    /** When its timetable has it there. */
    aimedMs?: number | null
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
    /** When its GPS position was taken, when the source says it. */
    fixAt?: number | null
    /** As the feed gives it; 0: standing still. */
    speed?: number | null
    calls: StopCall[]
    /** Metres left to each stop when this same position was first given: they drop if it is stuck. */
    since: Record<string, number>
    /** Answers of stops, since it was last seen, that did not list it (noteMissing). */
    missing?: { stopId: string, readAt: number }[]
    /** A stop it was on its way to, and too far from to have reached, no longer lists it. */
    forgotten?: boolean
}

export interface PlacedBus {
    latitude: number
    longitude: number
    /** Degrees from north, 1–360; 0: not known. */
    bearing: number
    isEstimate: boolean
    /** Between which stops of its line it is; not there when it is off its streets. */
    trip?: { direction: string, from: string, to: string, done: number }
    /** Metres along the direction it is running, to compare one place with the next. */
    metres?: number
}

/** What segmentTimes.ts knows: seconds per metre of a line between two stops in a row. */
export interface Paces { pace(line: string, from: string, to: string): number }
/** The city's average, where nothing was measured. */
const NO_PACES: Paces = { pace: () => 0.263 }

/** A position read this long ago is still where the bus is, near enough (stops are read every 20 s). */
export const FRESH_MS = 45_000
/** Past this without news the bus is not drawn: the error grows with every minute. */
export const ESTIMATE_MAX_MS = 6 * 60_000
/** The same for a bus the feed has forgotten in the middle of its route: nobody announces it any more. */
export const FORGOTTEN_MAX_MS = 60_000
/** A bus does not cover its route faster than this, stops included (m/s; as in arrivalTrust.ts). */
const MAX_SPEED_MS = 9
/** Metres before a stop where it may already have dropped the bus. */
const NEAR_STOP_M = 100
/** An estimate this short of a stop that no longer lists the bus was slow: the bus has been there. */
const PASSED_M = 300
/** Metres a straight line may exceed the metres left by before the position is taken as wrong. */
const CONTRADICTION_M = 400
/** A bus read standing still needs this long to be on its way again. */
const STOPPED_S = 10
/** Within this of the start of its direction a bus may be waiting for its time. */
const START_M = 80
/** A bus is not drawn moving back for less than this: it waits where it is until it gets there. */
const BACKWARDS_M = 150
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
export function along(points: Point[]): number[] {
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

/** A place along the streets a bus is running, and when it was there. */
interface Located { leg: Leg, metres: number, at: number, call: StopCall, exact: boolean }

/**
 * The last place along its line a bus is known to have been at. The newest reading comes first (an
 * older one is about another place) and, of that one, the closest stop: its metres left mislead least.
 */
function locate(track: BusTrack, shapes: Shape[], trusted: boolean): Located | null {
    const fixAt = track.fixAt ?? track.seenAt
    let rough: Located | null = null
    const calls = track.calls.filter(call => call.distance !== null).sort((a, b) => b.readAt - a.readAt || a.distance! - b.distance!)
    for (const call of calls) {
        const latest = call.readAt === track.seenAt
        if (rough && !(trusted && latest)) break
        const leg = legOf(track, call, shapes)
        if (!leg) continue
        const metres = trusted && latest ? project(leg.points, { lat: track.latitude, lng: track.longitude }, leg.start) : null
        if (metres !== null) return { leg, metres, at: fixAt, call, exact: true }
        rough ??= { leg, metres: Math.max(0, leg.start), at: Math.min(call.readAt, latest ? fixAt : Infinity), call, exact: false }
    }
    return rough
}

/** The stretches between stops a leg goes through, in metres of the leg. */
const sections = (leg: Leg) => leg.parts.flatMap(({ shape, base }) => {
    const sums = along(shape.points)
    return shape.stops.slice(1).map((to, i) => ({
        shape, from: shape.stops[i]!, to, start: base + sums[shape.at[i]!]!, end: base + sums[shape.at[i + 1]!]!,
    }))
})

function secondsBetween(line: string, leg: Leg, paces: Paces, from: number, to: number): number {
    return sections(leg).reduce((sum, s) => {
        const metres = Math.min(to, s.end) - Math.max(from, s.start)
        return metres > 0 ? sum + metres * paces.pace(line, s.from, s.to) : sum
    }, 0)
}

/** Where a bus gets to in this many seconds, driving as its line usually does there. */
function advance(line: string, leg: Leg, paces: Paces, from: number, seconds: number): number {
    let left = Math.max(0, seconds)
    let metres = from
    for (const s of sections(leg)) {
        if (s.end <= metres) continue
        const pace = paces.pace(line, s.from, s.to)
        const start = Math.max(metres, s.start)
        const needed = (s.end - start) * pace
        if (left < needed) return start + left / pace
        left -= needed
        metres = s.end
    }
    return metres
}

/**
 * Seconds a bus has been driving since it was located. One ahead of its timetable at the start of its
 * direction waits there: the feed knows the wait at first and then forgets it.
 */
function drivenSince(track: BusTrack, { leg, metres, at, call }: Located, paces: Paces, now: number): number {
    const elapsed = Math.max(0, (now - at) / 1000)
    const start = leg.parts.at(-1)!.base
    if (!call.aimedMs || metres >= start + START_M) return Math.max(0, elapsed - (track.speed === 0 ? STOPPED_S : 0))
    const toStart = secondsBetween(track.lineId, leg, paces, metres, start)
    const leaves = (call.aimedMs - at) / 1000 - secondsBetween(track.lineId, leg, paces, start, leg.stopAt)
    return elapsed <= toStart ? elapsed : Math.max(toStart, elapsed - Math.max(0, leaves - toStart))
}

/**
 * Where it was, at least, by the stops that do not list it: a stop drops a bus when it gets there.
 * Of 122 buses missing from a stop they could have reached and were drawn just short of, 115 were
 * found later beyond it (30 and 31 Dec 2026).
 */
function passedStop(track: BusTrack, { leg, metres, at }: Located, estimateAt: (time: number) => number): { metres: number, at: number } | null {
    let passed: { metres: number, at: number } | null = null
    for (const { stopId, readAt } of track.missing ?? []) {
        const stopAt = leg.parts.flatMap(({ shape, base }) => {
            const m = metresOf(shape, stopId)
            return m !== null && base + m > metres ? [base + m] : []
        })[0]
        if (stopAt === undefined || stopAt <= (passed?.metres ?? 0)) continue
        if ((stopAt - metres) * 1000 > MAX_SPEED_MS * (readAt - at)) continue
        const short = stopAt - estimateAt(readAt)
        if (short > 0 && short <= PASSED_M) passed = { metres: stopAt, at: readAt }
    }
    return passed
}

function placeAt(leg: Leg, metres: number, isEstimate: boolean): PlacedBus {
    const at = pointAt(leg.points, metres)
    const known = sections(leg)
    const s = known.find(s => metres < s.end) ?? known.at(-1)!
    return {
        latitude: at.lat, longitude: at.lng, bearing: at.bearing, isEstimate,
        trip: { direction: s.shape.id, from: s.from, to: s.to, done: Math.round(Math.max(0, Math.min(1, (metres - s.start) / (s.end - s.start || 1))) * 100) / 100 },
        metres: metres - (leg.parts.findLast(part => part.base <= metres)?.base ?? 0),
    }
}

/**
 * Where the bus is at `now`, or null when nothing honest can be said.
 *
 * Measured on 30 Dec 2026 replaying a morning of the feed (scripts/segment-times.mjs), metres off,
 * median, 20 s, one, three and five minutes after the last reading: leaving the bus where it was
 * seen, 91, 203, 524 and 778; sharing out the time announced for its next stop, as this did before,
 * 91, 145, 226 and 302; now, 47, 77, 120 and 153.
 */
export function placeBus(track: BusTrack, shapes: Shape[] | undefined, stops: Map<string, Point>, now: number, paces: Paces = NO_PACES): PlacedBus | null {
    const age = now - track.seenAt
    const trusted = agrees(track, stops)
    const fresh = trusted && age <= FRESH_MS
    const located = shapes ? locate(track, shapes, trusted) : null
    if (fresh && !located?.exact) {
        return { latitude: track.latitude, longitude: track.longitude, bearing: track.bearing, isEstimate: false }
    }
    if (!located || age > ESTIMATE_MAX_MS) return null
    const estimateAt = (time: number) => advance(track.lineId, located.leg, paces, located.metres, drivenSince(track, located, paces, time))
    // Forgotten at the start of a direction it is waiting for its time, and its place is known.
    const starts = located.leg.parts.some(({ base }) => Math.abs(estimateAt(now) - base) <= START_M)
    if (track.forgotten && age > FORGOTTEN_MAX_MS && !starts) return null
    const passed = passedStop(track, located, estimateAt)
    const metres = Math.max(estimateAt(now), passed ? advance(track.lineId, located.leg, paces, passed.metres, (now - passed.at) / 1000) : 0)
    // At the end of its streets: from there on nobody knows what it does.
    if (!fresh && metres >= along(located.leg.points).at(-1)!) return null
    return placeAt(located.leg, metres, !fresh)
}

/** Where a bus was along its line when its position was taken, to learn from; null when not sure. */
export function placeSeen(track: BusTrack, shapes: Shape[], stops: Map<string, Point>): { shape: Shape, at: number, metres: number } | null {
    if (!track.fixAt || !agrees(track, stops)) return null
    const located = locate(track, shapes, true)
    if (!located?.exact || located.leg.parts.length > 1) return null
    return { shape: located.leg.parts[0]!.shape, at: located.at, metres: located.metres }
}

/** Keeps a bus where it was drawn while its new place is a little behind it. */
export function neverBack(placed: PlacedBus, shown: PlacedBus | undefined): PlacedBus {
    if (!shown?.trip || !placed.trip || shown.trip.direction !== placed.trip.direction) return placed
    const back = shown.metres! - placed.metres!
    return back > 0 && back < BACKWARDS_M ? { ...shown, isEstimate: placed.isEstimate } : placed
}

/**
 * The same for a position of the operator's list of every bus, which is newer than the stops' but
 * knows neither the metres left nor the street: the stops check it and give it its heading.
 */
export function placeListed(
    listed: { lineId: string, latitude: number, longitude: number, bearing?: number },
    track: BusTrack | undefined, shapes: Shape[] | undefined, stops: Map<string, Point>, now: number, paces?: Paces,
): PlacedBus | null {
    const { latitude, longitude } = listed
    const bearing = listed.bearing || 0
    if (track?.lineId === listed.lineId && now - track.seenAt <= ESTIMATE_MAX_MS) {
        // Moved since the stops were read: that receiver is not stuck.
        const moved = metresBetween({ lat: latitude, lng: longitude }, { lat: track.latitude, lng: track.longitude }) > 1
        // Taken now, as far as anyone knows: the list does not say.
        const checked = { ...track, fixAt: now, latitude, longitude, bearing: bearing || track.bearing, since: moved ? {} : track.since, missing: [], forgotten: false }
        const recent = now - track.seenAt <= FRESH_MS
        if (recent || !isUsablePosition(listed)) {
            const placed = placeBus(checked, shapes, stops, now, paces)
            if (placed) return placed.isEstimate ? placed : { ...placed, latitude, longitude }
        }
    }
    return isUsablePosition(listed) ? { latitude, longitude, bearing, isEstimate: false } : null
}

/**
 * A stop answered and the bus was not in it. Either it has been there, or the feed has forgotten it:
 * it does so for minutes with buses that are running, and with those waiting at the end of the line.
 */
export function noteMissing(track: BusTrack, stopId: string, readAt: number): BusTrack {
    if (readAt <= track.seenAt || readAt - track.seenAt > ESTIMATE_MAX_MS) return track
    const missing = [...(track.missing ?? []).filter(m => m.stopId !== stopId), { stopId, readAt: track.missing?.find(m => m.stopId === stopId)?.readAt ?? readAt }]
    const forgotten = track.forgotten || track.calls.some(call => call.stopId === stopId && call.distance !== null
        && call.distance * 1000 > MAX_SPEED_MS * (readAt - call.readAt) + NEAR_STOP_M * 1000)
    return { ...track, missing, forgotten }
}

/** Whether an answer tells anything of the buses it leaves out: an empty one may be a failure. */
export const tellsMissing = (distances: (number | null | undefined)[]) => distances.some(d => typeof d === 'number')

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
