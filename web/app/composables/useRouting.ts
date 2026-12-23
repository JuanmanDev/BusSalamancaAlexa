/**
 * Composable for client-side routing logic
 *
 * Uses TransitGraph singleton for persistent graph topology.
 * Implements Dijkstra + K-Shortest Paths (Iterative Penalty Method).
 * Integrates historical segment stats from server for accurate ETAs.
 *
 * Architecture:
 * - TransitGraph (singleton): Builds once, caches nodes/edges, applies historical weights
 * - useRouting (composable): Provides findRoutes() using the shared graph
 * - BinaryHeapPQ: O(n·log(n)) priority queue (replaces O(n²) array sort)
 */

import type { BusLine, BusVehicle, RouteOption, RouteSegment } from '~/types/bus'
import type { GraphEdge, ArrivalMap, RoutingConfig, SegmentStats, RouteConfidence } from '~/types/routing'
import { DEFAULT_ROUTING_CONFIG } from '~/types/routing'
import { getTransitGraph, BinaryHeapPQ } from '~/utils/TransitGraph'
import { haversineDistance } from '~/utils/geo'
import { linesBetween } from '~/utils/routeLines'

export function useRouting() {
    const { fetchStops, fetchLines, fetchArrivalTimes, fetchVehicles } = useBusService()
    const graph = getTransitGraph()
    const config = DEFAULT_ROUTING_CONFIG

    // --- Graph Lifecycle ---

    /**
     * Ensure graph is built. Idempotent — only builds on first call.
     */
    async function ensureGraph(): Promise<void> {
        if (graph.isBuilt) return

        const [stops, lines] = await Promise.all([
            fetchStops(),
            fetchLines(),
        ])

        graph.build(stops, lines, config)

        // Measured travel times improve the weights, but the first search does not wait for them.
        void $fetch<{ stats: SegmentStats[] }>('/api/bus/arrival-stats')
            .then((response) => { if (response?.stats?.length) graph.applyHistoricalStats(response.stats) })
            .catch(() => console.warn('[Routing] Could not load historical stats, using default weights'))
    }

    /**
     * Find K shortest paths using Dijkstra + penalty method
     */
    async function findRoutes(
        origin: { lat: number; lng: number; name?: string },
        destination: { lat: number; lng: number; name?: string },
        departureTime: Date = new Date()
    ): Promise<RouteOption[]> {

        const [lines, vehicles] = await Promise.all([
            fetchLines(),
            fetchVehicles().catch(() => [] as BusVehicle[]),
            ensureGraph(),
        ])

        const startId = 'ORIGIN'
        const endId = 'DESTINATION'

        // --- Virtual edges for origin/destination ---
        const localEdges = new Map<string, GraphEdge[]>()

        // Connect Origin → nearby stops
        const startNeighbors: GraphEdge[] = []
        const allNodes = graph.getAllNodes()

        for (const [, stop] of allNodes) {
            const d = haversineDistance(origin.lat, origin.lng, stop.lat, stop.lng)
            if (d < config.maxWalkDistance) {
                startNeighbors.push({
                    from: startId,
                    to: stop.id,
                    weight: d / config.walkingSpeedMps,
                    type: 'walk',
                    distance: d,
                })
            }
        }

        // Direct walk origin → destination
        const directDist = haversineDistance(origin.lat, origin.lng, destination.lat, destination.lng)
        if (directDist < config.maxDirectWalkDistance) {
            startNeighbors.push({
                from: startId,
                to: endId,
                weight: directDist / config.walkingSpeedMps,
                type: 'walk',
                distance: directDist,
            })
        }

        localEdges.set(startId, startNeighbors)

        // Connect stops → Destination
        for (const [, stop] of allNodes) {
            const d = haversineDistance(stop.lat, stop.lng, destination.lat, destination.lng)
            if (d < config.maxWalkDistance) {
                const edge: GraphEdge = {
                    from: stop.id, to: endId,
                    weight: d / config.walkingSpeedMps,
                    type: 'walk', distance: d,
                }
                if (!localEdges.has(stop.id)) localEdges.set(stop.id, [])
                localEdges.get(stop.id)!.push(edge)
            }
        }

        // --- Fetch real-time arrivals for nearby stops ---
        const stopsToQuery = startNeighbors
            .filter(e => e.to !== endId)
            .sort((a, b) => a.distance - b.distance)
            .slice(0, 12)
            .map(e => e.to)
        const arrivalCache: ArrivalMap = await fetchArrivalTimes(stopsToQuery).catch(() => new Map())

        // Lines with a bus on the street or announced at a stop. With the live feed down the set
        // is empty and every line counts; positions worked out from a few stops miss lines, so they
        // do not count.
        const running = new Set(vehicles.some(v => !v.isEstimate) ? vehicles.map(v => v.lineId) : [])
        if (running.size) for (const byLine of arrivalCache.values()) for (const line of byLine.keys()) running.add(line)

        // --- Neighbor lookup combining graph + local edges ---
        const getNeighbors = (id: string): GraphEdge[] => {
            const graphEdges = graph.getNeighbors(id)
            const local = localEdges.get(id) || []
            return [...graphEdges, ...local]
        }

        // --- K-Shortest Paths ---
        const K = config.kPaths
        const foundPaths: DijkstraResult[] = []
        const penalizedEdges = new Map<string, number>()

        const legsOf = (p: DijkstraResult) => rides(p.path).map(r => `${r.type}:${r.from}>${r.to}`).join(',')
        const seen = new Set<string>()
        // Two ways that board and get off at the same stops are one option with several lines.
        for (let attempt = 0; attempt < K * 3 && foundPaths.length < K; attempt++) {
            const pathData = dijkstra(
                startId, endId,
                getNeighbors, penalizedEdges,
                departureTime.getTime(), arrivalCache, config, running
            )
            if (!pathData) break

            const repeated = seen.has(legsOf(pathData))
            if (!repeated) {
                seen.add(legsOf(pathData))
                foundPaths.push(pathData)
            }
            for (const edge of pathData.path) {
                if (edge.type !== 'bus' && !repeated) continue
                const key = `${edge.from}|${edge.to}`
                penalizedEdges.set(key, (penalizedEdges.get(key) || 0) + (repeated ? 5000 : edge.weight * 2))
            }
        }

        // --- Run one explicitly minimizing walking (preferBus) ---
        const preferBusPath = dijkstra(
            startId, endId,
            getNeighbors, new Map(),
            departureTime.getTime(), arrivalCache, config, running, true
        )
        if (preferBusPath && !seen.has(legsOf(preferBusPath))) foundPaths.push(preferBusPath)

        // Determine confidence level
        const hasRealTimeData = arrivalCache.size > 0
        const hasHistoricalData = graph.getTotalObservations() > 0

        return foundPaths
            .map((p, i) => convertToRouteOption(p, departureTime, origin, destination, i, hasRealTimeData, hasHistoricalData, { lines, running, arrivals: arrivalCache }))
            .sort((a, b) => a.totalDuration - b.totalDuration)
    }

    return {
        ensureGraph,
        findRoutes,
    }
}

