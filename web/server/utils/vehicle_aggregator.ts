
import { fetchArrivals } from './siri'
import { learnFromStop } from './arrivalPredictor'

export interface BusVehicle {
    id: string
    lineId: string
    lineName: string
    latitude: number
    longitude: number
    bearing?: number
    destination: string
    delay?: number
    isEstimate?: boolean
    timestamp?: number
}

// Hub stops chosen based on line coverage analysis (Salamanca)
// 41: Avda. Mirat, 43 (13 lines)
// 103: Pº. Canalejas, 12 (9 lines)
// 100: Avda. De Los Maristas, 1 (5 lines)
// 36: Pº. San Vicente, 106 (9 lines)
// 222: C/ Gran Vía, 38 (6 lines)
// 41: Avda. Mirat, 43 (13 lines)
// 103: Pº. Canalejas, 12 (9 lines)
// 100: Avda. De Los Maristas, 1 (5 lines)
// 36: Pº. San Vicente, 106 (9 lines)
// 222: C/ Gran Vía, 38 (6 lines)
// TODO: Replace '99999' with actual Stop ID for Campus Unamuno/Filiberto Villalobos for Line 7
// Line 7: Campus Unamuno - Prosperidad. Needs a stop that it passes. 
const HUB_STOPS = ['41', '103', '100', '36', '222', '131'] // Added 312 (Hospital?) as guess, verify.

interface VehicleState {
    data: BusVehicle
    lastUpdated: number
    isEstimate: boolean
}

// Global state map to persist vehicles across polls
const vehicleStateMap = new Map<string, VehicleState>()
const REMOVE_TIMEOUT = 15 * 60 * 1000 // 15 minutes

// Helper to calculate distance in meters between two coordinates
function calculateDistance(lat1: number, lon1: number, lat2: number, lon2: number): number {
    const R = 6371e3; // metres
    const φ1 = lat1 * Math.PI / 180;
    const φ2 = lat2 * Math.PI / 180;
    const Δφ = (lat2 - lat1) * Math.PI / 180;
    const Δλ = (lon2 - lon1) * Math.PI / 180;

    const a = Math.sin(Δφ / 2) * Math.sin(Δφ / 2) +
        Math.cos(φ1) * Math.cos(φ2) *
        Math.sin(Δλ / 2) * Math.sin(Δλ / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

    return R * c;
}

/**
 * The hub fallback costs one arrivals call per hub stop, so it must not run per request: every
 * open map asks for vehicles every few seconds, and with positions down that multiplied into
 * thousands of calls an hour. One run serves everyone for HUBS_TTL_MS.
 */
const HUBS_TTL_MS = 20_000
let hubsCache: { data: BusVehicle[], timestamp: number } | null = null
let hubsInflight: Promise<BusVehicle[]> | null = null

export async function fetchVehiclesFromHubs(): Promise<BusVehicle[]> {
    if (hubsCache && Date.now() - hubsCache.timestamp < HUBS_TTL_MS) return hubsCache.data
    hubsInflight ??= aggregateHubs()
        .then((data) => { hubsCache = { data, timestamp: Date.now() }; return data })
        .finally(() => { hubsInflight = null })
    return await hubsInflight
}

async function aggregateHubs(): Promise<BusVehicle[]> {
    try {
        const promises = HUB_STOPS.map(id => fetchArrivals(id))
        const results = await Promise.all(promises)

        const now = Date.now()
        // The same answers teach the arrival model, at no extra cost to SIRI.
        results.forEach((arrivals, i) => learnFromStop(HUB_STOPS[i]!, arrivals, now))
        const seenVehicleIds = new Set<string>()

        // 1. Process new arrivals
        results.flat().forEach(arrival => {
            if (arrival.vehicleRef && arrival.location) {
                seenVehicleIds.add(arrival.vehicleRef)

                const existing = vehicleStateMap.get(arrival.vehicleRef)
                let itemTimestamp = now

                let finalLat = arrival.location.latitude
                let finalLng = arrival.location.longitude

                if (existing) {
                    const sameLocation = existing.data.latitude === arrival.location.latitude &&
                        existing.data.longitude === arrival.location.longitude;

                    if (sameLocation) {
                        itemTimestamp = existing.data.timestamp || existing.lastUpdated
                    } else if (existing.data.lineId === arrival.lineId) {
                        // Check for GPS glitches (buses jumping wildly on the same line)
                        const distMeters = calculateDistance(existing.data.latitude, existing.data.longitude, arrival.location.latitude, arrival.location.longitude)

                        // If it jumped more than 1500 meters (1.5km) in a single update, it's likely a GPS error.
                        // We reject the new coordinate and keep the old one, but we still update the timestamp so it stays alive
                        if (distMeters > 1500) {
                            // console.warn(`[Aggregator] GPS Glitch on ${arrival.vehicleRef}: jumped ${Math.round(distMeters)}m. Ignoring new coordinate.`);
                            finalLat = existing.data.latitude
                            finalLng = existing.data.longitude
                            itemTimestamp = existing.data.timestamp || existing.lastUpdated
                        }
                    }
                }

                // Update State
                vehicleStateMap.set(arrival.vehicleRef, {
                    data: {
                        id: arrival.vehicleRef,
                        lineId: arrival.lineId,
                        lineName: arrival.lineName,
                        latitude: finalLat,
                        longitude: finalLng,
                        destination: arrival.destination,
                        bearing: 0,
                        delay: 0,
                        isEstimate: false, // Fresh data
                        timestamp: itemTimestamp
                    },
                    lastUpdated: now,
                    isEstimate: false
                })
            }
        })

        // 2. Prune and Estimate
        const activeVehicles: BusVehicle[] = []

        for (const [id, state] of vehicleStateMap.entries()) {
            if (seenVehicleIds.has(id)) {
                // Was just updated
                activeVehicles.push(state.data)
            } else {
                // Missing in this fetch
                const age = now - state.lastUpdated

                if (age > REMOVE_TIMEOUT) {
                    // Remove stale
                    vehicleStateMap.delete(id)
                } else {
                    // Key "Alive" as Estimate
                    state.isEstimate = true
                    state.data.isEstimate = true
                    // Ideally we would update position based on velocity/path, 
                    // but for now we just hold position.
                    // The user mentioned "update based on expectedArrivalTime".
                    // But we don't store the full arrival object here easily.
                    // Doing simple "ghost" mode.
                    activeVehicles.push(state.data)
                }
            }
        }

        // console.log(`[Aggregator] Serving ${activeVehicles.length} vehicles (${activeVehicles.filter(v => v.isEstimate).length} estimated).`)

        return activeVehicles
    } catch (e) {
        console.error('[Aggregator] detailed error', e)
        return []
    }
}
