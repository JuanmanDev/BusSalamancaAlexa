import { test } from 'node:test'
import assert from 'node:assert/strict'

// Short pauses so the test can watch one end.
process.env.TRANSPORTES_BLOCKED_MS = '300'
process.env.TRANSPORTES_FAILED_MS = '100'
const { getTransportesData, TransportesPaused, transportesPause } = await import('../server/utils/transportes.ts')

function fakeFetch(responses: (() => Response)[]) {
    const calls: string[] = []
    globalThis.fetch = (async (url: string) => {
        calls.push(String(url))
        const next = responses.shift()
        if (!next) throw new Error('unexpected call')
        return next()
    }) as typeof fetch
    return calls
}

const wait = (ms: number) => new Promise(r => setTimeout(r, ms))

test('a refusal stops all calls until the pause ends, then calls resume', async () => {
    const calls = fakeFetch([
        () => new Response('error code: 1005', { status: 403, statusText: 'Forbidden' }),
        () => Response.json({ data: [{ ok: 1 }] }),
    ])
    await assert.rejects(getTransportesData('/api/siri/positions'), /403/)
    assert.equal(transportesPause().paused, true)
    assert.match(transportesPause().reason, /1005/)

    // While paused: no request at all, a distinct error the callers stay quiet about.
    for (let i = 0; i < 5; i++) {
        await assert.rejects(getTransportesData('/api/siri/arrivals?stop=199'), TransportesPaused)
    }
    assert.equal(calls.length, 1)

    await wait(350)
    assert.deepEqual(await getTransportesData('/api/siri/positions'), [{ ok: 1 }])
    assert.equal(calls.length, 2)
})

test('other failures pause briefly', async () => {
    const calls = fakeFetch([
        () => new Response('oops', { status: 502, statusText: 'Bad Gateway' }),
        () => Response.json({ data: [] }),
    ])
    await assert.rejects(getTransportesData('/api/siri/stops'), /502/)
    await assert.rejects(getTransportesData('/api/siri/stops'), TransportesPaused)
    await wait(150)
    assert.deepEqual(await getTransportesData('/api/siri/stops'), [])
    assert.equal(calls.length, 2)
})
