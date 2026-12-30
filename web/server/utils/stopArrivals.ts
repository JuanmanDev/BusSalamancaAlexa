import { fetchArrivals } from './siri'
import { recordArrival } from './arrivalHistory'
import { isServiceAvailable } from './serviceStatus'
import { arrivalModel, learnFromStop, predictArrival } from './arrivalPredictor'
import { closuresOnLine } from './trafficClosures'
import { loadLines, loadStops } from './catalogues'
import { fetchPositions } from './positions'
import { noteVehicles } from './vehicle_aggregator'
import {
    type ArrivalStatus, type GeoPoint, type LostBus, type PositionEstimate,
    AT_STOP_M, assessArrival, estimateFromDistance, followLostBus, loseBus, lostWhileHalted, replaces, STILL_TOLERANCE_M, usableDistance, waitForTimetable,
} from './arrivalTrust'
import { logGhost } from './ghostLog'
import { markLineEnds } from './lineEnds.ts'
import { archive } from './observationArchive.ts'
import { type CatalogueDirection, fallbackDestination } from './destinationFallback'

// The line catalogue's directions, indexed for presentArrivals() (which is synchronous). Filled
// by refresh(), rebuilt when the catalogue is replaced.
let directionsSource: unknown = null
let directionsByLine = new Map<string, CatalogueDirection[]>()

async function warmDirections() {
    try {
        const lines = await loadLines()
        if (lines === directionsSource) return
        directionsByLine = new Map((lines as any[]).map(l => [String(l.id), l.directions ?? []]))
        directionsSource = lines
    } catch { /* a nicety: without the catalogue an empty destination stays so, and line ends go unmarked */ }
}

/**
 * The arrivals of one stop, as every consumer of this server sees them: the page, the batch
 * route the page polls, the Alexa skill and the MCP server (both through the HTTP routes).
 *
 * SIRI is a third-party service and the only source, so the number of calls it gets depends on
 * how many stops are watched, not on how many watchers there are: answers younger than
 * FRESH_TTL are shared, and requests that arrive while a call is in flight wait for it.
 *
 * Every snapshot carries `observedAt`, the moment its data was read from SIRI. When SIRI fails
 * the previous snapshot is served for a while, and that time is what lets the caller say how old
 * it is — or refuse it — instead of passing it off as live.
 */

export interface StopArrivalsSnapshot {
    stopId: string
    arrivals: any[]
    /** When this data was read from SIRI (ms since epoch, server clock). */
    observedAt: number
}

export class ArrivalsUnavailableError extends Error {
    readonly reason = 'service_unavailable'
    constructor(message = 'Bus service unavailable') {
        super(message)
    }
}

const DISTANCE_TTL = 45_000
const FRESH_TTL = Number(process.env.ARRIVALS_FRESH_TTL_MS) || 8000
// How long a snapshot may stand in for SIRI when SIRI fails. Past a few minutes it says more
// about the past than about the next bus; the client shows its age and drops it before this.
const FALLBACK_TTL = 5 * 60 * 1000
// Lines missing from a fresh answer are kept as an estimate if they were due within this window:
// SIRI drops a bus from the stop a little before it actually gets there.
const KEEP_MISSING_WINDOW_MIN = 3

const cache = new Map<string, StopArrivalsSnapshot>()
const inFlight = new Map<string, Promise<StopArrivalsSnapshot>>()

// The arrival model learns when a bus reaches a stop. If nobody happens to look at the stop
// then, the server looks once more right after the bus is due — only for stops someone asked
// about in the last few minutes, one pending look per stop, a bounded number overall.
const FOLLOW_UP = process.env.ARRIVAL_FOLLOW_UP !== '0'
const FOLLOW_UP_WINDOW_MS = 10 * 60_000
const FOLLOW_UP_MAX = 40
const lastAskedAt = new Map<string, number>()
const followUps = new Map<string, ReturnType<typeof setTimeout>>()

