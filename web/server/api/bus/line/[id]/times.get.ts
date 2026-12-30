import { lineShapes } from '../../../../utils/lineGeometry'
import type { SegmentTime } from '../../../../utils/segmentTimes'
import { segmentTimes } from '../../../../utils/segmentTimesStore'

/**
 * How long a line usually takes from each stop to the next, by direction:
 * `/api/bus/line/5/times` → `{ "11": { stops: ["41", …], times: [{ seconds, measured }, …] } }`.
 * `times[i]` goes from `stops[i]` to `stops[i + 1]`. The averages move slowly: a shared cache is plenty.
 */
export default defineEventHandler(async (event) => {
    const lineId = getRouterParam(event, 'id')
    if (!lineId || !/^[\w-]{1,12}$/.test(lineId)) throw createError({ statusCode: 400, message: 'Line ID is required' })
    const answer: Record<string, { stops: string[], times: SegmentTime[] }> = {}
    try {
        for (const shape of (await lineShapes())[lineId] ?? []) {
            answer[shape.id] = { stops: shape.stops, times: segmentTimes().between(lineId, shape) }
        }
    } catch (error) {
        console.error('[times] could not measure the line:', error)
        throw createError({ statusCode: 503, statusMessage: 'Line shapes unavailable' })
    }
    setResponseHeader(event, 'cache-control', 'public, max-age=600, stale-while-revalidate=3600')
    return answer
})
