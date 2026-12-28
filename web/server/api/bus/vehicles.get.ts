import { currentVehicles } from '../../utils/vehicle_aggregator'

export default defineEventHandler(async (event) => {
    // Positions are only true for a few seconds; never let a cache replay them as current.
    setResponseHeader(event, 'cache-control', 'no-store')
    return await currentVehicles()
})
