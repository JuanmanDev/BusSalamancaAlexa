import { frameVehicles, parseLines } from '../../utils/alexaMap'
import { parseFrame } from '../../utils/mapFrame'

/**
 * Live buses placed on an Echo Show map frame (dp from the picture's top-left corner), optionally
 * only some lines. The skill asks for this every few seconds while the map is on screen.
 */
export default defineEventHandler(async (event) => {
    setResponseHeader(event, 'cache-control', 'no-store')
    const query = getQuery(event)
    const parsed = parseFrame(query)
    if ('error' in parsed) throw createError({ statusCode: 400, statusMessage: parsed.error })
    return { vehicles: await frameVehicles(parsed.frame, parseLines(query.lines)) }
})
