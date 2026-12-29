import type { BusVehicle } from './vehicle_aggregator'
import { archive } from './observationArchive.ts'
import { getTransportesData, TransportesPaused } from './transportes'

let positionsCache: { data: BusVehicle[], timestamp: number } | null = null
let inflight: Promise<BusVehicle[]> | null = null
/**
 * Positions are shared by every open map, the Echo Show map and the hub fallback; one call every
 * few seconds serves them all. Callers arriving while a call is out wait for it instead of
 * sending their own (they used to, which doubled the rate under load).
 */
const CACHE_TTL = 5000

export async function fetchPositions(): Promise<BusVehicle[]> {
    const now = Date.now()
    if (positionsCache && (now - positionsCache.timestamp < CACHE_TTL)) {
        return positionsCache.data
    }
    inflight ??= loadPositions().finally(() => { inflight = null })
    return await inflight
}

async function loadPositions(): Promise<BusVehicle[]> {
    const now = Date.now()
    try {
        // Through the API's brake: while it is paused this throws at once, without a request.
        const rows = await getTransportesData('/api/siri/positions')

        const vehicles: BusVehicle[] = rows.map((v: any) => ({
            id: String(v.vehicleId),
            lineId: String(v.lineCode),
            lineName: v.lineName || '',
            longitude: parseFloat(v.longitude),
            latitude: parseFloat(v.latitude),
            bearing: v.bearing ? parseFloat(v.bearing) : 0,
            speed: v.speed ? parseFloat(v.speed) : 0,
            destination: '', // Missing in this API, but rarely used on map vs line
            isEstimate: false,
            timestamp: now
        }))

        archive('positions', { t: now, a: vehicles.map((v: any) => [v.id, v.lineId, v.latitude, v.longitude, v.bearing, v.speed]) })
        positionsCache = { data: vehicles, timestamp: now }
        return vehicles

    } catch (e) {
        // While the API is paused the brake has already said why, once; no line per request.
        if (!(e instanceof TransportesPaused)) console.warn('[Positions] Failed to fetch positions:', (e as Error).message)
        throw e // Throw so the caller can fall back to the aggregator
    }
}