function scheduleFollowUp(stopId: string) {
    if (!FOLLOW_UP || followUps.has(stopId) || followUps.size >= FOLLOW_UP_MAX) return
    const asked = lastAskedAt.get(stopId)
    if (asked === undefined || Date.now() - asked > FOLLOW_UP_WINDOW_MS) return
    const at = arrivalModel().followUpAt(stopId)
    if (at === null) return
    const delay = at - Date.now()
    if (delay < FRESH_TTL || delay > 5 * 60_000) return
    const timer = setTimeout(() => {
        followUps.delete(stopId)
        getStopArrivals(stopId, { followUp: true }).catch(() => {})
    }, delay)
    timer.unref?.()
    followUps.set(stopId, timer)
}

export async function getStopArrivals(stopId: string, options: { followUp?: boolean } = {}): Promise<StopArrivalsSnapshot> {
    if (!options.followUp) lastAskedAt.set(stopId, Date.now())
    const cached = cache.get(stopId)
    if (cached && Date.now() - cached.observedAt < FRESH_TTL) return cached

    let pending = inFlight.get(stopId)
    if (!pending) {
        pending = refresh(stopId).finally(() => inFlight.delete(stopId))
        inFlight.set(stopId, pending)
    }
    return pending
}

async function refresh(stopId: string): Promise<StopArrivalsSnapshot> {
    // SIRI answers 200 with nothing when it is unwell, which is indistinguishable from a stop
    // with no buses due. If it cannot even produce the stop catalogue it is down, and saying
    // "no buses are coming" would be a lie — so say nothing rather than something wrong.
    if (!await isServiceAvailable()) {
        const fallback = usableFallback(stopId)
        if (fallback) return fallback
        throw new ArrivalsUnavailableError()
    }

    let fresh: any[]
    try {
        fresh = await fetchArrivals(stopId)
    } catch (error) {
        const fallback = usableFallback(stopId)
        if (fallback) {
            console.warn(`[Arrivals] Fetch failed for stop ${stopId}, serving the snapshot from ${new Date(fallback.observedAt).toISOString()}`)
            return fallback
        }
        console.warn(`[Arrivals] Fetch failed for stop ${stopId}:`, (error as Error).message)
        throw new ArrivalsUnavailableError()
    }

    const observedAt = Date.now()

    await warmDirections()
    markLineEnds(fresh, { stopId, stop: await stopPoint(stopId), now: observedAt, directionsOf: line => directionsByLine.get(line) })

    learnFromStop(stopId, fresh, observedAt)
    noteVehicles(stopId, fresh, observedAt)

    for (const arrival of fresh) {
        if (arrival.vehicleRef && arrival.lineId) {
            recordArrival(stopId, arrival.lineId, arrival.vehicleRef, new Date(arrival.expectedArrivalTime).getTime())
        }
    }

    const previous = cache.get(stopId)
    if (previous) noteStandingStill(previous, fresh, observedAt)
    const arrivals = [...fresh]
    if (previous) {
        const lost = await keepLostBuses(stopId, previous, fresh, observedAt)
        arrivals.push(...lost)
        // A lost bus does not stand for its line: the one that was about to arrive is kept as well.
        const present = new Set(fresh.map(a => a.lineId))
        const keptAsLost = new Set(lost.map(busKey))
        for (const old of previous.arrivals) {
            if (present.has(old.lineId) || old.lost || keptAsLost.has(busKey(old))) continue
            // Last seen at the stop: it came and left.
            if ((usableDistance(old.distance) ?? Infinity) <= AT_STOP_M) continue
            const minutesLeft = (new Date(old.expectedArrivalTime).getTime() - observedAt) / 60000
            if (minutesLeft >= -KEEP_MISSING_WINDOW_MIN && minutesLeft <= KEEP_MISSING_WINDOW_MIN) {
                arrivals.push({ ...old, isEstimate: true })
                present.add(old.lineId)
            }
        }
    }

    const snapshot = { stopId, arrivals, observedAt }
    logDoubts(snapshot)
    archive('said', {
        t: observedAt, s: stopId,
        a: presentArrivals(snapshot, observedAt).map(a => [
            a.lineId, a.vehicleRef, a.minutesRemaining, a.minutesLow, a.minutesHigh, a.approximate ? 1 : 0, a.status, a.prediction.basis,
        ]),
    })
    cache.set(stopId, snapshot)
    scheduleFollowUp(stopId)
    return snapshot
}