/** The path's legs: consecutive stops on the same line are one ride. */
function rides(path: GraphEdge[]) {
    const legs: { type: string, line?: string, from: string, to: string }[] = []
    for (const edge of path) {
        const last = legs[legs.length - 1]
        if (last && edge.type === 'bus' && last.type === 'bus' && last.line === edge.lineId) last.to = edge.to
        else legs.push({ type: edge.type, line: edge.lineId, from: edge.from, to: edge.to })
    }
    return legs
}

// --- Dijkstra ---

/** A line with no bus on the street now (a night bus by day): only if there is nothing else. */
const NOT_RUNNING_WAIT_S = 60 * 60

interface DijkstraResult {
    path: GraphEdge[]
    /** Seconds waited before each edge of `path`. */
    waits: number[]
    cost: number
    arrivalTime: number
}

function dijkstra(
    startId: string,
    endId: string,
    getNeighbors: (id: string) => GraphEdge[],
    penalties: Map<string, number>,
    startTimeMs: number,
    arrivals: ArrivalMap,
    config: RoutingConfig,
    running: Set<string>,
    preferBus: boolean = false
): DijkstraResult | null {

    const dist = new Map<string, number>()
    const prev = new Map<string, { edge: GraphEdge; from: string; wait: number }>()

    const pq = new BinaryHeapPQ<{ id: string; cost: number; time: number }>(
        (a, b) => a.cost - b.cost
    )

    dist.set(startId, 0)
    pq.enqueue({ id: startId, cost: 0, time: startTimeMs })

    while (!pq.isEmpty()) {
        const { id, cost, time: currentTime } = pq.dequeue()!

        if (cost > (dist.get(id) ?? Infinity)) continue

        if (id === endId) {
            // Reconstruct path
            const path: GraphEdge[] = []
            const waits: number[] = []
            let curr = endId

            while (curr !== startId) {
                const rec = prev.get(curr)
                if (!rec) return null
                path.push(rec.edge)
                waits.push(rec.wait)
                curr = rec.from
            }
            return { path: path.reverse(), waits: waits.reverse(), cost, arrivalTime: currentTime }
        }

        for (const edge of getNeighbors(id)) {
            let edgeDuration = edge.weight // seconds
            let waitTime = 0
            let boardingPenalty = 0

            // Check if continuing on the same bus line
            const lastRecord = prev.get(id)
            const prevLineId = lastRecord?.edge?.lineId
            const isContinuingLine = lastRecord && lastRecord.edge.type === 'bus' && prevLineId === edge.lineId

            if (edge.type === 'bus') {
                if (isContinuingLine) {
                    // Already on the bus — no wait
                    waitTime = 0
                    boardingPenalty = 0
                } else {
                    // Transfer or new line — check schedule
                    boardingPenalty = config.boardingPenaltySeconds

                    const stopArrivals = arrivals.get(edge.from)
                    const nextArrivalTs = stopArrivals?.get(edge.lineId || '')

                    if (running.size && !running.has(edge.lineId || '')) {
                        waitTime = NOT_RUNNING_WAIT_S
                    } else if (nextArrivalTs !== undefined) {
                        if (nextArrivalTs > currentTime) {
                            waitTime = (nextArrivalTs - currentTime) / 1000
                        } else {
                            // Known arrival has passed — assume average frequency
                            waitTime = 15 * 60
                        }
                    } else {
                        // No real-time data — use defaults
                        const isTransfer = lastRecord && lastRecord.edge.type === 'bus'

                        // The stop's list is known and this line is not on it: its bus is far.
                        if (stopArrivals?.size) waitTime = 20 * 60
                        else if (!isTransfer) waitTime = config.initialWaitSeconds
                        else waitTime = config.transferPenaltySeconds
                    }
                }
            }

            // Artificial cost adjustments
            let artificialEdgeDuration = edgeDuration
            let waitCost = waitTime
            if (edge.type === 'walk') {
                if (preferBus) {
                    artificialEdgeDuration *= 5 // 5x walk cost
                }
                const isFirstLeg = !lastRecord || lastRecord.edge.from === startId
                const isLastLeg = edge.to === endId
                if (lastRecord && lastRecord.edge.type === 'walk' && !isFirstLeg && !isLastLeg) {
                    artificialEdgeDuration += 600 // 10 min penalty for multiple walks in the middle
                }
            } else if (edge.type === 'bus' && preferBus) {
                // Ignore large wait times to prefer bus anyway
                waitCost = waitTime * 0.2
            }

            const penalty = penalties.get(`${edge.from}|${edge.to}`) || 0

            // COST: includes artificial penalties
            const totalEdgeCost = artificialEdgeDuration + waitCost + penalty + boardingPenalty

            // TIME: real elapsed time
            const totalEdgeTime = edgeDuration + waitTime

            const newCost = cost + totalEdgeCost
            const newTime = currentTime + (totalEdgeTime * 1000)

            if (newCost < (dist.get(edge.to) ?? Infinity)) {
                dist.set(edge.to, newCost)
                prev.set(edge.to, { edge, from: id, wait: waitTime })
                pq.enqueue({ id: edge.to, cost: newCost, time: newTime })
            }
        }
    }

    return null
}

