import { buildScene, frameVehicles, parseTheme, pictureUrl, UnknownTarget } from '../../utils/alexaMap'
import { MAX_SIDE } from '../../utils/mapFrame'

/**
 * Everything the Echo Show needs to open a map screen, in one call:
 *
 *   /api/alexa/map?stop=199&w=620&h=600   a stop and the lines calling there
 *   /api/alexa/map?line=4&w=1024&h=600    one line
 *   /api/alexa/map?w=1024&h=600           the whole city
 *
 * `w`/`h` are the map's size on screen in dp. The answer has the frame (to ask for new bus
 * positions later), the picture's address and the buses already placed on it.
 */
export default defineEventHandler(async (event) => {
    setResponseHeader(event, 'cache-control', 'no-store')
    const query = getQuery(event)
    const width = Number(query.w), height = Number(query.h)
    if (![width, height].every(n => Number.isInteger(n) && n >= 64 && n <= MAX_SIDE)) {
        throw createError({ statusCode: 400, statusMessage: `w and h must be integers from 64 to ${MAX_SIDE}` })
    }
    const stop = typeof query.stop === 'string' && /^\d{1,5}$/.test(query.stop) ? String(Number(query.stop)) : undefined
    const line = typeof query.line === 'string' && /^[A-Za-z0-9]{1,6}$/.test(query.line) ? query.line : undefined

    let scene
    try {
        scene = await buildScene({ stop, line, width, height })
    } catch (error) {
        if (error instanceof UnknownTarget) throw createError({ statusCode: 404, statusMessage: error.message })
        throw error
    }

    let vehicles: Awaited<ReturnType<typeof frameVehicles>> = []
    try {
        vehicles = await frameVehicles(scene.frame, scene.lines)
    } catch (error) {
        // The picture is still worth showing; the buses come with the next refresh.
        console.warn('[alexa-map] no vehicles for the first frame:', (error as Error).message)
    }

    return {
        ...scene,
        image: pictureUrl(scene, parseTheme(query.theme)),
        vehicles,
        attribution: '© OpenStreetMap contributors',
    }
})
