import { promisify } from 'node:util'
import { brotliCompress, constants, gzip } from 'node:zlib'

const brotliAsync = promisify(brotliCompress)
const gzipAsync = promisify(gzip)

/** Smaller answers fit in one packet or two anyway. */
const MIN_BYTES = 1400

/**
 * Compresses pages and JSON. The proxy in front does not, and a page carries the whole stop
 * catalogue: 160 KB plain, about a fifth of that compressed. Static files are already compressed
 * at build time, and pictures are left alone.
 */
export default defineNitroPlugin((nitro) => {
    nitro.hooks.hook('beforeResponse', async (event, response) => {
        // Calls the server makes to itself (the error page, `$fetch` while rendering) have no network
        // connection, and are read as they are: compressed, they would reach the browser corrupted.
        if (!event.node.req.socket?.remoteAddress) return

        const { body } = response
        const json = typeof body === 'object' && body !== null
            && (Array.isArray(body) || Object.getPrototypeOf(body) === Object.prototype)
        if (typeof body !== 'string' && !json) return
        if (event.method === 'HEAD' || getResponseHeader(event, 'content-encoding')) return

        const text = typeof body === 'string' ? body : JSON.stringify(body)
        if (text.length < MIN_BYTES) return
        appendResponseHeader(event, 'vary', 'Accept-Encoding')

        const accepted = getRequestHeader(event, 'accept-encoding') ?? ''
        const encoding = /\bbr\b/.test(accepted) ? 'br' : /\bgzip\b/.test(accepted) ? 'gzip' : null
        if (!encoding) return

        // Quality 4: most of the gain in a few milliseconds; the default (11) takes far longer.
        const packed = encoding === 'br'
            ? await brotliAsync(text, { params: { [constants.BROTLI_PARAM_QUALITY]: 4, [constants.BROTLI_PARAM_SIZE_HINT]: text.length } })
            : await gzipAsync(text)
        if (json && !getResponseHeader(event, 'content-type')) setResponseHeader(event, 'content-type', 'application/json')
        removeResponseHeader(event, 'content-length')
        setResponseHeader(event, 'content-encoding', encoding)
        response.body = packed
    })
})