const busKey = (a: any) => `${a.lineId}|${a.vehicleRef}`

/** Since when each bus has not moved: a bus "due now" that stands still is not arriving. */
function noteStandingStill(previous: StopArrivalsSnapshot, fresh: any[], observedAt: number) {
    const before = new Map(previous.arrivals.filter(a => a.vehicleRef && !a.lost).map(a => [busKey(a), a]))
    for (const a of fresh) {
        const old = before.get(busKey(a))
        const was = usableDistance(old?.distance)
        const is = usableDistance(a.distance)
        const from = old?.stillFrom ?? was
        if (is !== null && from !== null && Math.abs(is - from) < STILL_TOLERANCE_M) {
            a.stillSince = old.stillSince ?? previous.observedAt
            a.stillFrom = from
        } else {
            a.stillSince = observedAt
            a.stillFrom = is
        }
    }
}

/** Where the lost buses are now, by vehicle. Asked only when there are some, and never for long. */
const POSITIONS_WAIT_MS = 1500
async function positionsById(): Promise<Map<string, { lineId: string } & GeoPoint>> {
    try {
        const list = await Promise.race([
            fetchPositions(),
            new Promise<never>((_, reject) => { setTimeout(() => reject(new Error('timeout')), POSITIONS_WAIT_MS).unref?.() }),
        ])
        return new Map(list.filter(v => Number.isFinite(v.latitude) && Number.isFinite(v.longitude)).map(v => [v.id, v]))
    } catch {
        return new Map() // without positions, the last known distance does
    }
}

async function stopPoint(stopId: string): Promise<GeoPoint | null> {
    try {
        const stop = (await loadStops() as any[]).find(s => String(s.id) === stopId)
        return Number.isFinite(stop?.latitude) && Number.isFinite(stop?.longitude) ? stop : null
    } catch {
        return null
    }
}

/**
 * Buses the previous answer had and this one does not, that cannot have arrived (see
 * arrivalTrust.ts), each kept beside the other buses of its line until it is listed again, gets
 * here, or nothing more is known of it.
 */
async function keepLostBuses(stopId: string, previous: StopArrivalsSnapshot, fresh: any[], now: number): Promise<any[]> {
    // The fallback source gives no distances and may name buses its own way: what it does not list
    // is no news of the bus. Buses already lost are still followed.
    const comparable = !fresh.length || fresh.some(a => usableDistance(a.distance) !== null)
    const listed = new Set(fresh.map(busKey))
    const missing = previous.arrivals.filter(a => a.vehicleRef && usableDistance(a.distance) !== null && !a.isEstimate)
        .filter(a => {
            if (listed.has(busKey(a))) {
                if (a.lost) logGhost('back', stopId, a, { afterS: Math.round((now - a.lost.since) / 1000) })
                return false
            }
            return a.lost || (comparable && !arrivalModel().hasArrived(stopId, a.lineId, a.vehicleRef, now))
        })
    if (!missing.length) return []

    const before = new Set(previous.arrivals.map(busKey))
    const newcomers = fresh.filter(a => !before.has(busKey(a)))
    const stop = await stopPoint(stopId)
    const candidates = missing
        .map(a => ({ a, bus: (a.lost as LostBus | undefined) ?? loseBus({
            expectedMs: Date.parse(a.expectedArrivalTime), lastSeenAt: previous.observedAt, now, distance: a.distance, location: a.location, stop,
        }) }))
        .filter((c): c is { a: any, bus: LostBus } => c.bus !== null)
    if (!candidates.length) return []

    const positions = await positionsById()
    const kept: any[] = []
    for (const { a, bus } of candidates) {
        if (!a.lost) logGhost('lost', stopId, a, { distance: Math.round(bus.distance) })
        const position = positions.get(String(a.vehicleRef))
        const followed = followLostBus(bus, {
            now, stop, pace: arrivalModel().paceOf(a.lineId), aimedMs: aimedOf(a),
            position: position?.lineId === String(a.lineId) ? position : null,
        })
        if (!followed || newcomers.some(n => n.lineId === a.lineId
            && (!n.destination || !a.destination || n.destination === a.destination) && replaces(n.distance, followed, now))) {
            logGhost('gone', stopId, a, { afterS: Math.round((now - bus.since) / 1000) })
            continue
        }
        kept.push({ ...a, lost: followed, location: followed.at === now && position
            ? { latitude: position.latitude, longitude: position.longitude }
            : a.location })
    }
    return kept
}