// --- Route Conversion ---

function convertToRouteOption(
    pathData: DijkstraResult,
    startTime: Date,
    origin: { lat: number; lng: number; name?: string },
    dest: { lat: number; lng: number; name?: string },
    index: number,
    hasRealTimeData: boolean,
    hasHistoricalData: boolean,
    live: { lines: BusLine[], running: Set<string>, arrivals: ArrivalMap },
): RouteOption {
    const graph = getTransitGraph()
    const { path, waits, arrivalTime } = pathData
    const segments: RouteSegment[] = []
    let currentSeg: RouteSegment | null = null

    path.forEach((edge, i) => {
        const getNode = (id: string, fallback: { lat: number; lng: number; name?: string }) => {
            if (id === 'ORIGIN' || id === 'DESTINATION') return fallback
            const n = graph.getNode(id)
            return n ? { lat: n.lat, lng: n.lng, name: n.name } : fallback
        }

        const fromNode = getNode(edge.from, origin)
        const toNode = getNode(edge.to, dest)

        if (currentSeg && currentSeg.type === 'bus' && edge.type === 'bus' && currentSeg.lineId === edge.lineId) {
            // Merge consecutive bus edges on same line
            currentSeg.to = { id: edge.to, name: toNode.name || 'Stop', location: { lat: toNode.lat, lng: toNode.lng } }
            currentSeg.duration += edge.weight / 60
            currentSeg.distance += edge.distance
            currentSeg.geometry?.push({ lat: toNode.lat, lng: toNode.lng })
        } else {
            if (currentSeg) segments.push(currentSeg)

    // Leaving from the stop itself: no walk to speak of.
    for (let i = segments.length - 1; i >= 0; i--) {
        if (segments[i]!.type === 'walk' && segments[i]!.distance < 15 && segments.length > 1) segments.splice(i, 1)
    }

            // Use i18n-ready instruction keys instead of hardcoded Spanish
            const instructions = edge.type === 'walk'
                ? 'route.instruction_walk'
                : `route.instruction_bus`

            currentSeg = {
                type: edge.type as any,
                from: { id: edge.from, name: fromNode.name || 'Origin', location: { lat: fromNode.lat, lng: fromNode.lng } },
                to: { id: edge.to, name: toNode.name || 'Destination', location: { lat: toNode.lat, lng: toNode.lng } },
                duration: edge.weight / 60,
                distance: edge.distance,
                lineId: edge.lineId,
                wait: waits[i]! / 60,
                instructions,
                geometry: [
                    { lat: fromNode.lat, lng: fromNode.lng },
                    { lat: toNode.lat, lng: toNode.lng },
                ],
            }
        }
    })
    if (currentSeg) segments.push(currentSeg)

    // Leaving from the stop itself: no walk to speak of.
    for (let i = segments.length - 1; i >= 0; i--) {
        if (segments[i]!.type === 'walk' && segments[i]!.distance < 15 && segments.length > 1) segments.splice(i, 1)
    }

    // The search changes bus freely between lines sharing a street; when one line does both rides,
    // staying on it is the same trip without the change.
    let saved = 0
    for (let i = 1; i < segments.length; i++) {
        const [a, b] = [segments[i - 1]!, segments[i]!]
        if (a.type !== 'bus' || b.type !== 'bus') continue
        const through = linesBetween(live.lines, a.from.id, b.to.id, live.running)[0]
        const hops = (s: RouteSegment) => linesBetween(live.lines.filter(l => l.id === s.lineId), s.from.id, s.to.id)[0]?.stops ?? 0
        if (!through || through.stops > hops(a) + hops(b) + 1) continue
        const next = live.arrivals.get(a.from.id)
        const boarded = startTime.getTime() + (segments.slice(0, i - 1).reduce((sum, s) => sum + (s.wait ?? 0) + s.duration, 0)) * 60_000
        const due = next?.get(through.id)
        // Its bus may come later than the one planned first.
        const wait = through.id === a.lineId || !due || due < boarded ? Math.max(a.wait ?? 0, 0) : (due - boarded) / 60_000
        if (wait > (a.wait ?? 0) + (b.wait ?? 0)) continue
        saved += (a.wait ?? 0) + (b.wait ?? 0) - wait
        segments.splice(i - 1, 2, {
            ...a, to: b.to, lineId: through.id, wait,
            duration: a.duration + b.duration, distance: a.distance + b.distance,
            geometry: [...(a.geometry ?? []), ...(b.geometry ?? [])],
        })
        i--
    }

    for (const segment of segments) {
        if (segment.type !== 'bus') continue
        const next = live.arrivals.get(segment.from.id)
        const lines = linesBetween(live.lines, segment.from.id, segment.to.id, live.running)
            .map(line => ({ ...line, nextAt: next?.get(line.id) }))
        // The planned line first, even when it is not known to be running.
        const planned = lines.find(l => l.id === segment.lineId)
            ?? linesBetween(live.lines.filter(l => l.id === segment.lineId), segment.from.id, segment.to.id)[0]
        segment.lines = [...(planned ? [planned] : []), ...lines.filter(l => l !== planned)]
    }

    const totalDurationMinutes = (arrivalTime - startTime.getTime()) / 1000 / 60 - saved

    // Determine confidence based on data quality
    let confidence: RouteConfidence = 'low'
    if (hasRealTimeData && hasHistoricalData) confidence = 'high'
    else if (hasRealTimeData || hasHistoricalData) confidence = 'medium'

    const tags: string[] = []
    if (totalDurationMinutes < 20) tags.push('fast')

    return {
        id: `route-${index}-${Date.now()}`,
        segments,
        totalDuration: Math.max(1, Math.ceil(totalDurationMinutes)),
        walkingDistance: Math.round(segments.filter(s => s.type === 'walk').reduce((a, b) => a + b.distance, 0)),
        transfers: Math.max(0, segments.filter(s => s.type === 'bus').length - 1),
        departureTime: startTime,
        arrivalTime: new Date(arrivalTime - saved * 60_000),
        tags,
        confidence,
        historicalBasis: getTransitGraph().getTotalObservations(),
    }
}
