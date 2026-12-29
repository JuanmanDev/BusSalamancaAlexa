import { test } from 'node:test'
import assert from 'node:assert/strict'
import { assessArrival, DEFAULT_PACE, followLostBus, loseBus, replaces, straightMetres, waitForTimetable } from '../server/utils/arrivalTrust.ts'
import { ArrivalModel } from '../server/utils/arrivalModel.ts'

const S = 1000
const MIN = 60_000
const T0 = Date.parse('2027-01-12T16:35:00+01:00')
const pace = DEFAULT_PACE
const assess = (dueS: number, distance: unknown, stillS?: number) => assessArrival({
    expectedMs: T0 + dueS * S, observedAt: T0, distance, pace, stillSince: stillS === undefined ? undefined : T0 - stillS * S,
})

test('ordinary approaches are left alone', () => {
    // Taken from the feed on 22 Dec 2026.
    for (const [dueS, distance] of [[186, 817], [494, 2383], [98, 258], [143, 658], [199, 1404], [213, 1236], [1295, 5075]]) {
        assert.deepEqual(assess(dueS!, distance), { status: 'ok', estimate: null })
    }
})

test('at the stop, past it, no distance or a garbage one: nothing is claimed', () => {
    for (const distance of [0, 25, -40, null, undefined, NaN, 75_896]) assert.equal(assess(0, distance).estimate, null)
})

test('a little too optimistic: held back, not doubted', () => {
    const a = assess(5, 312)
    assert.equal(a.status, 'ok')
    assert.equal(Math.round((a.estimate!.at - T0) / S), 45)
})

test('line 14, bus 144, stop 199, 22 Dec 2026 17:14: parked 885 m away while its time ran out', () => {
    for (const [dueS, stillS, aimedS] of [[103, 57, 635], [74, 86, 606], [45, 115, 577], [16, 144, 548]]) {
        const a = assessArrival({
            expectedMs: T0 + dueS! * S, observedAt: T0, distance: 885, pace, stillSince: T0 - stillS! * S, aimedMs: T0 + aimedS! * S,
        })
        assert.equal(a.status, 'doubtful')
        // It came 74 s before its timetable: inside the range, a minute from the time given.
        const came = T0 + (aimedS! - 74) * S
        assert.equal(a.estimate!.at, T0 + aimedS! * S)
        assert.ok(a.estimate!.earliest < came && came < a.estimate!.latest)
    }
    // Line 11, bus 173, stop 41, minutes before: as unlikely on paper, but moving, and it made it.
    assert.equal(assess(57, 592, 0).status, 'ok')
})

test('"arriving" from 1.8 km away is doubtful', () => {
    const a = assess(10, 1800)
    assert.equal(a.status, 'doubtful')
    assert.equal(a.estimate!.at, T0 + 450 * S)
    assert.ok(a.estimate!.earliest < a.estimate!.at && a.estimate!.at < a.estimate!.latest)
})

test('due now but standing still for minutes is doubtful even close by', () => {
    assert.equal(assess(5, 312, 60).status, 'ok')
    assert.equal(assess(5, 312, 180).status, 'doubtful')
    assert.equal(assess(400, 1500, 600).status, 'ok') // waiting at the terminus, not due yet
})

const STOP = { latitude: 40.95, longitude: -5.67 }
const north = (m: number) => ({ latitude: STOP.latitude + m / 110_540, longitude: STOP.longitude })

test('a bus dropped close to the stop simply arrived; one dropped far away is lost', () => {
    const base = { expectedMs: T0 + 10 * S, lastSeenAt: T0, now: T0 + 12 * S }
    assert.equal(loseBus({ ...base, distance: 80 }), null)
    assert.equal(loseBus({ ...base, distance: null }), null)
    assert.ok(loseBus({ ...base, distance: 900 }))
    // Nobody looked for five minutes: it had time to arrive.
    assert.equal(loseBus({ ...base, distance: 900, now: T0 + 5 * MIN }), null)
    // Not due for a while: the feed reshuffles those.
    assert.equal(loseBus({ ...base, distance: 6000, expectedMs: T0 + 20 * MIN }), null)
})

