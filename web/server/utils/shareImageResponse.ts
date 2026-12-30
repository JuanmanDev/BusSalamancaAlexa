import type { H3Event } from 'h3'
import { UnknownTarget } from './alexaMap'
import { shareImage } from './shareImage'

/** Answers /og/<kind>/<id>.jpg (or a page's own, /og/mcp.jpg) with the share picture, or 404 when there is no such stop or line. */
export async function sendShareImage(event: H3Event, kind?: 'stop' | 'line' | 'mcp') {
    const byId = kind && kind !== 'mcp'
    const id = byId ? /^([A-Za-z0-9]{1,6})\.jpg$/.exec(getRouterParam(event, 'file') ?? '')?.[1] : undefined
    if (byId && !id) throw createError({ statusCode: 404, statusMessage: 'No such picture' })
    try {
        const { jpeg, complete } = await shareImage(byId ? { [kind]: id } : { page: kind as 'mcp' | undefined })
        setResponseHeader(event, 'content-type', 'image/jpeg')
        setResponseHeader(event, 'cache-control', complete ? 'public, max-age=86400, stale-while-revalidate=604800' : 'no-store')
        return jpeg
    } catch (error) {
        if (error instanceof UnknownTarget) throw createError({ statusCode: 404, statusMessage: 'No such picture' })
        throw error
    }
}