const aimedOf = (arrival: any): number | null => Date.parse(arrival.aimedArrivalTime ?? '') || null

function trustOf(arrival: any, observedAt: number) {
    const pace = arrivalModel().paceOf(arrival.lineId)
    if (arrival.lost) {
        const bus = arrival.lost as LostBus
        const estimate = waitForTimetable(estimateFromDistance(bus.distance, bus.at, pace), bus.at, aimedOf(arrival), lostWhileHalted(bus, arrival.stillSince))
        return { status: 'lost' as const, estimate, distance: bus.distance }
    }
    // Kept from an earlier answer: its distance is from then, and says nothing about now.
    if (arrival.isEstimate) return { status: 'ok' as const, estimate: null, distance: null }
    return {
        ...assessArrival({
            expectedMs: Date.parse(arrival.expectedArrivalTime), observedAt, distance: arrival.distance, pace,
            stillSince: arrival.stillSince, aimedMs: aimedOf(arrival),
        }),
        distance: usableDistance(arrival.distance),
    }
}

/** One line when a bus becomes doubtful, not one per look: this is what explains the next ghost. */
const doubted = new Map<string, number>()
function logDoubts(snapshot: StopArrivalsSnapshot) {
    for (const [key, at] of doubted) if (snapshot.observedAt - at > 15 * 60_000) doubted.delete(key)
    for (const a of snapshot.arrivals) {
        if (a.lost || !a.vehicleRef || trustOf(a, snapshot.observedAt).status !== 'doubtful') continue
        const key = `${snapshot.stopId}|${busKey(a)}`
        if (!doubted.has(key)) logGhost('doubtful', snapshot.stopId, a, { distance: a.distance })
        doubted.set(key, snapshot.observedAt)
    }
}

function usableFallback(stopId: string): StopArrivalsSnapshot | null {
    const cached = cache.get(stopId)
    return cached && Date.now() - cached.observedAt < FALLBACK_TTL ? cached : null
}

/**
 * The arrivals of a snapshot as of `now`, as every client says them: the time comes from the
 * arrival model (SIRI corrected with this app's history, or SIRI as is when there is none),
 * minutes counted from it at `now`, a range when the history is too spread to promise a minute,
 * buses already gone dropped, soonest first. The web page, the HTTP API, the Alexa skill and the
 * MCP server all answer through this one function.
 */
