/**
 * Ghost buses: arrivals the official feed announces but the bus's own position contradicts, and
 * buses the feed stops listing before they reach the stop.
 *
 * Recorded on 22 Dec 2026 (line 14, bus 144, stop 199): the bus reached the end of the line at
 * 17:13 and waited there, 885 m from the stop, for its next departure. The feed, which until then
 * had said 17:23, forgot the wait and said 17:16; let that time run out with the bus parked;
 * dropped it from the list for three minutes; and listed it again for 17:23. It came at 17:24
 * (timetable: 17:25). Seen from the stop: "arriving", nothing, and a bus out of nowhere.
 *
 * Here the distance the feed gives, the pace buses of the line really keep (learned by the arrival
 * model) and the timetable decide whether an announced time is possible. Three outcomes:
 *
 *   ok        the time stands (or is held back to the soonest the bus can be there);
 *   doubtful  the time cannot be true: ours, from the distance left, is said instead, as a range;
 *   lost      the feed dropped the bus and it cannot have arrived yet: kept for some minutes, with
 *             a time from its last known position (its GPS, when it still reports one).
 *
 * A bus standing still ahead of its timetable is taken to be waiting for it.
 *
 * Without a distance nothing is claimed. Pure, tested with plain Node.
 */

export type ArrivalStatus = 'ok' | 'doubtful' | 'lost'

/** Seconds per metre, stops and traffic lights included. */
export interface Pace { fast: number, typical: number, slow: number }

/** Used until enough arrivals have been measured (what the feed itself assumes: 3 to 5 m/s). */
export const DEFAULT_PACE: Pace = { fast: 1 / 7, typical: 1 / 4, slow: 1 / 2 }

/** Closer than this, the bus is at the stop. */
export const AT_STOP_M = 30
/** No bus covers ground faster than this on a city street, whatever the feed says (m/s). */
export const MAX_SPEED_MS = 9
/** Distances beyond this are garbage (the feed has said 75 km): treated as unknown. */
const MAX_DISTANCE_M = 20_000
/**
 * The announced time falls this short of the usual pace: doubtful, not just a little early. A bus
 * on the move gets more benefit of the doubt: on a clear road some do 10 m/s.
 */
const DOUBTFUL_SHORTFALL_MS = 120_000
const DOUBTFUL_SHORTFALL_MOVING_MS = 180_000
const HALTED_MS = 50_000
/** Halted and announced this long before its timetable: waiting for its departure. */
const AHEAD_MS = 5 * 60_000
/** A timetable time further ahead than this is not believed to be this trip's. */
const TIMETABLE_MAX_MS = 20 * 60_000
const TIMETABLE_LATE_MS = 2 * 60_000
/**
 * A bus halted ahead of its timetable does not leave much before it: of 62 arrivals of line 14 at
 * stop 199 (28 and 29 Dec 2026) the earliest came 1.9 min before the timetable, 90% within -1 and +2.
 */
const TIMETABLE_EARLY_MS = 2 * 60_000
/** Standing still this long while announced as due: doubtful at any distance. */
const STILL_MS = 150_000
const STILL_MIN_DISTANCE_M = 60
const DUE_MS = 30_000
/** Moving less than this between looks is standing still: parked, the distance wanders by some 35 m. */
export const STILL_TOLERANCE_M = 50

/** Only a bus due this soon is missed when it disappears; further ahead the feed reshuffles trips. */
const LOST_DUE_WITHIN_MS = 10 * 60_000
/** A lost bus is shown at most this long... */
const LOST_MAX_MS = 12 * 60_000
/** ...and, with no position to follow, this long past the latest it should have come. */
const LOST_GRACE_MS = 2 * 60_000

export function usableDistance(distance: unknown): number | null {
    return typeof distance === 'number' && Number.isFinite(distance) && Math.abs(distance) <= MAX_DISTANCE_M ? distance : null
}

export interface PositionEstimate { at: number, earliest: number, latest: number }

/** When a bus `distanceM` away at `from` gets here at the line's pace. */
export function estimateFromDistance(distanceM: number, from: number, pace: Pace): PositionEstimate {
    const d = Math.max(0, distanceM) * 1000
    return { at: from + d * pace.typical, earliest: from + d * pace.fast, latest: from + d * pace.slow }
}

/**
 * The estimate of a doubtful or lost bus that is ahead of its timetable: it will probably wait, so
 * the timetable is the best guess; it may also leave at once, so its distance is the soonest.
 * One already halted is waiting: then the soonest is little before the timetable.
 */
export function waitForTimetable(estimate: PositionEstimate, from: number, aimedMs: number | null | undefined, halted = false): PositionEstimate {
    if (!aimedMs || !Number.isFinite(aimedMs) || aimedMs <= estimate.at || aimedMs - from > TIMETABLE_MAX_MS) return estimate
    const earliest = halted ? Math.max(estimate.at, aimedMs - TIMETABLE_EARLY_MS) : estimate.at
    return { at: aimedMs, earliest, latest: Math.max(estimate.latest, aimedMs + TIMETABLE_LATE_MS) }
}

export interface Assessment {
    status: 'ok' | 'doubtful'
    /** Our own time, when the announced one is impossible; null: the announced one stands. */
    estimate: PositionEstimate | null
}

const STANDS: Assessment = { status: 'ok', estimate: null }

