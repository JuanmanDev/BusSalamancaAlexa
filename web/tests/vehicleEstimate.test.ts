import { test } from 'node:test'
import assert from 'node:assert/strict'
import { type BusTrack, ESTIMATE_MAX_MS, metresBetween, neverBack, noteMissing, placeBus, placeListed, placeSeen, type StopCall, tellsMissing, updateTrack } from '../server/utils/vehicleEstimate.ts'

// A street going east, 1 km between stops a–d; the buses come back along the next street north.
const LAT = 40.96
const M = 1 / (111_320 * Math.cos(LAT * Math.PI / 180)) // a metre, in degrees east
const at = (metres: number, north = 0) => ({ lat: LAT + north / 111_320, lng: -5.68 + metres * M })
const OUT = { id: '11', points: [0, 1000, 2000, 3000].map(m => at(m)), stops: ['a', 'b', 'c', 'd'], at: [0, 1, 2, 3] }
const BACK = { id: '22', points: [3000, 2000, 1000, 0].map(m => at(m, 100)), stops: ['d2', 'c2', 'b2', 'a2'], at: [0, 1, 2, 3] }
const SHAPES = [OUT, BACK]
const STOPS = new Map([...OUT.stops.map((s, i) => [s, OUT.points[i]!] as const), ...BACK.stops.map((s, i) => [s, BACK.points[i]!] as const)])

const T0 = Date.UTC(2026, 11, 28, 16)
const call = (stopId: string, distance: number | null, seconds: number, directionId = '11', readAt = T0): StopCall =>
    ({ stopId, directionId, distance, expectedMs: readAt + seconds * 1000, readAt })
function track(metres: number, calls: StopCall[], more: Partial<BusTrack> = {}, north = 0): BusTrack {
    const { lat, lng } = at(metres, north)
    const seen = { id: '7', lineId: '1', lineName: '', destination: 'Delta', latitude: lat, longitude: lng, bearing: 0, seenAt: T0, ...more }
    return calls.reduce<BusTrack | undefined>((old, c) => updateTrack(old, { ...seen, seenAt: c.readAt }, c), undefined)!
}
/** Metres from the start of the street. */
const placeOf = (bus: { longitude: number } | null) => Math.round((bus!.longitude + 5.68) / M)
const near = (actual: number, expected: number, by = 5) => assert.ok(Math.abs(actual - expected) <= by, `${actual} should be about ${expected}`)

/** 5 m/s everywhere. */
const PACES = { pace: () => 0.2 }

test('a recent position moves on for the seconds since it was taken, and the heading comes from the street', () => {
    const bus = placeBus(track(500, [call('c', 1500, 300)], { fixAt: T0 - 5000 }), SHAPES, STOPS, T0 + 15_000, PACES)!
    assert.equal(bus.isEstimate, false)
    near(placeOf(bus), 600)
    assert.deepEqual(bus.trip, { direction: '11', from: 'a', to: 'b', done: 0.6 })
    near(bus.bearing, 90, 1)
    const back = placeBus(track(500, [call('a2', 500, 100, '22')], {}, 100), SHAPES, STOPS, T0)!
    near(back.bearing, 270, 1)
})

test('without streets the position and the heading of the feed stand', () => {
    const bus = placeBus(track(500, [call('c', 1500, 300)], { bearing: 45 }), undefined, STOPS, T0)!
    assert.deepEqual([bus.bearing, bus.isEstimate], [45, false])
    assert.equal(placeBus(track(500, [call('c', 1500, 300)]), undefined, STOPS, T0 + 120_000), null)
})

test('a bus no stop lists any more goes on at the pace of its line, to the end of it', () => {
    const lost = track(500, [call('c', 1500, 300)])
    const after = (s: number) => placeBus(lost, SHAPES, STOPS, T0 + s * 1000, PACES)
    assert.equal(after(100)!.isEstimate, true)
    near(placeOf(after(100)), 1000)
    // Slower between b and c: every stretch has its own pace.
    const slow = { pace: (_line: string, from: string) => from === 'b' ? 0.5 : 0.2 }
    near(placeOf(placeBus(lost, SHAPES, STOPS, T0 + 200_000, slow)), 1200)
    assert.equal(after(340)!.trip!.from, 'c', 'past the stop that listed it')
    assert.equal(placeBus(track(2500, [call('d', 500, 100)]), SHAPES, STOPS, T0 + 101_000, PACES), null, 'past the end nobody knows')
})

test('a bus read standing still takes a moment to leave', () => {
    const stopped = track(1000, [call('c', 1000, 200)], { speed: 0 })
    near(placeOf(placeBus(stopped, SHAPES, STOPS, T0 + 10_000, PACES)), 1000)
    near(placeOf(placeBus(stopped, SHAPES, STOPS, T0 + 30_000, PACES)), 1100)
})

