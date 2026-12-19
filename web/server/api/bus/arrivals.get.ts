import { ArrivalsUnavailableError, getStopArrivals, presentArrivals } from '../../utils/stopArrivals'

const MAX_STOPS = 12

/**
 * Arrivals of several stops in one request: `/api/bus/arrivals?stops=41,103`.
 *
 * The home screen shows the next buses of every favourite and nearby stop at once; one request
 * per poll instead of one per stop keeps a phone's radio quiet. Each stop answers on its own —
 * one stop failing does not fail the others — and says when its data was observed, so the page
 * can tell live data from a snapshot. `serverTime` lets the page correct its own clock.
 */
export default defineEventHandler(async (event) => {
    const raw = String(getQuery(event).stops ?? '')
    const stopIds = [...new Set(raw.split(',').map(s => s.trim()).filter(s => /^\d{1,6}$/.test(s)))].slice(0, MAX_STOPS)

    if (!stopIds.length) {
        throw createError({ statusCode: 400, message: 'stops=<id>[,<id>…] is required' })
    }

    setResponseHeader(event, 'cache-control', 'no-store')

    const results = await Promise.allSettled(stopIds.map(id => getStopArrivals(id)))
    const now = Date.now()

    const stops: Record<string, { observedAt: string, arrivals: any[] } | { error: string }> = {}
    results.forEach((result, i) => {
        const id = stopIds[i]!
        if (result.status === 'fulfilled') {
            stops[id] = {
                observedAt: new Date(result.value.observedAt).toISOString(),
                arrivals: presentArrivals(result.value, now),
            }
        } else {
            const unavailable = result.reason instanceof ArrivalsUnavailableError
            if (!unavailable) console.error(`[Arrivals] Stop ${id} failed:`, result.reason)
            stops[id] = { error: unavailable ? 'service_unavailable' : 'load_failed' }
        }
    })

    return { serverTime: new Date(now).toISOString(), stops }
})
