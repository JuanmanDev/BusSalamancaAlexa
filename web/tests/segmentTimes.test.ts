import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SegmentTimes } from '../server/utils/segmentTimes.ts'

// A street going east with a stop every kilometre.
const M = 1 / (111_320 * Math.cos(40.96 * Math.PI / 180))
const SHAPE = { id: '11', points: [0, 1, 2, 3, 4].map(km => ({ lat: 40.96, lng: -5.68 + km * 1000 * M })), stops: ['a', 'b', 'c', 'd', 'e'], at: [0, 1, 2, 3, 4] }
const T0 = Date.UTC(2026, 11, 30, 9)

/** A bus that takes these seconds for each kilometre, seen every 20 s; as many times as said. */
function drive(times: SegmentTimes, perKm: number[], trips: number, line = '1') {
    for (let trip = 0; trip < trips; trip++) {
        for (let t = 0; t <= perKm.reduce((a, b) => a + b, 0); t += 20) {
            let left = t, km = 0
            while (km < perKm.length && left >= perKm[km]!) left -= perKm[km++]!
            const metres = 1000 * (km + (km < perKm.length ? left / perKm[km]! : 0))
            times.observe(line, `bus${trip}`, SHAPE, T0 + trip * 3_600_000 + t * 1000, metres)
        }
    }
}
const near = (actual: number, expected: number, by: number) => assert.ok(Math.abs(actual - expected) <= by, `${actual} should be about ${expected}`)

test('each pair of stops learns its own time', () => {
    const times = new SegmentTimes()
    drive(times, [200, 400, 100, 200], 20)
    const between = times.between('1', SHAPE)
    near(between[1]!.seconds, 400, 15)
    near(between[2]!.seconds, 100, 10)
    assert.ok(between[1]!.measured)
})

test('unseen, a pair has the pace of its line, and says it is not measured', () => {
    const times = new SegmentTimes()
    assert.deepEqual(times.between('1', SHAPE)[0], { seconds: 263, measured: false })
    drive(times, [100, 100, 100, 100], 30)
    assert.ok(times.pace('1', 'x', 'y') < 0.13)
    // Another line between the same stops leans on what this one learned.
    assert.ok(times.pace('2', 'b', 'c') < 0.13)
    assert.equal(times.pace('2', 'x', 'y'), 0.263)
})

test('waits at the ends, jumps and long gaps teach nothing', () => {
    const times = new SegmentTimes()
    const see = (s: number, metres: number) => times.observe('1', '7', SHAPE, T0 + s * 1000, metres)
    assert.deepEqual([see(0, 10), see(200, 300)], [false, false], 'it was waiting to leave')
    assert.equal(see(210, 1500), false, 'over 90 km/h')
    assert.equal(see(900, 1900), false, 'eleven minutes without news')
    assert.equal(see(880, 1950), false, 'older than the last one')
    assert.equal(see(920, 2000), true)
    assert.equal(see(960, 3990), false, 'at the end of the line')
})

test('it survives being written and read', () => {
    const times = new SegmentTimes()
    drive(times, [200, 400, 100, 200], 5)
    const copy = SegmentTimes.fromJSON(JSON.parse(JSON.stringify(times)))
    near(copy.pace('1', 'b', 'c'), times.pace('1', 'b', 'c'), 0.001)
    assert.throws(() => SegmentTimes.fromJSON({}))
})

test('where another line waits for its time, this one is not taken to wait as well', () => {
    const times = new SegmentTimes()
    drive(times, [200, 1800, 200, 200], 20, '7')
    drive(times, [200], 20, '5')
    const [, second] = times.between('5', SHAPE)
    assert.ok(second!.seconds < 560, `${second!.seconds}`)
    assert.equal(second!.measured, false)
    near(times.between('7', SHAPE)[1]!.seconds, 1800, 60)
})