test('a bus ahead of its timetable waits at the start of the line', () => {
    // 2 km from c, which is 400 s, and not due there until 600: it leaves in 200.
    const waiting = track(0, [{ ...call('c', 2000, 400), aimedMs: T0 + 600_000 }])
    near(placeOf(placeBus(waiting, SHAPES, STOPS, T0 + 190_000, PACES)), 0)
    near(placeOf(placeBus(waiting, SHAPES, STOPS, T0 + 300_000, PACES)), 500)
})

test('the newest reading says where the bus is, not an older one of a closer stop', () => {
    const later = T0 + 120_000
    const p = at(1500)
    const bus = updateTrack(track(500, [call('b', 500, 100)]), { ...track(500, [call('b', 500, 100)]), latitude: p.lat, longitude: p.lng, seenAt: later }, call('d', 1500, 300, '11', later))
    near(placeOf(placeBus(bus, SHAPES, STOPS, later + 60_000, PACES)), 1800)
})

test('a bus is not drawn moving back a little', () => {
    const place = (metres: number) => placeBus(track(metres, [call('d', 3000 - metres, 300)]), SHAPES, STOPS, T0, PACES)!
    near(placeOf(neverBack(place(950), place(1000))), 1000)
    near(placeOf(neverBack(place(1050), place(1000))), 1050)
    near(placeOf(neverBack(place(500), place(1000))), 500)
})

test('only a position that is sure teaches how long the line takes', () => {
    const seen = placeSeen(track(500, [call('c', 1500, 300)], { fixAt: T0 - 5000 }), SHAPES, STOPS)!
    near(seen.metres, 500)
    assert.deepEqual([seen.shape.id, seen.at], ['11', T0 - 5000])
    assert.equal(placeSeen(track(500, [call('c', 1500, 300)]), SHAPES, STOPS), null, 'nobody says when it was taken')
    assert.equal(placeSeen(track(2500, [call('c2', 1500, 300, '22')], { fixAt: T0 }), SHAPES, STOPS), null, 'between two directions')
})

test('an estimate does not outlive what is known', () => {
    const lost = track(0, [call('d', 3000, 1500)])
    assert.ok(placeBus(lost, SHAPES, STOPS, T0 + ESTIMATE_MAX_MS))
    assert.equal(placeBus(lost, SHAPES, STOPS, T0 + ESTIMATE_MAX_MS + 1000), null)
})

test('a position that contradicts the metres left is not believed', () => {
    // It says it is at the start of the street, 2 km from c in a straight line, with 200 m left.
    const wrong = placeBus(track(0, [call('c', 200, 40)]), SHAPES, STOPS, T0)!
    assert.equal(wrong.isEstimate, true)
    near(placeOf(wrong), 1800)
    const nowhere = placeBus(track(0, [call('c', 200, 40)], { latitude: 0, longitude: 0 }), SHAPES, STOPS, T0)!
    near(placeOf(nowhere), 1800)
})

test('a position stuck while the metres left go down is not believed either', () => {
    const later = T0 + 20_000
    const stuck = track(500, [call('c', 1500, 300), call('c', 1200, 240, '11', later)])
    const bus = placeBus(stuck, SHAPES, STOPS, later)!
    assert.equal(bus.isEstimate, true)
    near(placeOf(bus), 800)
    // Parked: neither changes.
    assert.equal(placeBus(track(500, [call('c', 1500, 300), call('c', 1500, 300, '11', later)]), SHAPES, STOPS, later)!.isEstimate, false)
})

test('a bus ending its trip is placed on it, though the stop that lists it is on the way back', () => {
    // 500 m to the end of the street, and 1 km more back to c2.
    const turning = track(2500, [call('c2', 1500, 300, '22')])
    const now = placeBus(turning, SHAPES, STOPS, T0)!
    near(now.bearing, 90, 1)
    const soon = placeBus(turning, SHAPES, STOPS, T0 + 80_000, PACES)!
    near(placeOf(soon), 2900)
    const back = placeBus(turning, SHAPES, STOPS, T0 + 250_000, PACES)!
    near(back.bearing, 270, 1)
    assert.ok(metresBetween({ lat: back.latitude, lng: back.longitude }, at(placeOf(back), 100)) < 5)
})

test('a jump is accepted when the metres left agree with it', () => {
    const later = T0 + 60_000
    const seen = { id: '7', lineId: '1', lineName: '', destination: '', bearing: 0 }
    const p = at(0), q = at(2800)
    let bus = updateTrack(undefined, { ...seen, latitude: p.lat, longitude: p.lng, seenAt: T0 }, call('d', 3000, 600))
    bus = updateTrack(bus, { ...seen, latitude: q.lat, longitude: q.lng, seenAt: later }, call('d', 200, 40, '11', later))
    near(placeOf(placeBus(bus, SHAPES, STOPS, later)), 2800)
})

