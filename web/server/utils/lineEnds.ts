/**
 * The stops where a line ends and starts again. The feed lists a bus there twice: on the trip that
 * ends, for as long as it stands at the stop ("0 min" for a quarter of an hour, and nobody can get
 * on), and on the one it leaves on next. Seen on 30 Dec 2026 at stop 351 with two buses of line 1
 * waiting: four rows, two of them saying 0 min.
 *
 * What leaves from its first stop leaves on its timetable: of 56 departures measured on 29 and 30
 * Dec 2026, half were between 0 and 1 min after it and four in five between -0.4 and +1.4. The
 * history of arrivals says nothing there, since what it saw is the bus coming to park.
 */
import { AT_STOP_M, type GeoPoint, straightMetres, usableDistance } from './arrivalTrust.ts'
import type { CatalogueDirection } from './destinationFallback.ts'

/** A bus waiting for its time parks anywhere along the stop. */
const PARKED_M = 60
/** Enough time to come, let people off and leave when it should. */
const TURN_ROUND_MS = 2 * 60_000

export interface LineEnds {
    /** The trip ends at this stop. */
    endsHere?: boolean
    /** It ended: the bus is at the stop, and this row is of no use to anyone. */
    finished?: boolean
    /** The trip starts at this stop, and the bus will be there in time: when it leaves (ms). */
    leavesAt?: number
}

/** Marks the arrivals of a stop (changing them) that end or start there. */
export function markLineEnds(arrivals: any[], q: {
    stopId: string
    stop: GeoPoint | null
    now: number
    directionsOf: (lineId: string) => (CatalogueDirection & { id?: string | number })[] | undefined
}): void {
    const marked = arrivals.map((a) => {
        const direction = q.directionsOf(String(a.lineId))?.find(d => d.id !== undefined && String(d.id) === a.track?.directionId)
        const stops = [...(direction?.stops ?? [])].sort((x, y) => (x.order ?? 0) - (y.order ?? 0)).map(s => String(s.id))
        const starts = stops[0] === q.stopId, ends = stops.at(-1) === q.stopId
        return { a, starts: starts && !ends, ends: ends && !starts, distance: usableDistance(a.distance) }
    })
    for (const { a, ends, distance } of marked) {
        if (!ends) continue
        a.endsHere = true
        // Some time after it stops, the feed gives a garbage distance: then its position says it.
        const parked = distance === null && !!q.stop && Number.isFinite(a.location?.latitude)
            && Date.parse(a.expectedArrivalTime) <= q.now + 60_000 && straightMetres(a.location, q.stop) <= PARKED_M
        if (parked || (distance !== null && distance <= AT_STOP_M)) a.finished = true
    }
    for (const { a, starts, distance } of marked) {
        const aimed = Date.parse(a.aimedArrivalTime ?? '')
        if (!starts || !aimed || !a.vehicleRef) continue
        const coming = marked.find(o => o.ends && o.a.vehicleRef === a.vehicleRef && o.a.lineId === a.lineId)
        const here = (distance !== null && distance <= PARKED_M) || coming?.a.finished
        if (here || (coming && Date.parse(coming.a.expectedArrivalTime) + TURN_ROUND_MS <= aimed)) a.leavesAt = aimed
    }
}
