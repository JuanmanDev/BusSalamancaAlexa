import { fetchArrivals } from './siri'
import { recordArrival } from './arrivalHistory'
import { isServiceAvailable } from './serviceStatus'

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

export async function getStopArrivals(stopId: string): Promise<StopArrivalsSnapshot> {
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

    const snapshot = { arrivals, observedAt }
    cache.set(stopId, snapshot)
    return snapshot
}

function usableFallback(stopId: string): StopArrivalsSnapshot | null {
    const cached = cache.get(stopId)
    return cached && Date.now() - cached.observedAt < FALLBACK_TTL ? cached : null
}

/**
 * The arrivals of a snapshot as of `now`: minutes counted from the expected time rather than
 * frozen at observation, buses already gone dropped, soonest first. Every route answers through
 * this, so a snapshot served ten seconds after it was read does not claim the minutes it had then.
 */
export function presentArrivals(snapshot: StopArrivalsSnapshot, now = Date.now()) {
    return snapshot.arrivals
        .map(arrival => {
            const expected = new Date(arrival.expectedArrivalTime).getTime()
            return {
                ...arrival,
                minutesRemaining: Math.max(0, Math.round((expected - now) / 60000)),
                observedAt: new Date(snapshot.observedAt).toISOString(),
            }
        })
        .filter(arrival => new Date(arrival.expectedArrivalTime).getTime() > now - 60_000)
        .sort((a, b) => new Date(a.expectedArrivalTime).getTime() - new Date(b.expectedArrivalTime).getTime())
}
