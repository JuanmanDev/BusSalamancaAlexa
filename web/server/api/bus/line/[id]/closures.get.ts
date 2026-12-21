import { closuresWithStops } from '../../../../utils/trafficClosures'

/**
 * Street closures active today along one line, each with the line's stops close to it:
 * `/api/bus/line/5/closures` → `[{ street, from, until, stopIds }]`. The city's list refreshes
 * hourly, so a short shared cache is plenty.
 */
export default defineEventHandler(async (event) => {
    const lineId = getRouterParam(event, 'id')
    if (!lineId || !/^[\w-]{1,12}$/.test(lineId)) {
        throw createError({ statusCode: 400, message: 'Line ID is required' })
    }
    setResponseHeader(event, 'cache-control', 'public, max-age=300, stale-while-revalidate=600')
    return await closuresWithStops(lineId)
})