export function assessArrival(q: {
    expectedMs: number, observedAt: number, distance: unknown, pace: Pace
    /** Since when the bus has not moved. */
    stillSince?: number
    /** The timetable's time for this bus at this stop. */
    aimedMs?: number | null
}): Assessment {
    const distance = usableDistance(q.distance)
    if (distance === null || distance <= AT_STOP_M) return STANDS
    const estimate = estimateFromDistance(distance, q.observedAt, q.pace)
    const stillMs = q.stillSince === undefined ? 0 : q.observedAt - q.stillSince
    const still = stillMs >= STILL_MS
        && distance >= STILL_MIN_DISTANCE_M && q.expectedMs - q.observedAt <= DUE_MS
    // Announced sooner than the bus can cover the distance?
    const impossible = q.observedAt + (distance / MAX_SPEED_MS) * 1000 > q.expectedMs
    const waiting = stillMs >= HALTED_MS && distance >= STILL_MIN_DISTANCE_M && !!q.aimedMs
        && q.aimedMs - q.expectedMs >= AHEAD_MS && q.aimedMs - q.observedAt <= TIMETABLE_MAX_MS
    if (!impossible && !still && !waiting) return STANDS
    const shortfall = estimate.at - q.expectedMs
    if (still || waiting || shortfall >= (stillMs >= HALTED_MS ? DOUBTFUL_SHORTFALL_MS : DOUBTFUL_SHORTFALL_MOVING_MS)) {
        return { status: 'doubtful', estimate: waitForTimetable(estimate, q.observedAt, q.aimedMs, stillMs >= HALTED_MS) }
    }
    // Only held back to the soonest it can be here.
    return { status: 'ok', estimate: { ...estimate, at: estimate.earliest } }
}

// --- Buses the feed dropped --------------------------------------------------------------

export interface GeoPoint { latitude: number, longitude: number }

/** What is known of a bus the feed stopped listing. */
export interface LostBus {
    since: number
    /** Metres left along the route, and when that was true. */
    distance: number
    at: number
    /** Route metres per straight metre when last listed: turns a GPS fix into metres left. */
    detour: number | null
    /** Closest it has been since (straight metres), to notice that it went past. */
    closestM: number | null
    /** Metres left and time of its last listing: how soon it can be here at all. */
    origin: { distance: number, at: number }
}

/** It was standing still when last listed, and has not moved since as far as is known. */
export function lostWhileHalted(bus: LostBus, stillSince: number | undefined): boolean {
    return stillSince !== undefined && bus.origin.at - stillSince >= HALTED_MS
        && Math.abs(bus.distance - bus.origin.distance) < STILL_TOLERANCE_M
}

export function straightMetres(a: GeoPoint, b: GeoPoint): number {
    const k = 111_320
    const x = (a.longitude - b.longitude) * k * Math.cos((a.latitude * Math.PI) / 180)
    return Math.hypot(x, (a.latitude - b.latitude) * 110_540)
}

/**
 * Whether a bus listed at `lastSeenAt` and missing at `now` cannot have arrived in between: it was
 * further than it could drive. Otherwise the ordinary explanation holds, it got here.
 */
export function cannotHaveArrived(distance: number, lastSeenAt: number, now: number): boolean {
    return distance > AT_STOP_M + (MAX_SPEED_MS * Math.max(0, now - lastSeenAt)) / 1000
}

export function loseBus(q: {
    expectedMs: number, lastSeenAt: number, now: number, distance: unknown
    location?: GeoPoint | null, stop?: GeoPoint | null
}): LostBus | null {
    const distance = usableDistance(q.distance)
    if (distance === null || !cannotHaveArrived(distance, q.lastSeenAt, q.now)) return null
    if (q.expectedMs - q.now > LOST_DUE_WITHIN_MS) return null
    const straight = q.location && q.stop ? straightMetres(q.location, q.stop) : null
    return {
        since: q.now,
        distance,
        at: q.lastSeenAt,
        detour: straight && straight > 50 ? Math.min(3, Math.max(1, distance / straight)) : null,
        closestM: straight,
        origin: { distance, at: q.lastSeenAt },
    }
}

/** At the stop, or past it: straight metres. */
const HERE_M = 60
const PASSED_CLOSE_M = 120
const PASSED_AWAY_M = 150

/**
 * One more look at a lost bus. `position` is its own GPS now, if it still reports one. Returns
 * null when there is nothing left to say: it got here, went past, or has been gone too long.
 */
export function followLostBus(bus: LostBus, q: { now: number, pace: Pace, aimedMs?: number | null, position?: GeoPoint | null, stop?: GeoPoint | null }): LostBus | null {
    if (q.now - bus.since > LOST_MAX_MS) return null
    if (q.position && q.stop) {
        const straight = straightMetres(q.position, q.stop)
        // A bus on the other side of the street, still on its way to the end of the line, is not here.
        const canBeHere = !cannotHaveArrived(bus.origin.distance, bus.origin.at, q.now)
        if (canBeHere && straight <= HERE_M) return null
        const closestM = canBeHere ? Math.min(bus.closestM ?? Infinity, straight) : null
        if (closestM !== null && closestM <= PASSED_CLOSE_M && straight - closestM >= PASSED_AWAY_M) return null
        return { ...bus, closestM, distance: straight * (bus.detour ?? 1.3), at: q.now }
    }
    const estimate = waitForTimetable(estimateFromDistance(bus.distance, bus.at, q.pace), bus.at, q.aimedMs)
    if (q.now > estimate.latest + LOST_GRACE_MS) return null
    return bus
}

const SAME_BUS_M = 400

/** A bus of the same line that was not listed before, about where the lost one is: the same bus, renamed. */
export function replaces(fresh: unknown, bus: LostBus, now: number): boolean {
    const distance = usableDistance(fresh)
    if (distance === null) return false
    const covered = (MAX_SPEED_MS * Math.max(0, now - bus.at)) / 1000
    return distance <= bus.distance + SAME_BUS_M && distance >= bus.distance - covered - SAME_BUS_M
}
