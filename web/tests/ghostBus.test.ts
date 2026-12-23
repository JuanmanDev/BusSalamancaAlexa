/**
 * The line 14 of 22 Dec 2026 at stop 199, replayed through the function every client answers with:
 * announced as arriving at 16:35, gone from the list by 16:38 with only the 17:03 left, back at
 * 16:42 and at the stop at 16:43. Distances and GPS are invented (nobody recorded them that day).
 */
import { after, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Nitro resolves './siri' without its extension; plain Node does not.
registerHooks({
    resolve(specifier, context, next) {
        try { return next(specifier, context) } catch (error) {
            if (specifier.startsWith('.') && !specifier.endsWith('.ts')) return next(`${specifier}.ts`, context)
            throw error
        }
    },
})

const dir = mkdtempSync(join(tmpdir(), 'ghost-'))
process.env.NUXT_DATA_DIR = dir
process.env.ARRIVAL_FOLLOW_UP = '0'

const at = (clock: string) => Date.parse(`2026-12-22T${clock}+01:00`)
const STOP = { latitude: 40.95, longitude: -5.67 }
let rows: any[] = []
let gps: any[] = []

const realFetch = globalThis.fetch
let stopArrivals: typeof import('../server/utils/stopArrivals.ts')

before(async () => {
    mock.timers.enable({ apis: ['Date'], now: at('16:30:00') })
    globalThis.fetch = (async (input: any) => {
        const url = String(input)
        const data = url.includes('/arrivals') ? rows
            : url.includes('/positions') ? gps
                : url.includes('/stops') ? [{ stopRef: '199', stopName: 'Camino Miranda, 55', ...STOP, lineRefs: ['14'] }]
                    : null
        return data ? Response.json({ data }) : new Response('', { status: 503 })
    }) as typeof fetch
    stopArrivals = await import('../server/utils/stopArrivals.ts')
})
after(() => { globalThis.fetch = realFetch; mock.timers.reset() })

const row = (vehicleId: string, expected: string, distance: number) => ({
    lineCode: '14', vehicleId, directionName: 'Huerta Otea', distance: String(distance),
    expectedArrival: `2026-12-22T${expected}+01:00`, latitude: String(STOP.latitude + distance / 1.3 / 110_540), longitude: String(STOP.longitude),
})
const fix = (r: any) => ({ vehicleId: r.vehicleId, lineCode: '14', latitude: r.latitude, longitude: r.longitude })

async function look(clock: string, listed: any[], positions: any[] = listed.map(fix)) {
    mock.timers.setTime(at(clock))
    rows = listed
    gps = positions
    return stopArrivals.presentArrivals(await stopArrivals.getStopArrivals('199'))
}

test('a ghost is said as such, kept while missing, and never listed twice', async () => {
    const next = () => row('177', '17:03:00', 7000)

    let [bus] = await look('16:34:00', [row('144', '16:35:20', 1500), next()])
    bus = (await look('16:35:16', [row('144', '16:35:20', 1500), next()]))[0]!
    assert.equal(bus.status, 'doubtful')
    assert.ok(bus.minutesRemaining >= 4, `not arriving: ${bus.minutesRemaining}`)
    assert.ok(bus.minutesHigh! > bus.minutesLow! && bus.minutesLow! >= 1)
    assert.equal(bus.distanceMeters, 1500)

    // The feed drops it; the 17:03 of the same line is still listed.
    const ghost = row('144', '16:35:20', 1500)
    await look('16:35:40', [next()], [fix(ghost)])
    const missing = await look('16:38:02', [next()], [fix(row('144', '16:35:20', 1200))])
    assert.deepEqual(missing.map(a => [a.vehicleRef, a.status]), [['144', 'lost'], ['177', 'ok']])
    assert.equal(missing[0]!.isEstimate, true)
    assert.equal(missing[0]!.distanceMeters, 1200)
    assert.equal(missing[0]!.minutesRemaining, 5) // 16:43, when it really came

    const back = await look('16:42:16', [row('144', '16:43:10', 280), next()])
    assert.deepEqual(back.map(a => [a.vehicleRef, a.status, a.minutesRemaining]), [['144', 'ok', 1], ['177', 'ok', 21]])
    assert.deepEqual(back.map(a => [a.distanceMeters, a.metersAway]), [[null, 300], [null, 7000]], 'any bus says how far it is, in its own field')

    await look('16:43:15', [row('144', '16:43:15', 5), next()])
    const gone = await look('16:43:40', [next()])
    assert.deepEqual(gone.map(a => a.vehicleRef), ['177'], 'an ordinary arrival leaves no ghost')
    for (const a of gone) for (const inner of ['lost', 'distance', 'stillSince', 'stillFrom']) assert.ok(!(inner in a))

    await new Promise(resolve => setTimeout(resolve, 100))
    const events = readFileSync(join(dir, 'ghost-buses.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l))
    assert.deepEqual(events.map(e => [e.event, e.vehicleRef]), [['doubtful', '144'], ['lost', '144'], ['back', '144']])
})

test('the only bus of its line, once it has been at the stop, is not kept as "arriving"', async () => {
    await look('17:30:00', [row('150', '17:31:00', 300)])
    await look('17:31:00', [row('150', '17:31:00', 5)])
    assert.deepEqual(await look('17:31:20', []), [])
})
