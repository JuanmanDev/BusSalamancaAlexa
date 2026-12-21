import { fetchPositions } from '../../utils/positions'
import { fetchVehiclesFromHubs } from '../../utils/vehicle_aggregator'

export default defineEventHandler(async (event) => {
    // Positions are only true for a few seconds; never let a cache replay them as current.
    setResponseHeader(event, 'cache-control', 'no-store')
    try {
        const positions = await fetchPositions()
        if (positions.length > 0) return positions
    } catch {
        // fetchPositions (or the API's brake) has logged it; fall back quietly.
    }
    return await fetchVehiclesFromHubs()
})
