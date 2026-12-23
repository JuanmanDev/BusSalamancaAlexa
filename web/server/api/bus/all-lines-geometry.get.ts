import { lineShapes } from '../../utils/lineGeometry'

/** The streets each line runs along; `?lineId=` for one line. */
export default defineEventHandler(async (event) => {
    const lineId = getQuery(event).lineId as string | undefined
    let shapes
    try {
        shapes = await lineShapes()
    } catch (e) {
        console.error('[shapes] could not draw the lines:', e)
        throw createError({ statusCode: 503, statusMessage: 'Line shapes unavailable' })
    }
    setHeader(event, 'cache-control', 'public, max-age=3600, stale-while-revalidate=86400')
    return lineId ? { [lineId]: shapes[lineId] ?? [] } : shapes
})
