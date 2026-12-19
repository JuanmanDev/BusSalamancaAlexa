import { ArrivalsUnavailableError, getStopArrivals, presentArrivals } from '../../../../utils/stopArrivals'

/**
 * Arrivals of one stop, as an array (the shape the notification worker, the skill and the MCP
 * server read). The age of the data travels in `X-Observed-At` and in each arrival's
 * `observedAt`; `no-store` keeps browsers and proxies from replaying an old answer as new.
 */
export default defineEventHandler(async (event) => {
    const stopId = getRouterParam(event, 'id')

    if (!stopId) {
        throw createError({ statusCode: 400, message: 'Stop ID is required' })
    }

    setResponseHeader(event, 'cache-control', 'no-store')

    try {
        const snapshot = await getStopArrivals(stopId)
        setResponseHeader(event, 'x-observed-at', new Date(snapshot.observedAt).toISOString())
        return presentArrivals(snapshot)
    } catch (error) {
        if (error instanceof ArrivalsUnavailableError) {
            throw createError({
                statusCode: 503,
                statusMessage: 'Bus service unavailable',
                data: { reason: 'service_unavailable' },
            })
        }
        throw error
    }
})
