/**
 * Which lines take you from one stop to another without changing bus, and the streets they use.
 * Pure, so it is tested with plain Node.
 */
import type { BusLine, BusStop, RouteLine } from '~/types/bus'

interface Shape { points: { lat: number, lng: number }[], stops: string[], at: number[] }

/** Lines taking more than this times the stops of the quickest one are not worth waiting for. */
const MAX_DETOUR = 1.8

/** Shortest ride from `from` to a later `to` in one direction (a loop calls at a stop twice). */
function ride(stops: string[], from: string, to: string): [number, number] | null {
    let best: [number, number] | null = null
    let board = -1
    stops.forEach((id, i) => {
        if (id === to && board >= 0 && (!best || i - board < best[1] - best[0])) best = [board, i]
        if (id === from) board = i
    })
    return best
}

/**
 * Every line that calls at `from` and later, in the same direction, at `to`; fewest stops first.
 * `running` holds the lines on the street now: others (night buses by day) are left out. Empty
 * or missing, nothing is known and none is.
 */
export function linesBetween(lines: BusLine[], from: string, to: string, running?: Set<string>): RouteLine[] {
    const found: RouteLine[] = []
    for (const line of lines) {
        if (running?.size && !running.has(line.id)) continue
        let stops = Infinity
        for (const direction of line.directions ?? []) {
            const hit = ride(direction.stops.map(s => s.id), from, to)
            if (hit) stops = Math.min(stops, hit[1] - hit[0])
        }
        if (stops < Infinity) found.push({ id: line.id, stops })
    }
    found.sort((a, b) => a.stops - b.stops || a.id.localeCompare(b.id, 'es', { numeric: true }))
    return found.filter(line => line.stops <= Math.max(found[0]!.stops + 2, found[0]!.stops * MAX_DETOUR))
}

/** The stretch of a line's shape between two of its stops. */
export function rideShape(shapes: Shape[] | undefined, from: string, to: string): { lat: number, lng: number }[] | null {
    let best: { points: Shape['points'], length: number } | null = null
    for (const { points, stops, at } of shapes ?? []) {
        const hit = ride(stops, from, to)
        if (hit && (!best || hit[1] - hit[0] < best.length)) {
            best = { points: points.slice(at[hit[0]]!, at[hit[1]]! + 1), length: hit[1] - hit[0] }
        }
    }
    return best && best.points.length > 1 ? best.points : null
}

/**
 * The directions of a line worth listing: the longest first, then only those that call at some
 * stop not listed yet. Lines have up to a dozen variants, most of them a piece of another.
 */
export function mainDirections<T extends { stops: { id: string }[] }>(directions: T[]): T[] {
    const listed = new Set<string>()
    return [...directions]
        .sort((a, b) => b.stops.length - a.stops.length)
        .filter((direction) => {
            if (!direction.stops.some(stop => !listed.has(stop.id))) return false
            direction.stops.forEach(stop => listed.add(stop.id))
            return true
        })
}

/** The directions worth listing of a line, named "Origin → End", with the stops that are known. */
export function listedDirections(line: BusLine | undefined, stops: BusStop[]): { id: string, name: string, stops: BusStop[] }[] {
    const byId = new Map(stops.map(stop => [stop.id, stop]))
    return mainDirections(line?.directions ?? []).map(direction => ({
        id: direction.id,
        name: direction.name.replace(/\s*\(\d+\)/g, '').replace(/\s*(?:&gt;|>)\s*/g, ' → '),
        stops: direction.stops.map(stop => byId.get(stop.id)).filter((stop): stop is BusStop => !!stop),
    })).filter(direction => direction.stops.length)
}
