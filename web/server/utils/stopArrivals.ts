import { fetchArrivals } from './siri'
import { recordArrival } from './arrivalHistory'
import { isServiceAvailable } from './serviceStatus'
import { arrivalModel, learnFromStop, predictArrival } from './arrivalPredictor'
import { closuresOnLine } from './trafficClosures'
import { loadLines } from './catalogues'
import { type CatalogueDirection, fallbackDestination } from './destinationFallback'

// The line catalogue's directions, indexed for presentArrivals() (which is synchronous). Filled
// by refresh() only when SIRI left a destination empty, rebuilt when the catalogue is replaced.
let directionsSource: unknown = null
let directionsByLine = new Map<string, CatalogueDirection[]>()

async function warmDirections() {
    try {
        const lines = await loadLines()
        if (lines === directionsSource) return
        directionsByLine = new Map((lines as any[]).map(l => [String(l.id), l.directions ?? []]))
        directionsSource = lines
    } catch { /* the fallback is a nicety: without the catalogue the destination stays empty */ }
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

    if (fresh.some(a => !a.destination)) await warmDirections()

    learnFromStop(stopId, fresh, observedAt)

    for (const arrival of fresh) {
        if (arrival.vehicleRef && arrival.lineId) {
            recordArrival(stopId, arrival.lineId, arrival.vehicleRef, new Date(arrival.expectedArrivalTime).getTime())
        }
    }

    const arrivals = [...fresh]
    const previous = cache.get(stopId)
    if (previous) {
        const present = new Set(fresh.map(a => a.lineId))
        for (const old of previous.arrivals) {
            if (present.has(old.lineId)) continue
            const minutesLeft = (new Date(old.expectedArrivalTime).getTime() - observedAt) / 60000
            if (minutesLeft >= -KEEP_MISSING_WINDOW_MIN && minutesLeft <= KEEP_MISSING_WINDOW_MIN) {
                arrivals.push({ ...old, isEstimate: true })
                present.add(old.lineId)
            }
        }
    }

    const snapshot = { stopId, arrivals, observedAt }
    cache.set(stopId, snapshot)
    scheduleFollowUp(stopId)
    return snapshot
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
    const minutesTo = (iso: string) => Math.max(0, Math.round((Date.parse(iso) - now) / 60000))
    return snapshot.arrivals
        .filter(arrival => new Date(arrival.expectedArrivalTime).getTime() > now - 60_000)
        .map(arrival => {
            const prediction = predictArrival({
                stopId: snapshot.stopId,
                lineId: arrival.lineId,
                destination: arrival.destination,
                expectedMs: new Date(arrival.expectedArrivalTime).getTime(),
                now,
                isEstimate: !!arrival.isEstimate,
            })
            const low = prediction.earliest ? minutesTo(prediction.earliest) : null
            const high = prediction.latest ? minutesTo(prediction.latest) : null
            const ranged = low !== null && high !== null && high > low
            // A street closed along the route today: the bus may be diverted. Said as "approx."
            // and named; the minutes are not moved, nobody has measured by how much.
            const closures = closuresOnLine(arrival.lineId, now).map(c => ({ street: c.street, until: c.to }))
            const approximate = prediction.approximate || closures.length > 0
            const { distance: _distance, ...rest } = arrival
            // SIRI sometimes leaves the destination empty. Fill it from the line's catalogue for
            // what is shown only: the prediction above keeps keying on what SIRI said, so the
            // history already recorded stays reachable.
            const filled = arrival.destination
                ? { destination: arrival.destination, terminus: false }
                : fallbackDestination(directionsByLine.get(String(arrival.lineId)), snapshot.stopId)
            return {
                ...rest,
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
