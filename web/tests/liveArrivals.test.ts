import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { parseLiveArrival, viewArrivals, type ArrivalDTO } from '../app/utils/liveArrivals.ts'

const NOW = Date.parse('2026-12-22T10:00:00Z')
const iso = (minutes: number) => new Date(NOW + minutes * 60_000).toISOString()

function dto(extra: Partial<ArrivalDTO> = {}): ArrivalDTO {
    return { lineId: '4', vehicleRef: '101', expectedArrivalTime: iso(5), ...extra }
}

const view = (d: ArrivalDTO) => viewArrivals([parseLiveArrival(d)!], NOW)[0]!

test('status defaults to ok, and distance is only kept for unconfirmed buses', () => {
    assert.equal(parseLiveArrival(dto())!.status, 'ok')
    assert.equal(parseLiveArrival(dto({ status: null }))!.status, 'ok')
    assert.equal(parseLiveArrival(dto({ status: 'weird' as never }))!.status, 'ok')
    assert.equal(parseLiveArrival(dto({ distanceMeters: 800 }))!.distanceMeters, null)
    const lost = parseLiveArrival(dto({ status: 'lost', distanceMeters: 800 }))!
    assert.equal(lost.distanceMeters, 800)
    assert.equal(lost.approximate, true)
    assert.equal(parseLiveArrival(dto({ status: 'doubtful', distanceMeters: '800' as never }))!.distanceMeters, null)
})

test('an unconfirmed bus never reads as 0', () => {
    const now = { arrivalTime: iso(0), earliest: iso(0), latest: iso(1) }
    const doubtful = view(dto({ status: 'doubtful', expectedArrivalTime: iso(-6), prediction: now }))
    assert.deepEqual([doubtful.minutes, doubtful.minutesLow, doubtful.minutesHigh], [1, null, null])

    const lost = view(dto({ status: 'lost', prediction: { arrivalTime: iso(2), earliest: iso(0), latest: iso(3) } }))
    assert.deepEqual([lost.minutes, lost.minutesLow, lost.minutesHigh], [2, 1, 3])

    assert.equal(view(dto({ expectedArrivalTime: iso(0) })).minutes, 0)
})

/** public/notificationWorker.js in a sandbox: one tracked bus, one feed answer per check. */
function startWorker() {
    let feed: ArrivalDTO[] = []
    const posted: { type: string, payload: any }[] = []
    const self = { location: { origin: 'http://test' }, postMessage: (m: never) => posted.push(m) } as any
    vm.runInNewContext(readFileSync(new URL('../public/notificationWorker.js', import.meta.url), 'utf8'), {
        self, URL, console,
        fetch: async () => ({ ok: true, json: async () => feed }),
        setInterval: () => 1,
        clearInterval: () => {},
    })
    return async (next: ArrivalDTO[], type = 'CHECK_NOW') => {
        feed = next
        posted.length = 0
        const payload = { id: 'a', lineId: '4', stopId: '1', targetTime: Date.now(), vehicleRef: '101' }
        self.onmessage({ data: { type, payload } })
        await new Promise(resolve => setTimeout(resolve, 0))
        return posted[0]
    }
}

test('alerts: an unconfirmed bus is never "now" nor "arrived"', async () => {
    const check = startWorker()
    const past = new Date(Date.now() - 5 * 60_000).toISOString()
    for (const status of ['doubtful', 'lost'] as const) {
        const update = await check([dto({ status, expectedArrivalTime: past })], 'ADD_TRACKING')
        assert.equal(update!.type, 'NOTIFICATION_UPDATE')
        assert.equal(update!.payload.minutesRemaining, 1)
        assert.equal(update!.payload.isEstimate, true)
        assert.equal(update!.payload.expected, past)
        assert.equal((await check([]))!.type, 'NOTIFICATION_ENDED')
    }
})

test('alerts: a confirmed bus that leaves the list has arrived', async () => {
    const check = startWorker()
    await check([dto({ status: 'lost' })], 'ADD_TRACKING')
    // Seen again by the feed: an ordinary bus from then on
    await check([dto()])
    assert.equal((await check([]))!.type, 'NOTIFICATION_ARRIVED')
})
