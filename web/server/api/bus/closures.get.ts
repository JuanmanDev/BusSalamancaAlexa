import { closuresLoaded, networkClosures } from '../../utils/trafficClosures'

/**
 * Every street closed to traffic today, with where it is and the lines and stops it affects:
 * `[{ id, street, from, until, lines, stopIds, parts }]`, `parts` being lines of [lng, lat].
 */
export default defineEventHandler(async (event) => {
    const closures = await networkClosures()
    // Without the city's list, an empty answer would say that no street is closed.
    if (!closuresLoaded()) {
        setResponseHeader(event, 'cache-control', 'no-store')
        throw createError({ statusCode: 503, statusMessage: 'Closures not available' })
    }
    setResponseHeader(event, 'cache-control', 'public, max-age=300, stale-while-revalidate=600')
    return closures
})
