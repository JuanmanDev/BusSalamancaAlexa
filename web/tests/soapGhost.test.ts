/**
 * The same ghost as ghostBus.test.ts with only the SOAP source answering, as in production since
 * 26 Dec 2026: the 14 waits at the end of the line, its time is brought forward, runs out and the
 * bus is dropped; it comes ten minutes later. It used to be learned as an arrival ten minutes
 * early, which made the next ones "1-11 min".
 */
import { after, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'

registerHooks({
    resolve(specifier, context, next) {
        try { return next(specifier, context) } catch (error) {
            if (specifier.startsWith('.') && !specifier.endsWith('.ts')) return next(`${specifier}.ts`, context)
            throw error
        }
    },
})
process.env.NUXT_DATA_DIR = mkdtempSync(join(tmpdir(), 'soap-'))
process.env.ARRIVAL_FOLLOW_UP = '0'
process.env.TZ = 'UTC' // the server's: the timetable comes without an offset

const at = (clock: string) => Date.parse(`2026-12-29T${clock}+01:00`)
let bus: { expected: string, distance: number } | null = null
const visit = () => bus ? `<MonitoredStopVisit><RecordedAtTime>2026-12-29T16:00:00</RecordedAtTime><MonitoredVehicleJourney>
  <LineRef>14</LineRef><DirectionRef>11</DirectionRef><DestinationName>C/ Antonio Ponz, s/n</DestinationName><VehicleRef>143</VehicleRef>
  <MonitoredCall><AimedArrivalTime>2026-12-29T16:24:00</AimedArrivalTime><ExpectedArrivalTime>2026-12-29T${bus.expected}+01:00</ExpectedArrivalTime>
  <DistanceFromStop>${bus.distance} m</DistanceFromStop></MonitoredCall></MonitoredVehicleJourney></MonitoredStopVisit>` : ''
const answer = () => `<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body><GetStopMonitoringResponse xmlns="http://tempuri.org/">
  <GetStopMonitoringResult><Answer><StopMonitoringDelivery><Status>true</Status>${visit()}</StopMonitoringDelivery></Answer></GetStopMonitoringResult></GetStopMonitoringResponse></soap:Body></soap:Envelope>`

const realFetch = globalThis.fetch
let stopArrivals: typeof import('../server/utils/stopArrivals.ts')
let predictor: typeof import('../server/utils/arrivalPredictor.ts')
before(async () => {
    mock.timers.enable({ apis: ['Date'], now: at('16:00:00') })
    mock.method(console, 'warn', () => {})
    globalThis.fetch = (async (input: any, init: any) => {
        const url = String(input)
        if (url.includes('SiriWS') && String(init?.headers?.SOAPAction).includes('GetStopMonitoring')) return new Response(answer())
        if (url.includes('/stops')) return Response.json({ data: [{ stopRef: '199', stopName: 'Camino Miranda, 55', latitude: '40.95', longitude: '-5.67', lineRefs: ['14'] }] })
        return new Response('', { status: 403 })
    }) as typeof fetch
    stopArrivals = await import('../server/utils/stopArrivals.ts')
    predictor = await import('../server/utils/arrivalPredictor.ts')
})
after(() => { globalThis.fetch = realFetch; mock.timers.reset(); mock.restoreAll() })

async function look(clock: string, expected: string | null, distance = 0) {
    mock.timers.setTime(at(clock))
    bus = expected === null ? null : { expected, distance }
    return stopArrivals.presentArrivals(await stopArrivals.getStopArrivals('199'))
}
const learned = () => {
    const groups = predictor.arrivalModel().toJSON().groups
    return Object.entries(groups).filter(([key]) => key.endsWith('|199')).flatMap(([, [, errors]]) => errors)
}

test('a bus waiting at the end of the line is not learned as an arrival, and its real one is', async () => {
    const [first] = await look('16:05:00', '16:22:00', 2400)
    assert.equal(first!.aimedArrivalTime, new Date(at('16:24:00')).toISOString(), 'the timetable is Salamanca time on a server in UTC')
    await look('16:08:00', '16:22:00', 1200)
    await look('16:10:00', '16:22:00', 885)
    const widths: number[] = []
    for (const [clock, expected] of [['16:11:00', '16:14:00'], ['16:12:00', '16:14:00'], ['16:13:00', '16:14:00'], ['16:14:00', '16:14:00']] as const) {
        const [a] = await look(clock, expected, 885)
        widths.push((a!.minutesHigh ?? a!.minutesRemaining) - (a!.minutesLow ?? a!.minutesRemaining))
    }
    for (const clock of ['16:14:40', '16:15:30', '16:16:30']) {
        const [a] = await look(clock, null)
        assert.ok(a, `${clock}: still listed`)
        assert.equal(a.status, 'lost')
        widths.push(a.minutesHigh! - a.minutesLow!)
        assert.ok(a.minutesLow! >= 4, `${clock}: ${a.minutesLow} min at the soonest`)
    }
    assert.ok(Math.max(...widths) <= 5, `ranges stay narrow while it waits: ${widths}`)
    assert.deepEqual(learned(), [], 'nothing arrived yet')

    await look('16:18:00', '16:23:00', 885)
    await look('16:22:00', '16:23:30', 500)
    await look('16:23:00', '16:23:50', 200)
    await look('16:24:00', '16:24:00', 5)
    const { archiveStats, flushArchive } = await import('../server/utils/observationArchive.ts')
    await flushArchive()
    assert.equal((await archiveStats()).error, null)
    const history = join(process.env.NUXT_DATA_DIR!, 'history')
    const kept = gunzipSync(readFileSync(join(history, readdirSync(history)[0]!))).toString().trim().split('\n').map(l => JSON.parse(l))
    assert.equal(kept.filter(r => r.k === 'read').length, 14, 'every answer is kept')
    assert.equal(kept.filter(r => r.k === 'read' && !r.a.length).length, 3, 'also the empty ones')
    assert.equal(kept.filter(r => r.k === 'arrival').length, 1)
    assert.deepEqual([...new Set(kept.filter(r => r.k === 'ghost').map(r => r.event))], ['doubtful', 'lost', 'back'])

    assert.ok(learned().length > 0, 'the real arrival is learned')
    assert.ok(learned().every(e => Math.abs(e) < 200), `errors ${learned()}`)
})
