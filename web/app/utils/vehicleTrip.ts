/**
 * Which direction of its line a bus is running. The feed gives its position and heading but leaves
 * the destination empty, so it is worked out from the shape of the line: the stretch of street the
 * bus is on, followed the way the bus is facing. Pure, so it is tested with plain Node.
 */
import type { BusLine, BusVehicle } from '~/types/bus'
import { directionEnd } from './directionNames.ts'

interface Point { lat: number, lng: number }
interface Shape { id: string, points: Point[], stops: string[], at: number[] }

export interface VehicleTrip {
    /** Where it is heading; '' when its possible trips part ways. */
    destination: string
    /** The streets it runs along. */
    points: Point[]
}

/** GPS error, plus the width of an avenue drawn as one line. */
const MAX_OFF_M = 60
/** Shapes this much further than the closest one are other streets. */
const SAME_STREET_M = 15
const MAX_TURN = 50

const turn = (a: number, b: number) => Math.abs((a - b + 540) % 360 - 180)

/** The closest stretch of the shape that runs the way the bus is facing. */
function place(points: Point[], bus: Point & { bearing?: number }): { off: number, segment: number } | null {
    const kx = 111_320 * Math.cos(bus.lat * Math.PI / 180), ky = 111_320
    let best: { off: number, segment: number } | null = null
    for (let i = 0; i + 1 < points.length; i++) {
        const ax = (points[i]!.lng - bus.lng) * kx, ay = (points[i]!.lat - bus.lat) * ky
        const dx = (points[i + 1]!.lng - points[i]!.lng) * kx, dy = (points[i + 1]!.lat - points[i]!.lat) * ky
        const length2 = dx * dx + dy * dy
        if (!length2) continue
        const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / length2))
        const off = Math.hypot(ax + t * dx, ay + t * dy)
        if (off > MAX_OFF_M || (best && off >= best.off)) continue
        const heading = Math.atan2(dx, dy) * 180 / Math.PI
        // 0 is what the server sends for "not known"; a bus going north comes as 360.
        if (bus.bearing && turn(heading, bus.bearing) > MAX_TURN) continue
        best = { off, segment: i }
    }
    return best
}

export function tripOf(
    shapes: Shape[] | undefined,
    directions: { id: string | number, name?: string }[] | undefined,
    bus: Point & { bearing?: number },
): VehicleTrip | null {
    const placed = (shapes ?? []).flatMap((shape) => {
        const at = place(shape.points, bus)
        if (!at) return []
        return [{ shape, off: at.off, ahead: shape.stops.filter((_, i) => shape.at[i]! > at.segment) }]
    })
    const closest = Math.min(...placed.map(p => p.off))
    const candidates = placed.filter(p => p.off <= closest + SAME_STREET_M && p.ahead.length)
    if (!candidates.length) return null

    // Some trips stop short on the way to the others' end: both ends are named, nearest first.
    // When they part ways nothing is named: guessing would be worse.
    candidates.sort((a, b) => a.ahead.length - b.ahead.length)
    const longest = candidates.at(-1)!
    const sameWay = candidates.every(c => c.ahead.every((id, i) => id === longest.ahead[i]))
    const ends = new Map<string, string>()
    for (const { shape } of candidates) {
        const end = directionEnd(directions?.find(d => String(d.id) === shape.id)?.name)
        const key = end.toLocaleLowerCase('es').replace(/[\s.]+/g, '')
        if (end && !ends.has(key)) ends.set(key, end)
    }
    return {
        destination: sameWay || ends.size === 1 ? [...ends.values()].join(' - ') : '',
        points: longest.shape.points,
    }
}

/** So close to a stop, a bus is at it. */
const AT_STOP = 0.05

/**
 * Whether a bus is on its way to a stop: it is still ahead on the trip it is doing, or on the next
 * one when it waits at the end of the line. One that would only get there after turning round is not.
 * null when it can't be told.
 */
export function isHeadingTo(stopId: string, line: BusLine | undefined, trip: BusVehicle['trip'] | null): boolean | null {
    if (!line?.directions?.length) return null
    const directions = line.directions.map(d => ({ id: d.id, stops: d.stops.map(s => s.id) }))
    if (!directions.some(d => d.stops.includes(stopId))) return false
    const stops = trip && directions.find(d => d.id === trip.direction)?.stops
    if (!stops) return null
    const from = stops.indexOf(trip.from)
    const to = from < 0 ? -1 : stops.indexOf(trip.to, from + 1)
    if (to < 0) return null
    if (stops.lastIndexOf(stopId) >= (trip.done <= AT_STOP ? from : to)) return true
    if (to < stops.length - 1 || trip.done < 1 - AT_STOP) return false
    const next = directions.filter(d => d.stops[0] === trip.to)
    // Some lines set off from another stop than the one they end at: which trip follows is not known.
    return next.length ? next.some(d => d.stops.includes(stopId)) : null
}
