/**
 * Draws a bus line along the streets it uses.
 *
 * A general car router gets this wrong: it may not use bus-only streets or contraflow bus lanes,
 * and it snaps each stop to the nearest street even when that is the other carriageway, so the
 * line drives round the block to come back to it. Here the whole direction is solved at once: every
 * stop keeps several candidate streets, and the cheapest path through one of each wins.
 *
 * Pure: the street data comes in as an argument (server/assets/streets.json, written by
 * scripts/build-streets.mjs).
 */
import type { LatLng } from './mapFrame'

export interface StreetData {
    /** lat, lng, lat, lng… in 1e-5 degrees. */
    nodes: number[]
    /** [cost per metre × 100, 1 = forward | 2 = backward, ...node indexes] */
    ways: number[][]
    /** [from way, via node, to way, 1 = only this turn | 0 = not this turn] */
    turns: number[][]
}

export interface RoutedLine {
    points: LatLng[]
    /** For each stop, the index in `points` where the line passes it. Never decreases. */
    at: number[]
    /** Legs with no path on the street network, drawn straight. */
    straightLegs: number
}

/** Streets further than this from a stop are not candidates. */
const SNAP_RADIUS_M = 45
/** Tried in turn for a stop with no street that close: inside a recycling plant, a hospital's grounds… */
const FAR_SNAP_RADII_M = [150, 300]
const MAX_CANDIDATES = 10
/** Cost per metre between the stop and the street. */
const SNAP_COST = 3
/** The stop is on the left of a bus going this way: the bus would open its doors to the traffic. */
const WRONG_SIDE_COST = 120
const U_TURN_COST = 600
const FORBIDDEN_TURN_COST = 800
/** A sharp corner costs a little, so the line does not zigzag through side streets. */
const CORNER_COST = 25
/** Points this close to the straight line between their neighbours are dropped. */
const SIMPLIFY_M = 1.5

const M_PER_DEG = 111_320
const CELL_M = 60

interface Candidate { edge: number, t: number, cost: number }

class MinHeap {
    private keys: number[] = []
    private values: number[] = []
    get size() { return this.keys.length }
    push(key: number, value: number) {
        const { keys, values } = this
        let i = keys.length
        while (i > 0) {
            const parent = (i - 1) >> 1
            if (keys[parent]! <= key) break
            keys[i] = keys[parent]!
            values[i] = values[parent]!
            i = parent
        }
        keys[i] = key
        values[i] = value
    }
    pop(): [number, number] {
        const { keys, values } = this
        const top: [number, number] = [keys[0]!, values[0]!]
        const key = keys.pop()!
        const value = values.pop()!
        const n = keys.length
        if (n) {
            let i = 0
            for (;;) {
                let child = 2 * i + 1
                if (child >= n) break
                if (child + 1 < n && keys[child + 1]! < keys[child]!) child++
                if (keys[child]! >= key) break
                keys[i] = keys[child]!
                values[i] = values[child]!
                i = child
            }
            keys[i] = key
            values[i] = value
        }
        return top
    }
}