test('a lost bus is followed by GPS until it gets here or goes past', () => {
    const lost = loseBus({ expectedMs: T0, lastSeenAt: T0, now: T0 + 12 * S, distance: 1500, location: north(1000), stop: STOP })!
    assert.equal(Math.round(straightMetres(north(1000), STOP)), 1000)
    const nearer = followLostBus(lost, { now: T0 + 2 * MIN, pace, stop: STOP, position: north(400) })!
    assert.equal(Math.round(nearer.distance), 600) // the same detour as when it was listed
    assert.equal(followLostBus(nearer, { now: T0 + 3 * MIN, pace, stop: STOP, position: north(30) }), null)
    const close = followLostBus(nearer, { now: T0 + 3 * MIN, pace, stop: STOP, position: north(100) })!
    assert.equal(followLostBus(close, { now: T0 + 4 * MIN, pace, stop: STOP, position: north(-350) }), null)
})

test('a lost bus passing on the other side, on its way to the end of the line, is not here', () => {
    const lost = loseBus({ expectedMs: T0, lastSeenAt: T0, now: T0 + 12 * S, distance: 1800, location: north(100), stop: STOP })!
    const passing = followLostBus(lost, { now: T0 + 30 * S, pace, stop: STOP, position: north(40) })
    assert.ok(passing)
    assert.ok(followLostBus(passing!, { now: T0 + 90 * S, pace, stop: STOP, position: north(-500) }))
})

test('a lost bus does not stay for ever', () => {
    const lost = loseBus({ expectedMs: T0, lastSeenAt: T0, now: T0 + 12 * S, distance: 600 })!
    assert.ok(followLostBus(lost, { now: T0 + 3 * MIN, pace }))
    assert.equal(followLostBus(lost, { now: T0 + 8 * MIN, pace }), null)
    assert.equal(followLostBus(lost, { now: T0 + 13 * MIN, pace, stop: STOP, position: north(900) }), null)
})

test('the timetable only counts for a bus ahead of it, and only the near one', () => {
    const e = { at: T0 + 3 * MIN, earliest: T0 + 2 * MIN, latest: T0 + 6 * MIN }
    assert.equal(waitForTimetable(e, T0, T0 - 14 * MIN), e) // running late
    assert.equal(waitForTimetable(e, T0, T0 + 30 * MIN), e) // another trip
    assert.equal(waitForTimetable(e, T0, null), e)
    assert.deepEqual(waitForTimetable(e, T0, T0 + 8 * MIN), { at: T0 + 8 * MIN, earliest: e.at, latest: T0 + 10 * MIN })
    // Halted: it is waiting, and will not leave long before.
    assert.deepEqual(waitForTimetable(e, T0, T0 + 8 * MIN, true), { at: T0 + 8 * MIN, earliest: T0 + 6 * MIN, latest: T0 + 10 * MIN })
    assert.equal(waitForTimetable(e, T0, T0 + 4 * MIN, true).earliest, e.at) // never sooner than it can drive here
})

test('a bus that shows up where the lost one was is the same bus', () => {
    const lost = loseBus({ expectedMs: T0, lastSeenAt: T0, now: T0 + 12 * S, distance: 900 })!
    assert.equal(replaces(700, lost, T0 + MIN), true)
    assert.equal(replaces(200, lost, T0 + MIN), true)
    assert.equal(replaces(5000, lost, T0 + MIN), false)
    assert.equal(replaces(null, lost, T0 + MIN), false)
})

const bus = (expectedMs: number, distance: number | null) =>
    [{ lineId: '14', vehicleRef: '144', destination: 'Huerta Otea', expectedArrivalTime: new Date(expectedMs).toISOString(), distance }]

