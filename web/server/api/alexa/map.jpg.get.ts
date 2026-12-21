import { mapRoutes, mapStops, parseLines, parseTheme, verifyPicture } from '../../utils/alexaMap'
import { parseFrame } from '../../utils/mapFrame'
import { renderPicture } from '../../utils/mapRender'

/**
 * The Echo Show map picture for a frame: tiles, routes and stops, no buses (those are drawn by
 * the device and move). Addressed by the frame, so the same URL is always the same picture and
 * the device and Traefik can cache it.
 */
export default defineEventHandler(async (event) => {
    const query = getQuery(event)
    // Only frames handed out by /api/alexa/map: see verifyPicture.
    if (!verifyPicture(query)) throw createError({ statusCode: 403, statusMessage: 'Unsigned map frame' })
    const parsed = parseFrame(query)
    if ('error' in parsed) throw createError({ statusCode: 400, statusMessage: parsed.error })

    const lines = parseLines(query.lines)
    const stop = typeof query.stop === 'string' && /^\d{1,5}$/.test(query.stop) ? query.stop : undefined

    let complete = true
    const [stops, routes] = await Promise.all([
        mapStops(),
        mapRoutes().catch((error) => {
            console.warn('[alexa-map] no route geometry, drawing stops only:', error.message)
            complete = false
            return []
        }),
    ])
    // A stop view draws only its own lines; a line view only that line; the city every line.
    const drawn = lines.length ? routes.filter(r => lines.includes(r.lineId)) : routes

    const jpeg = await renderPicture({
        frame: parsed.frame,
        theme: parseTheme(query.theme),
        routes: drawn,
        stops,
        highlightStop: stop,
        focusLines: lines,
        cacheable: complete,
    })

    setResponseHeader(event, 'content-type', 'image/jpeg')
    // A picture without its routes is only a stopgap: let the next request try again.
    setResponseHeader(event, 'cache-control', complete ? 'public, max-age=86400' : 'no-store')
    return jpeg
})