export function createStreetRouter(data: StreetData) {
    const nodeCount = data.nodes.length / 2
    const kx = M_PER_DEG * Math.cos((data.nodes[0]! / 1e5) * Math.PI / 180)
    const x = new Float64Array(nodeCount)
    const y = new Float64Array(nodeCount)
    for (let i = 0; i < nodeCount; i++) {
        y[i] = data.nodes[2 * i]! / 1e5 * M_PER_DEG
        x[i] = data.nodes[2 * i + 1]! / 1e5 * kx
    }

    // Directed edges: the search runs on them, not on nodes, so turns can have a cost.
    const from: number[] = []
    const to: number[] = []
    const way: number[] = []
    const cost: number[] = []
    const out: number[][] = Array.from({ length: nodeCount }, () => [])
    const grid = new Map<string, number[]>()

    const addEdge = (a: number, b: number, w: number, perMetre: number) => {
        const id = from.length
        from.push(a)
        to.push(b)
        way.push(w)
        cost.push(Math.max(0.1, Math.hypot(x[b]! - x[a]!, y[b]! - y[a]!)) * perMetre)
        out[a]!.push(id)
        const [x0, x1] = [Math.min(x[a]!, x[b]!), Math.max(x[a]!, x[b]!)]
        const [y0, y1] = [Math.min(y[a]!, y[b]!), Math.max(y[a]!, y[b]!)]
        for (let cx = Math.floor(x0 / CELL_M); cx <= Math.floor(x1 / CELL_M); cx++) {
            for (let cy = Math.floor(y0 / CELL_M); cy <= Math.floor(y1 / CELL_M); cy++) {
                const key = `${cx},${cy}`
                const cell = grid.get(key)
                if (cell) cell.push(id)
                else grid.set(key, [id])
            }
        }
    }
    data.ways.forEach(([perMetre, directions, ...path], w) => {
        for (let i = 1; i < path.length; i++) {
            if (path[i] === path[i - 1]) continue
            if (directions! & 1) addEdge(path[i - 1]!, path[i]!, w, perMetre! / 100)
            if (directions! & 2) addEdge(path[i]!, path[i - 1]!, w, perMetre! / 100)
        }
    })

    const forbidden = new Set<string>()
    const only = new Map<string, Set<number>>()
    for (const [a, via, b, isOnly] of data.turns) {
        if (!isOnly) {
            forbidden.add(`${a}:${via}:${b}`)
            continue
        }
        const key = `${a}:${via}`
        if (!only.has(key)) only.set(key, new Set())
        only.get(key)!.add(b!)
    }

    function turnCost(e: number, f: number): number {
        const via = to[e]!
        if (to[f] === from[e]) return U_TURN_COST
        const [a, b] = [way[e]!, way[f]!]
        if (a !== b) {
            if (forbidden.has(`${a}:${via}:${b}`)) return FORBIDDEN_TURN_COST
            const allowed = only.get(`${a}:${via}`)
            if (allowed && !allowed.has(b)) return FORBIDDEN_TURN_COST
        }
        const [ax, ay] = [x[via]! - x[from[e]!]!, y[via]! - y[from[e]!]!]
        const [bx, by] = [x[to[f]!]! - x[via]!, y[to[f]!]! - y[via]!]
        const cos = (ax * bx + ay * by) / ((Math.hypot(ax, ay) * Math.hypot(bx, by)) || 1)
        return cos < 0.5 ? CORNER_COST : 0
    }

    function candidatesFor(stop: LatLng): Candidate[] {
        for (const radius of [SNAP_RADIUS_M, ...FAR_SNAP_RADII_M]) {
            const found = candidatesWithin(stop, radius)
            if (found.length) return found
        }
        return []
    }

    function candidatesWithin(stop: LatLng, radius: number): Candidate[] {
        const reach = Math.ceil(radius / CELL_M)
        const px = stop.lng * kx
        const py = stop.lat * M_PER_DEG
        const seen = new Set<number>()
        const found: Candidate[] = []
        const [cx, cy] = [Math.floor(px / CELL_M), Math.floor(py / CELL_M)]
        for (let i = cx - reach; i <= cx + reach; i++) for (let j = cy - reach; j <= cy + reach; j++) {
            for (const edge of grid.get(`${i},${j}`) ?? []) {
                if (seen.has(edge)) continue
                seen.add(edge)
                const [ax, ay] = [x[from[edge]!]!, y[from[edge]!]!]
                const [dx, dy] = [x[to[edge]!]! - ax, y[to[edge]!]! - ay]
                const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1)))
                const distance = Math.hypot(ax + t * dx - px, ay + t * dy - py)
                if (distance > radius) continue
                const left = dx * (py - ay) - dy * (px - ax) > 0
                // On the centre line within the error of the coordinates, the side means nothing.
                const wrongSide = left ? WRONG_SIDE_COST * Math.min(1, distance / 6) : 0
                found.push({ edge, t, cost: distance * SNAP_COST + wrongSide })
            }
        }
        return found.sort((a, b) => a.cost - b.cost).slice(0, MAX_CANDIDATES)
    }

    const dist = new Float64Array(from.length)
    const previous = new Int32Array(from.length)
    const stamp = new Int32Array(from.length)
    let run = 0

    /**
     * One leg, from every candidate of a stop (with the cost of having got there) to every
     * candidate of the next one: for each target, its cost, where it came from and the edges between.
     */
    function leg(sources: Candidate[], base: number[], targets: Candidate[]) {
        run++
        const heap = new MinHeap()
        const best = targets.map(() => ({ cost: Infinity, source: -1, last: -1 }))
        const byEdge = new Map<number, number[]>()
        targets.forEach((target, i) => byEdge.set(target.edge, [...(byEdge.get(target.edge) ?? []), i]))

        // `dist[e]`: cost of having reached the end of edge e. previous < 0 marks source -previous - 1.
        const relax = (edge: number, value: number, prev: number) => {
            if (stamp[edge] === run && dist[edge]! <= value) return
            stamp[edge] = run
            dist[edge] = value
            previous[edge] = prev
            heap.push(value, edge)
        }
        sources.forEach((source, s) => {
            if (base[s] === Infinity) return
            for (const i of byEdge.get(source.edge) ?? []) {
                const target = targets[i]!
                const value = base[s]! + (target.t - source.t) * cost[source.edge]!
                if (target.t >= source.t && value < best[i]!.cost) best[i] = { cost: value, source: s, last: -1 }
            }
            relax(source.edge, base[s]! + (1 - source.t) * cost[source.edge]!, -s - 1)
        })
        while (heap.size) {
            const [value, edge] = heap.pop()
            if (value > dist[edge]!) continue
            if (best.every(b => b.cost <= value)) break
            for (const next of out[to[edge]!]!) {
                const start = value + turnCost(edge, next)
                for (const i of byEdge.get(next) ?? []) {
                    const arrival = start + targets[i]!.t * cost[next]!
                    if (arrival < best[i]!.cost) best[i] = { cost: arrival, source: -2, last: edge }
                }
                relax(next, start + cost[next]!, edge)
            }
        }
        return best.map((b) => {
            if (b.source !== -2) return { cost: b.cost, source: b.source, edges: [] as number[] }
            const edges = [b.last]
            while (previous[edges[edges.length - 1]!]! >= 0) edges.push(previous[edges[edges.length - 1]!]!)
            return { cost: b.cost, source: -previous[edges[edges.length - 1]!]! - 1, edges: edges.reverse() }
        })
    }

    const pointOn = (c: Candidate): [number, number] => {
        const [a, b] = [from[c.edge]!, to[c.edge]!]
        return [x[a]! + c.t * (x[b]! - x[a]!), y[a]! + c.t * (y[b]! - y[a]!)]
    }

    /** The line through the stops, in order. */
    return function route(stops: LatLng[]): RoutedLine {
        const candidates = stops.map(candidatesFor)
        type Step = { source: number, edges: number[] }
        const steps: (Step[] | null)[] = [null]
        let costs = candidates[0]?.map(c => c.cost) ?? []
        const ends: number[] = [] // the candidate each run of connected legs finishes on
        const cheapest = (values: number[]) => values.reduce((b, v, i) => (v < values[b]! ? i : b), 0)
        for (let i = 1; i < stops.length; i++) {
            const result = leg(candidates[i - 1]!, costs, candidates[i]!)
            if (!result.some(r => r.cost < Infinity)) {
                steps.push(null)
                ends[i - 1] = cheapest(costs)
                costs = candidates[i]!.map(c => c.cost)
                continue
            }
            steps.push(result)
            costs = result.map((r, k) => r.cost + candidates[i]![k]!.cost)
        }

        const chosen: number[] = []
        for (let i = stops.length - 1; i >= 0; i--) {
            const next = steps[i + 1]
            chosen[i] = next ? next[chosen[i + 1]!]!.source : (ends[i] ?? cheapest(costs))
        }

        const path: [number, number][] = []
        const at: number[] = []
        let straightLegs = 0
        stops.forEach((stop, i) => {
            const step = steps[i]
            if (step) for (const edge of step[chosen[i]!]!.edges) path.push([x[to[edge]!]!, y[to[edge]!]!])
            else if (i > 0) straightLegs++
            const candidate = candidates[i]![chosen[i]!]
            const place: [number, number] = [stop.lng * kx, stop.lat * M_PER_DEG]
            const street = candidate ? pointOn(candidate) : place
            // Its street is some way off: in to the stop, and out again unless the line starts or ends there.
            const far = Math.hypot(street[0] - place[0], street[1] - place[1]) > SNAP_RADIUS_M
            if (!far || i > 0) path.push(street)
            if (far) path.push(place)
            at.push(path.length - 1)
            if (far && i < stops.length - 1) path.push(street)
        })

        const kept = simplify(path, at)
        const position = new Map(kept.map((index, i) => [index, i]))
        return {
            points: kept.map(i => ({
                lat: Math.round(path[i]![1] / M_PER_DEG * 1e5) / 1e5,
                lng: Math.round(path[i]![0] / kx * 1e5) / 1e5,
            })),
            at: at.map(i => position.get(i)!),
            straightLegs,
        }
    }
}

/** Douglas–Peucker between fixed points; returns the indexes to keep. */
function simplify(path: [number, number][], fixed: number[]): number[] {
    const keep = new Set<number>([0, path.length - 1, ...fixed])
    const stack: [number, number][] = []
    const anchors = [...keep].sort((a, b) => a - b)
    for (let i = 1; i < anchors.length; i++) stack.push([anchors[i - 1]!, anchors[i]!])
    while (stack.length) {
        const [a, b] = stack.pop()!
        const [ax, ay] = path[a]!
        const [dx, dy] = [path[b]![0] - ax, path[b]![1] - ay]
        const length = dx * dx + dy * dy
        let worst = SIMPLIFY_M
        let index = -1
        for (let i = a + 1; i < b; i++) {
            const [px, py] = [path[i]![0] - ax, path[i]![1] - ay]
            const t = length ? Math.max(0, Math.min(1, (px * dx + py * dy) / length)) : 0
            const d = Math.hypot(px - t * dx, py - t * dy)
            if (d > worst) [worst, index] = [d, i]
        }
        if (index > 0) {
            keep.add(index)
            stack.push([a, index], [index, b])
        }
    }
    return [...keep].sort((a, b) => a - b)
}
