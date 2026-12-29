import { fetchArrivals, fetchSoapArrivals } from './siri'
import { fetchPositions } from './positions'
import { learnFromStop } from './arrivalPredictor'
import { loadStops } from './catalogues'
import { lineShapes, type LineShapes } from './lineGeometry'
import { type BusTrack, ESTIMATE_MAX_MS, placeBus, placeListed, updateTrack } from './vehicleEstimate'

export interface BusVehicle {
    id: string
    lineId: string
    lineName: string
    latitude: number
    longitude: number
    bearing?: number
    destination: string
    delay?: number
    /** Placed by the time left to its next stops, not by its GPS. */
    isEstimate?: boolean
    timestamp?: number
}

// Stops that between them list the buses on the street. Measured on 28 Dec 2026: the first six
// saw 49 of 61 buses; with the ends of the lines that miss the centre, all of them.
// 41: Avda. Mirat, 43 · 103: Pº. Canalejas, 12 · 100: Avda. De Los Maristas, 1
// 36: Pº. San Vicente, 106 · 222: C/ Gran Vía, 38 · 131: line 7
export const HUB_STOPS = ['41', '103', '100', '36', '222', '131', '301', '39', '246', '230', '79']

/** What the stops have said of each bus. */
const tracks = new Map<string, BusTrack>()

/**
 * Learns where the buses are from the arrivals of one stop: the hubs below, and any other stop
 * someone is looking at, which costs no extra call.
 */
export function noteVehicles(stopId: string, arrivals: any[], readAt: number): void {
    for (const a of arrivals) {
        if (!a.vehicleRef || !a.lineId) continue
        const id = String(a.vehicleRef)
        tracks.set(id, updateTrack(tracks.get(id), {
            id,
            lineId: String(a.lineId),
            lineName: a.lineName,
            destination: a.destination,
            latitude: a.location?.latitude ?? NaN,
            longitude: a.location?.longitude ?? NaN,
            bearing: a.track?.bearing || 0,
            seenAt: readAt,
        }, {
            stopId,
            directionId: a.track?.directionId || null,
            distance: a.track?.distance ?? null,
            expectedMs: Date.parse(a.expectedArrivalTime),
            readAt,
        }))
    }
}

/**
 * The hub fallback costs one arrivals call per hub stop, so it must not run per request: every
 * open map asks for vehicles every few seconds, and with positions down that multiplied into
 * thousands of calls an hour. One run serves everyone for HUBS_TTL_MS.
 */
const HUBS_TTL_MS = 20_000
/** With the operator's list of positions working, the stops only check it: half as often will do. */
const HUBS_CHECK_TTL_MS = 40_000
let hubsReadAt = 0
let hubsInflight: Promise<void> | null = null

async function readHubs(read: typeof fetchArrivals): Promise<void> {
    const results = await Promise.allSettled(HUB_STOPS.map(id => read(id)))
    const now = Date.now()
    // Failed or not: the next run waits its turn, and the buses already known are estimated.
    hubsReadAt = now
    const failed = results.filter(r => r.status === 'rejected')
    if (failed.length) console.warn(`[vehicles] ${failed.length} of ${HUB_STOPS.length} stops did not answer:`, (failed[0]!.reason as Error)?.message)
    results.forEach((result, i) => {
        if (result.status !== 'fulfilled') return
        learnFromReading(HUB_STOPS[i]!, result.value, now)
    })
}

/** What one answer of a stop teaches: where its buses are and, at no extra cost to SIRI, when they get there. */
export function learnFromReading(stopId: string, arrivals: any[], readAt: number): void {
    learnFromStop(stopId, arrivals, readAt)
    noteVehicles(stopId, arrivals, readAt)
}

/** The streets and stops buses are placed on; without them, GPS positions still work. */
const STREETS_TTL_MS = 60_000
let streets: { shapes: LineShapes, stops: Map<string, { lat: number, lng: number }>, at: number } | null = null
async function loadStreets() {
    if (streets && Date.now() - streets.at < STREETS_TTL_MS) return streets
    try {
        const [shapes, stops] = await Promise.all([lineShapes(), loadStops()])
        streets = {
            shapes,
            stops: new Map((stops as any[]).filter(s => s.latitude && s.longitude).map(s => [String(s.id), { lat: s.latitude, lng: s.longitude }])),
            at: Date.now(),
        }
    } catch (e) {
        console.warn('[vehicles] no streets to place buses on:', (e as Error).message)
    }
    return streets
}

function refreshHubs(ttl: number, read: typeof fetchArrivals): Promise<void> {
    if (Date.now() - hubsReadAt < ttl) return Promise.resolve()
    return hubsInflight ??= readHubs(read).finally(() => { hubsInflight = null })
}

/**
 * Every bus on the street, for the web's map and the Echo Show's: the operator's list of positions
 * when it answers, and what the stops say. Buses without a position that can be true are placed by
 * the time left to their stops.
 */
export async function currentVehicles(): Promise<BusVehicle[]> {
    let listed: BusVehicle[] = []
    try {
        listed = await fetchPositions()
    } catch {
        // fetchPositions (or the API's brake) has logged it; the stops answer instead.
    }
    // The list is enough to draw the map, so nobody waits for the stops then. They are asked at the
    // other service (SOAP), not to add calls to the one that is giving the list.
    if (listed.length) void refreshHubs(HUBS_CHECK_TTL_MS, fetchSoapArrivals)
    else await refreshHubs(HUBS_TTL_MS, fetchArrivals)

    const known = await loadStreets()
    const stops = known?.stops ?? new Map()
    // Placed on every request, not once per reading: estimated buses keep moving in between.
    const now = Date.now()
    const vehicles: BusVehicle[] = []
    for (const bus of listed) {
        const track = tracks.get(bus.id)
        const placed = placeListed(bus, track, known?.shapes[bus.lineId], stops, now)
        if (placed) vehicles.push({ ...bus, destination: bus.destination || track?.destination || '', ...placed, timestamp: placed.isEstimate ? now : bus.timestamp })
    }
    const done = new Set(vehicles.map(v => v.id))
    for (const [id, track] of tracks) {
        if (now - track.seenAt > ESTIMATE_MAX_MS) {
            tracks.delete(id)
            continue
        }
        const placed = done.has(id) ? null : placeBus(track, known?.shapes[track.lineId], stops, now)
        if (!placed) continue
        const { lineId, lineName, destination } = track
        vehicles.push({ id, lineId, lineName, destination, delay: 0, ...placed, timestamp: placed.isEstimate ? now : track.seenAt })
    }
    return vehicles
}