test('a new line forgets the calls of the one before', () => {
    const bus = track(500, [call('c', 1500, 300)])
    const other = updateTrack(bus, { ...bus, lineId: '2', seenAt: T0 + 1000 }, call('b', 500, 60, '11', T0 + 1000))
    assert.equal(other.calls.length, 1)
})

test('the operator\'s list: the stops give the heading, and replace a position that cannot be true', () => {
    const known = track(500, [call('c', 1500, 300)])
    const listed = (metres: number, north = 0, bearing = 0) => ({ lineId: '1', latitude: at(metres, north).lat, longitude: at(metres, north).lng, bearing })
    const put = (bus: ReturnType<typeof listed>, seconds = 20, seen: BusTrack | null = known) => placeListed(bus, seen ?? undefined, SHAPES, STOPS, T0 + seconds * 1000)!

    const fine = put(listed(600))
    assert.equal(fine.isEstimate, false)
    near(placeOf(fine), 600)
    near(fine.bearing, 90, 1)

    const lost = put(listed(500, 4000))
    assert.equal(lost.isEstimate, true, 'four kilometres off the street')
    near(placeOf(lost), 575, 10)
    assert.equal(put({ lineId: '1', latitude: 0, longitude: 0, bearing: 0 }, 100).isEstimate, true, 'no position, last listed a while ago')

    // Nothing newer to check it with: the list stands, or the bus is not drawn.
    assert.deepEqual([put(listed(900, 0, 45), 100).bearing, put(listed(900, 0, 45), 100).isEstimate], [45, false])
    assert.equal(put(listed(900, 0, 45), 0, null).bearing, 45)
    assert.equal(put({ lineId: '1', latitude: 0, longitude: 0, bearing: 0 }, 0, null), null)
    assert.equal(put({ ...listed(500, 4000), lineId: '2' }).isEstimate, false, 'on another line now')
})

test('a stop that no longer lists a bus it was about to get has seen it go by', () => {
    // 400 m from b, 80 s at the usual pace; b answers without it 60 s later, when it is drawn at 900.
    const gone = noteMissing(track(600, [call('b', 400, 80)]), 'b', T0 + 60_000)
    assert.equal(gone.forgotten, false)
    near(placeOf(placeBus(gone, SHAPES, STOPS, T0 + 60_000, PACES)), 1000)
    near(placeOf(placeBus(gone, SHAPES, STOPS, T0 + 100_000, PACES)), 1200)
    // The first answer without it is the one that counts, and seeing it again undoes it.
    near(placeOf(placeBus(noteMissing(gone, 'b', T0 + 100_000), SHAPES, STOPS, T0 + 100_000, PACES)), 1200)
    const back = updateTrack(gone, { ...track(700, [call('c', 1300, 260)]), seenAt: T0 + 70_000 }, call('c', 1300, 260, '11', T0 + 70_000))
    near(placeOf(placeBus(back, SHAPES, STOPS, T0 + 70_000, PACES)), 700)
})

test('a stop it cannot have reached yet moves nothing, and the feed has forgotten the bus', () => {
    const lost = noteMissing(track(500, [call('c', 1500, 300)]), 'c', T0 + 20_000)
    assert.equal(lost.forgotten, true)
    near(placeOf(placeBus(lost, SHAPES, STOPS, T0 + 40_000, PACES)), 700)
    assert.equal(placeBus(lost, SHAPES, STOPS, T0 + 61_000, PACES), null, 'nobody announces it: not drawn')
})

test('one forgotten while it waits at the start of its line is still there', () => {
    const waiting = track(0, [{ ...call('c', 2000, 400), aimedMs: T0 + 600_000 }])
    near(placeOf(placeBus(noteMissing(waiting, 'c', T0 + 30_000), SHAPES, STOPS, T0 + 150_000, PACES)), 0)
})

test('an older answer, or one that lists no distances, says nothing of the buses it leaves out', () => {
    const bus = track(500, [call('c', 1500, 300)])
    assert.equal(noteMissing(bus, 'c', T0), bus)
    assert.equal(tellsMissing([]), false)
    assert.equal(tellsMissing([null, undefined]), false)
    assert.equal(tellsMissing([null, 300]), true)
})

test('31 Dec 2026, stop 144: a bus only its next trip announced, forgotten 250 m short of the stop', () => {
    // Line 14, bus 141: still on its way back, listed by a stop of its next trip out until 10:10:24;
    // that stop answers without it at 10:10:34, and at 10:11:37 it was drawn about to reach another.
    const nextTrip = call('b', 1500, 1900)
    const bus = track(2500, [nextTrip], { fixAt: T0 - 8_000 }, 100)
    assert.equal(placeBus(bus, SHAPES, STOPS, T0 + 73_000, PACES)?.trip?.direction, '22')
    assert.equal(placeBus(noteMissing(bus, 'b', T0 + 10_000), SHAPES, STOPS, T0 + 73_000, PACES), null)
})