test('the model does not take a ghost for an arrival, nor learn from what the feed said of it', () => {
    const m = new ArrivalModel()
    m.observe('199', bus(T0 + 15 * S, 390), T0)
    assert.deepEqual(m.observe('199', [], T0 + 12 * S), [], 'dropped 390 m away: no arrival')
    assert.equal(m.hasArrived('199', '14', '144', T0 + 12 * S), false)
    m.observe('199', bus(T0 + 8 * MIN, 300), T0 + 7 * MIN)
    const [d] = m.observe('199', bus(T0 + 8 * MIN, 5), T0 + 8 * MIN)
    assert.equal(d?.how, 'at-stop')
    assert.deepEqual(d!.samples.map(s => s.errorS), [0]) // only the time given once it was back
    assert.equal(m.hasArrived('199', '14', '144', T0 + 9 * MIN), true)
})

test('a ghost that recovers without leaving the list teaches only its good time', () => {
    const m = new ArrivalModel()
    m.observe('199', bus(T0 + 3 * MIN, 885), T0)
    m.observe('199', bus(T0 + 3 * MIN, 885), T0 + 90 * S)
    m.observe('199', bus(T0 + 10 * MIN, 885), T0 + 2.5 * MIN)
    const [d] = m.observe('199', bus(T0 + 10 * MIN, 0), T0 + 10 * MIN)
    assert.ok(d!.samples.length && d!.samples.every(s => s.errorS === 0), JSON.stringify(d!.samples))
})

test('a bus waiting at the stop itself has not come until it is about to leave', () => {
    const m = new ArrivalModel()
    m.observe('79', bus(T0 + 10 * MIN, 1200), T0)
    assert.deepEqual(m.observe('79', bus(T0 + 10 * MIN, 0), T0 + 4 * MIN), [], 'there, and due in 6 min')
    assert.deepEqual(m.observe('79', bus(T0 + 10 * MIN, 0), T0 + 8 * MIN), [])
    const [d] = m.observe('79', bus(T0 + 10 * MIN, 0), T0 + 9.5 * MIN)
    assert.equal(d?.how, 'at-stop')
    assert.ok(d!.samples.every(s => Math.abs(s.errorS) <= 30), JSON.stringify(d!.samples))
})

test('a wait on the way is not pace', () => {
    const m = new ArrivalModel()
    for (let i = 0; i < 15; i++) {
        const t = T0 + i * 20 * MIN
        const b = (d: number) => [{ ...bus(t + 6 * MIN, d)[0]!, vehicleRef: `v${i}` }]
        for (let s = 0; s <= 240; s += 60) m.observe('199', b(885), t + s * S) // four minutes parked
        m.observe('199', b(300), t + 390 * S)
        m.observe('199', b(0), t + 450 * S)
    }
    assert.equal(m.paceOf('14').typical, 0.237) // 210 s for 885 m, not 450
})

test('pace is learned from arrivals seen at the stop, and survives a restart', () => {
    const m = new ArrivalModel()
    assert.deepEqual(m.paceOf('14'), DEFAULT_PACE)
    for (let i = 0; i < 15; i++) {
        const t = T0 + i * 20 * MIN
        const b = (d: number) => [{ ...bus(t + 3 * MIN, d)[0]!, vehicleRef: `v${i}` }]
        m.observe('199', b(600), t)
        m.observe('199', b(150), t + 2 * MIN)
        m.observe('199', b(0), t + 3 * MIN)
    }
    assert.equal(m.paceOf('14').typical, 0.3) // 180 s for 600 m
    assert.equal(m.paceOf('9').typical, 0.3) // every line's, until it has its own
    assert.deepEqual(ArrivalModel.fromJSON(JSON.parse(JSON.stringify(m.toJSON()))).paceOf('14'), m.paceOf('14'))
})
