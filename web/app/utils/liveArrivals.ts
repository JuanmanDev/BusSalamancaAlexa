/**
 * Arrivals as the page shows them, computed from absolute times at the moment of rendering.
 *
 * The server says when a bus is expected and when it read that from SIRI. The minutes on screen
 * are derived here, every second, from those two facts and the current time — never stored — so
 * a page that comes back from the background cannot show the minutes it had when it left.
 * Data has an age, and past a limit it is not shown at all: an old answer presented as live
 * is worse than a moment of "updating".
 */

/** Below this age the data is shown as live. */
export const ARRIVALS_FRESH_MS = 45_000
/** From this age on the data is not shown: the countdown would be fiction. */
export const ARRIVALS_DISCARD_MS = 3 * 60_000
/** A bus whose expected time passed this long ago is gone. */
const GONE_AFTER_MS = 60_000

export type ArrivalsFreshness = 'live' | 'aging' | 'stale'

/**
 * 'doubtful': the feed's time cannot be true given where the bus is. 'lost': the feed dropped the
 * bus and nobody saw it arrive. In both the predicted times are the server's own, from the position.
 */
export type ArrivalStatus = 'ok' | 'doubtful' | 'lost'

export interface ArrivalPredictionDTO {
    arrivalTime: string
    earliest?: string
    latest?: string
    approximate?: boolean
    basis?: string
    samples?: number
}

export interface ArrivalDTO {
    lineId: string
    lineName?: string
    destination?: string
    expectedArrivalTime: string
    aimedArrivalTime?: string | null
    minutesRemaining?: number
    vehicleRef?: string | null
    location?: { latitude: number, longitude: number }
    isEstimate?: boolean
    observedAt?: string
    prediction?: ArrivalPredictionDTO
    /** Streets the city has closed today along this line's route (open data). */
    closures?: RoadClosure[]
    /** The stop is where this line ends: the bus is finishing its trip (and SIRI gave no destination). */
    terminus?: boolean
    /** Missing means 'ok'. */
    status?: ArrivalStatus | null
    /** How far the bus is, rounded; only for doubtful and lost. */
    distanceMeters?: number | null
}

export interface RoadClosure {
    street: string
    /** Last day of the closure, YYYY-MM-DD. */
    until: string
}

export interface LiveArrival {
    key: string
    lineId: string
    lineName: string
    destination: string
    /** Best estimate of the arrival (ms). */
    at: number
    /** What SIRI itself said (ms). */
    siriAt: number
    earliestAt: number | null
    latestAt: number | null
    aimedAt: number | null
    approximate: boolean
    isEstimate: boolean
    vehicleRef: string | null
    location: { latitude: number, longitude: number } | null
    closures: RoadClosure[]
    terminus: boolean
    status: ArrivalStatus
    distanceMeters: number | null
}

export interface ArrivalView extends LiveArrival {
    minutes: number
    /** Lower and upper end of the range when the estimate is approximate. */
    minutesLow: number | null
    minutesHigh: number | null
}

function ms(value: string | null | undefined): number | null {
    if (!value) return null
    const t = Date.parse(value)
    return Number.isNaN(t) ? null : t
}

export function parseLiveArrival(dto: ArrivalDTO): LiveArrival | null {
    const siriAt = ms(dto.expectedArrivalTime)
    if (siriAt === null) return null
    const at = ms(dto.prediction?.arrivalTime) ?? siriAt
    const vehicleRef = dto.vehicleRef ? String(dto.vehicleRef) : null
    const status: ArrivalStatus = dto.status === 'doubtful' || dto.status === 'lost' ? dto.status : 'ok'
    const distance = dto.distanceMeters
    return {
        key: vehicleRef ? `${dto.lineId}:${vehicleRef}` : `${dto.lineId}:${siriAt}`,
        lineId: String(dto.lineId),
        lineName: dto.lineName || String(dto.lineId),
        destination: dto.destination || '',
        at,
        siriAt,
        earliestAt: ms(dto.prediction?.earliest),
        latestAt: ms(dto.prediction?.latest),
        aimedAt: ms(dto.aimedArrivalTime),
        approximate: status !== 'ok' || !!dto.prediction?.approximate,
        isEstimate: !!dto.isEstimate,
        vehicleRef,
        location: dto.location && Number.isFinite(dto.location.latitude) ? dto.location : null,
        closures: Array.isArray(dto.closures) ? dto.closures.filter(c => c && typeof c.street === 'string' && c.street) : [],
        terminus: !!dto.terminus,
        status,
        distanceMeters: status !== 'ok' && typeof distance === 'number' && Number.isFinite(distance) && distance >= 0 ? distance : null,
    }
}

/** Whole minutes until `at`, rounded the way the server rounds them, never negative. */
export function minutesUntil(at: number, now: number): number {
    return Math.max(0, Math.round((at - now) / 60000))
}

export function arrivalsFreshness(ageMs: number): ArrivalsFreshness {
    if (ageMs < ARRIVALS_FRESH_MS) return 'live'
    if (ageMs < ARRIVALS_DISCARD_MS) return 'aging'
    return 'stale'
}

/** The arrivals still to come at `now`, with their minutes, soonest first. */
export function viewArrivals(arrivals: LiveArrival[], now: number): ArrivalView[] {
    return arrivals
        .filter(a => a.at > now - GONE_AFTER_MS)
        .map(a => {
            // A bus we cannot confirm never reads as "here": 1 is the least it shows.
            const least = a.status === 'ok' ? 0 : 1
            const until = (at: number) => Math.max(least, minutesUntil(at, now))
            const minutes = until(a.at)
            const ranged = a.approximate && a.earliestAt !== null && a.latestAt !== null
            const minutesLow = ranged ? until(a.earliestAt!) : null
            const minutesHigh = ranged ? until(a.latestAt!) : null
            return {
                ...a,
                minutes,
                minutesLow: ranged && minutesHigh! > minutesLow! ? minutesLow : null,
                minutesHigh: ranged && minutesHigh! > minutesLow! ? minutesHigh : null,
            }
        })
        .sort((a, b) => a.at - b.at)
}

/** "hace 40 s", "2 min ago", "vor 3 Min." — the browser knows how to say it in every locale. */
export function formatAge(ageMs: number, locale: string): string {
    const seconds = Math.max(0, Math.round(ageMs / 1000))
    const rtf = new Intl.RelativeTimeFormat(locale, { numeric: 'always', style: 'short' })
    if (seconds < 60) return rtf.format(-Math.max(1, seconds), 'second')
    const minutes = Math.round(seconds / 60)
    if (minutes < 60) return rtf.format(-minutes, 'minute')
    return rtf.format(-Math.round(minutes / 60), 'hour')
}
