import { along, type Shape } from './vehicleEstimate.ts'

/**
 * How long each line takes between one stop and the next, stopping included.
 *
 * Nobody publishes it, so it is measured: the feed gives the buses' GPS positions with the time each
 * one was taken, and two positions of the same bus say how long it needed for the stretch between
 * them. A stretch over several stops is shared out by what is already known of each. What is kept
 * per pair of stops is seconds and metres, so its pace is an average weighted by what was driven.
 *
 * Little seen of a pair, its pace leans on that of every line between those stops, then on the
 * line's own, then on the whole city's. Waits at the ends of the line are not driving: left out.
 *
 * Pure: segmentTimesStore.ts keeps it on disk.
 */

/** Seconds and metres. */
type Sum = [seconds: number, metres: number]

/** City average, seconds per metre (13.7 km/h), measured on 29–30 Dec 2026 over 3,000 km. */
const CITY_PACE = 0.263
/** Metres driven that weigh as much as what a wider group says. */
const PAIR_WEIGHT_M = 400
const LINE_WEIGHT_M = 5_000
/**
 * Another line may wait for its time at a stop where this one does not: line 7 does between 336 and
 * 338, eight minutes for 500 m. What the rest take counts up to this many times the line's own pace.
 */
const MOST_FROM_OTHERS = 2
/** Past this the older half fades, so that a pair follows a change in the street within days. */
const PAIR_MAX_M = 60_000
const LINE_MAX_M = 2_000_000
/** Between two positions of a bus: longer than this, nobody knows what it did meanwhile. */
const MAX_GAP_S = 240
/** Around the ends of the line a bus waits for its time. */
const TERMINUS_M = 60
/** GPS noise: a bus standing still seems to move this much back. */
const NOISE_M = 30
/** 90 km/h: not a bus in this city. */
const MAX_SPEED = 25
/** Seen for this many metres per metre of its length, a pair has a time of its own to show. */
const MEASURED_PASSES = 3

export interface SegmentTime {
    seconds: number
    /** false: this line hardly seen there yet, worked out from its pace and the other lines'. */
    measured: boolean
}

export class SegmentTimes {
    private pairs = new Map<string, Sum>()
    private lines = new Map<string, Sum>()
    /** Where each bus was last seen, to compare with. */
    private last = new Map<string, { at: number, metres: number, shape: Shape }>()

    /** Seconds per metre of a line between two stops in a row. */
    pace(line: string, from: string, to: string): number {
        const lean = (sum: Sum | undefined, on: number, weight: number) => sum ? (sum[0] + on * weight) / (sum[1] + weight) : on
        const ofLine = lean(this.lines.get(line), CITY_PACE, LINE_WEIGHT_M)
        const ofAll = Math.min(lean(this.pairs.get(`*|${from}|${to}`), ofLine, PAIR_WEIGHT_M), ofLine * MOST_FROM_OTHERS)
        return lean(this.pairs.get(`${line}|${from}|${to}`), ofAll, PAIR_WEIGHT_M)
    }

    /** From each stop of a direction to the next. */
    between(line: string, shape: Shape): SegmentTime[] {
        const sums = along(shape.points)
        return shape.stops.slice(1).map((to, i) => {
            const from = shape.stops[i]!
            const metres = sums[shape.at[i + 1]!]! - sums[shape.at[i]!]!
            return {
                seconds: Math.round(metres * this.pace(line, from, to)),
                measured: (this.pairs.get(`${line}|${from}|${to}`)?.[1] ?? 0) >= metres * MEASURED_PASSES,
            }
        })
    }

    /** A bus was `metres` along a direction of its line at `at` (ms). True when it taught something. */
    observe(line: string, bus: string, shape: Shape, at: number, metres: number): boolean {
        const before = this.last.get(bus)
        if (before && at <= before.at) return false
        this.last.set(bus, { at, metres, shape })
        if (before?.shape !== shape) return false
        const seconds = (at - before.at) / 1000
        const moved = metres - before.metres
        const end = along(shape.points).at(-1)!
        if (seconds > MAX_GAP_S || moved < -NOISE_M || moved > seconds * MAX_SPEED) return false
        if (before.metres < TERMINUS_M || metres > end - TERMINUS_M) return false
        this.share(line, shape, before.metres, Math.max(metres, before.metres), seconds)
        return true
    }

    private share(line: string, shape: Shape, start: number, stop: number, seconds: number) {
        const sums = along(shape.points)
        const parts: { pair: string, metres: number, expected: number }[] = []
        for (let i = 1; i < shape.stops.length; i++) {
            const from = sums[shape.at[i - 1]!]!, to = sums[shape.at[i]!]!
            const metres = Math.min(stop, to) - Math.max(start, from)
            // Standing still, all of the time belongs to the pair it stands in.
            const inside = stop > start ? metres > 0 : start >= from && start < to
            if (!inside) continue
            const pair = `${shape.stops[i - 1]}|${shape.stops[i]}`
            parts.push({ pair, metres, expected: Math.max(metres, 0.01) * this.pace(line, shape.stops[i - 1]!, shape.stops[i]!) })
        }
        const total = parts.reduce((sum, part) => sum + part.expected, 0)
        for (const { pair, metres, expected } of parts) {
            const mine = seconds * expected / total
            add(this.pairs, `${line}|${pair}`, mine, metres, PAIR_MAX_M)
            add(this.pairs, `*|${pair}`, mine, metres, PAIR_MAX_M)
            add(this.lines, line, mine, metres, LINE_MAX_M)
        }
    }

    stats() {
        const pairs = [...this.pairs].filter(([key]) => !key.startsWith('*'))
        return { pairs: pairs.length, lines: this.lines.size, kilometres: Math.round([...this.lines.values()].reduce((sum, [, metres]) => sum + metres, 0) / 1000) }
    }

    toJSON() {
        const plain = (sums: Map<string, Sum>) => Object.fromEntries([...sums].map(([key, [s, m]]) => [key, [Math.round(s), Math.round(m)]]))
        return { version: 1, lines: plain(this.lines), pairs: plain(this.pairs) }
    }

    static fromJSON(data: any): SegmentTimes {
        if (data?.version !== 1) throw new Error('unknown format')
        const times = new SegmentTimes()
        for (const [into, from] of [[times.lines, data.lines], [times.pairs, data.pairs]] as const) {
            for (const [key, sum] of Object.entries<any>(from ?? {})) {
                if (sum?.[0] >= 0 && sum?.[1] >= 0) into.set(key, [sum[0], sum[1]])
            }
        }
        return times
    }
}

function add(sums: Map<string, Sum>, key: string, seconds: number, metres: number, max: number) {
    const [s, m] = sums.get(key) ?? [0, 0]
    const fade = m + metres > max ? 0.5 : 1
    sums.set(key, [(s + seconds) * fade, (m + metres) * fade])
}
