/** Stop 351 on 30 Dec 2026 at 10:33, as the feed gave it: line 1 ends and starts there. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { markLineEnds } from '../server/utils/lineEnds.ts'

const at = (clock: string) => Date.parse(`2026-12-30T${clock}+01:00`)
const NOW = at('10:33:14')
const STOP = { latitude: 40.97765, longitude: -5.65455 }
const LINE_1 = [
    { id: '11', stops: [{ id: '351', order: 1 }, { id: '352', order: 2 }, { id: '16', order: 3 }] },
    { id: '22', stops: [{ id: '16', order: 1 }, { id: '350', order: 2 }, { id: '351', order: 3 }] },
]
const row = (vehicleRef: string, directionId: string, expected: string, aimed: string, distance: number, location: object = STOP) => ({
    lineId: '1', vehicleRef, distance, location, track: { directionId },
    expectedArrivalTime: new Date(at(expected)).toISOString(), aimedArrivalTime: new Date(at(aimed)).toISOString(),
})
const mark = (rows: any[], stopId = '351') => {
    markLineEnds(rows, { stopId, stop: STOP, now: NOW, directionsOf: () => LINE_1 })
    return rows
}

test('a bus that ended its trip and stands at the stop is not arriving', () => {
    const [bus174, bus151, leaving151, bus176] = mark([
        row('174', '22', '10:33:14', '10:35:00', 0),
        row('151', '22', '10:33:14', '10:20:00', -2147483648), // the feed's garbage
        row('151', '11', '10:35:00', '10:35:00', 20),
        row('176', '22', '10:49:09', '10:50:00', 2846, { latitude: 40.96759, longitude: -5.65909 }),
    ])
    assert.equal(bus174.finished, true)
    assert.equal(bus151.finished, true)
    assert.equal(leaving151.finished, undefined)
    assert.deepEqual([bus176.endsHere, bus176.finished], [true, undefined])
})

test('what starts here leaves on its timetable, if the bus will be there', () => {
    const [, , leaves151, leaves176] = mark([
        row('151', '22', '10:33:14', '10:20:00', 0),
        row('176', '22', '10:49:09', '10:50:00', 2846),
        row('151', '11', '10:35:00', '10:35:00', 20),
        row('176', '11', '11:05:00', '11:05:00', 2859),
    ])
    assert.equal(leaves151.leavesAt, at('10:35:00'))
    assert.equal(leaves176.leavesAt, at('11:05:00'))
    const [, late] = mark([row('176', '22', '11:06:00', '10:50:00', 7000), row('176', '11', '11:07:00', '11:05:00', 7000)])
    assert.equal(late.leavesAt, undefined, 'comes after it should have left')
})

test('garbage about a bus that is elsewhere, and stops in the middle, are left alone', () => {
    const [away] = mark([row('151', '22', '10:33:14', '10:20:00', -2147483648, { latitude: 40.96, longitude: -5.66 })])
    assert.equal(away.finished, undefined)
    const [passing] = mark([row('151', '11', '10:33:14', '10:35:00', 0)], '352')
    assert.deepEqual([passing.endsHere, passing.finished, passing.leavesAt], [undefined, undefined, undefined])
})
