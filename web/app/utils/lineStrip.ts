/**
 * A direction of a line drawn as a strip: its stops as far apart as the time a bus takes between
 * them, and its buses in their place. Pure, so it is tested with plain Node.
 */
import type { BusVehicle } from '~/types/bus'

/** Pixels between two stops: the ones their names need, and more for every second, up to a limit. */
const NAME_PX = 14
const PX_PER_SECOND = 0.22
const MAX_GAP = 84
/** What one leg is taken for while the times are not here. */
const USUAL_SECONDS = 100

export const gapOf = (seconds: number | undefined) => Math.round(Math.min(MAX_GAP, Math.max(20, NAME_PX + (seconds ?? USUAL_SECONDS) * PX_PER_SECOND)))

/**
 * Where on the strips a bus is. It may be running a shorter variant of the direction listed, or one
 * that skips stops: what counts is the pair of stops it is between. Its own direction comes first,
 * since a pair can be in two of them.
 */
export function placeOnStrip(
    directions: { id: string, stops: string[] }[],
    trip: BusVehicle['trip'],
): { direction: number, leg: number, done: number } | null {
    if (!trip) return null
    const order = directions.map((_, i) => i).sort((a, b) => Number(directions[b]!.id === trip.direction) - Number(directions[a]!.id === trip.direction))
    for (const direction of order) {
        const { stops } = directions[direction]!
        const from = stops.indexOf(trip.from)
        const to = from < 0 ? -1 : stops.indexOf(trip.to, from + 1)
        if (to < 0) continue
        const at = Math.min(from + trip.done * (to - from), to - 0.001)
        return { direction, leg: Math.floor(at), done: at - Math.floor(at) }
    }
    return null
}

/** Moves labels down just enough to have `room` each; `tops` in ascending order. */
export function spread(tops: number[], room: number): number[] {
    let floor = -Infinity
    return tops.map((top) => {
        const at = Math.max(top, floor)
        floor = at + room
        return at
    })
}