export function presentArrivals(snapshot: StopArrivalsSnapshot, now = Date.now()) {
    // A bus moves some 300 m a minute: past that age the distance is no longer where it is.
    const placed = now - snapshot.observedAt <= DISTANCE_TTL
    const minutesTo = (iso: string) => Math.max(0, Math.round((Date.parse(iso) - now) / 60000))
    return snapshot.arrivals
        .filter(arrival => !arrival.finished)
        .map(arrival => ({ arrival, trust: trustOf(arrival, snapshot.observedAt) }))
        // Gone by the time we say, not by the feed's: a bus it counts as past may still be far.
        .filter(({ arrival, trust }) => trust.status !== 'ok'
            || Math.max(Date.parse(arrival.expectedArrivalTime), trust.estimate?.at ?? 0) > now - 60_000)
        .map(({ arrival, trust }) => {
            const status: ArrivalStatus = trust.status
            const model = predictArrival({
                stopId: snapshot.stopId,
                lineId: arrival.lineId,
                destination: arrival.destination,
                expectedMs: new Date(arrival.expectedArrivalTime).getTime(),
                now,
                isEstimate: !!arrival.isEstimate,
            })
            const prediction = arrival.leavesAt && status === 'ok' && !arrival.isEstimate
                ? { ...model, arrivalTime: new Date(Math.max(arrival.leavesAt, now)).toISOString(), earliest: null, latest: null, approximate: false, basis: 'timetable' as const }
                : trust.estimate ? withPosition(model, trust.estimate, status, now) : model
            const low = prediction.earliest ? minutesTo(prediction.earliest) : null
            const high = prediction.latest ? minutesTo(prediction.latest) : null
            const ranged = low !== null && high !== null && high > low
            // A street closed along the route today: the bus may be diverted. Said as "approx."
            // and named; the minutes are not moved, nobody has measured by how much.
            const closures = closuresOnLine(arrival.lineId, now).map(c => ({ street: c.street, until: c.to }))
            const approximate = prediction.approximate || closures.length > 0
            const { distance: _distance, lost: _lost, stillSince: _since, stillFrom: _from, track: _track,
                endsHere, finished: _finished, leavesAt: _leaves, ...rest } = arrival
            // SIRI sometimes leaves the destination empty. Fill it from the line's catalogue for
            // what is shown only: the prediction above keeps keying on what SIRI said, so the
            // history already recorded stays reachable.
            const filled = arrival.destination
                ? { destination: arrival.destination, terminus: !!endsHere }
                : fallbackDestination(directionsByLine.get(String(arrival.lineId)), snapshot.stopId)
            return {
                ...rest,
                isEstimate: !!arrival.isEstimate || status === 'lost',
                /** 'doubtful': the feed's time contradicts the bus's position; 'lost': the feed dropped it. */
                status,
                distanceMeters: status === 'ok' || trust.distance === null ? null : Math.round(trust.distance / 50) * 50,
                /** The same for any bus, while it is recent: the Alexa skill says whether it is near. */
                metersAway: !placed || trust.distance === null || trust.distance < 0 ? null : Math.round(trust.distance / 50) * 50,
                destination: filled.destination,
                terminus: filled.terminus,
                minutesRemaining: minutesTo(prediction.arrivalTime),
                minutesLow: ranged ? low : null,
                minutesHigh: ranged ? high : null,
                approximate,
                closures,
                prediction: { ...prediction, approximate },
                observedAt: new Date(snapshot.observedAt).toISOString(),
            }
        })
        .sort((a, b) => Date.parse(a.prediction.arrivalTime) - Date.parse(b.prediction.arrivalTime))
}

/**
 * The model's answer when the announced time is impossible: never sooner than the bus can be here.
 * A doubtful or lost bus is never "arriving": at least a minute away, and always with a range.
 */
function withPosition(model: ReturnType<typeof predictArrival>, estimate: PositionEstimate, status: ArrivalStatus, now: number) {
    if (status === 'ok') {
        if (estimate.at <= Date.parse(model.arrivalTime)) return model
        return { ...model, arrivalTime: new Date(estimate.at).toISOString(), earliest: null, latest: null, approximate: true, basis: 'position' as const }
    }
    // Past the time we gave and still not here: halfway to the latest it should come, not "1 min" on end.
    const at = Math.max(estimate.at, now + 60_000, estimate.at < now + 60_000 ? (now + estimate.latest) / 2 : 0)
    return {
        ...model,
        arrivalTime: new Date(at).toISOString(),
        earliest: new Date(Math.min(at, Math.max(estimate.earliest, now + 60_000))).toISOString(),
        latest: new Date(Math.max(estimate.latest, at + 120_000)).toISOString(),
        approximate: true,
        basis: 'position' as const,
    }
}
