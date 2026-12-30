import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isHeadingTo, tripOf } from '../app/utils/vehicleTrip.ts'

// A street going east with stops a–d; the buses come back along the same street.
const lat = 40.96
const lng = (i: number) => -5.66 + i * 0.002
const street = (from: number, to: number) => Array.from({ length: Math.abs(to - from) + 1 }, (_, i) => ({ lat, lng: lng(from + Math.sign(to - from) * i) }))
const shape = (id: string, from: number, to: number, stops: string[]) => ({ id, points: street(from, to), stops, at: stops.map((_, i) => i) })

const SHAPES = [
    shape('11', 0, 3, ['a', 'b', 'c', 'd']),
    shape('22', 3, 0, ['d2', 'c2', 'b2', 'a2']),
    shape('41', 0, 2, ['a', 'b', 'c']),
]
const NAMES = [
    { id: '11', name: 'Alfa (1) &gt; Delta (4)' },
    { id: '22', name: 'Delta (4) &gt; Alfa (1)' },
    { id: '41', name: 'Alfa (1) &gt; Charlie (3)' },
]
const bus = (at: number, bearing?: number, off = 0) => ({ lat: lat + off, lng: lng(at), bearing })

test('the heading tells the two ways of a street apart', () => {
    assert.equal(tripOf(SHAPES, NAMES, bus(2.5, 90))?.destination, 'Delta')
    const back = tripOf(SHAPES, NAMES, bus(2.5, 262))
    assert.equal(back?.destination, 'Alfa')
    assert.deepEqual(back?.points, SHAPES[1]!.points)
})

test('while a trip that stops short is still possible, both ends are named', () => {
    assert.equal(tripOf(SHAPES, NAMES, bus(0.5, 90))?.destination, 'Charlie - Delta')
})

test('without a heading (the server sends 0) both ways are possible: no destination is named', () => {
    assert.equal(tripOf(SHAPES, NAMES, bus(2.5, 0))?.destination, '')
    assert.equal(tripOf(SHAPES, NAMES, bus(2.5))?.destination, '')
})

test('a bus off its line, or going across it, has no known trip', () => {
    assert.equal(tripOf(SHAPES, NAMES, bus(1.5, 90, 0.002)), null)
    assert.equal(tripOf(SHAPES, NAMES, bus(1.5, 360)), null)
    assert.equal(tripOf(undefined, NAMES, bus(1.5, 90)), null)
})

// Line 13 as it is: stop 155 on the way out, 156 across the street on the way back.
const direction = (id: string, stops: string) => ({ id, name: id, stops: stops.split(' ').map((stop, order) => ({ id: stop, order })) })
const THIRTEEN = {
    id: '13', name: '13', directions: [
        direction('11', '251 252 253 315 254 255 256 257 258 48 41 42 103 154 155 244 289 77 332 79'),
        direction('22', '79 331 89 290 157 156 245 224 33 34 259 260 261 180 262 316 263 264 210 251'),
        direction('31', '103 154 155 244 289 77 332 79'),
    ],
}
const on = (id: string, from: string, to: string, done = 0.5) => ({ direction: id, from, to, done })

test('a bus is heading to the stops still ahead on its trip', () => {
    assert.equal(isHeadingTo('155', THIRTEEN, on('11', '42', '103')), true)
    assert.equal(isHeadingTo('155', THIRTEEN, on('31', '154', '155', 1)), true)
    assert.equal(isHeadingTo('155', THIRTEEN, on('11', '155', '244', 0)), true, 'standing at it')
    assert.equal(isHeadingTo('155', THIRTEEN, on('11', '155', '244')), false, 'just gone')
})

test('one going the other way is not, though it will come back', () => {
    assert.equal(isHeadingTo('155', THIRTEEN, on('22', '157', '156')), false)
    assert.equal(isHeadingTo('155', THIRTEEN, on('22', '210', '251')), false)
})

test('waiting at the end of the line, what counts is the next trip', () => {
    assert.equal(isHeadingTo('155', THIRTEEN, on('22', '210', '251', 1)), true)
    assert.equal(isHeadingTo('155', THIRTEEN, on('11', '332', '79', 1)), false)
    const elsewhere = { ...THIRTEEN, directions: [THIRTEEN.directions[0]!, direction('22', '80 156 252')] }
    assert.equal(isHeadingTo('155', elsewhere, on('22', '156', '252', 1)), null)
})

test('a line that does not call there never is; without its trip, nothing is said', () => {
    assert.equal(isHeadingTo('999', THIRTEEN, null), false)
    assert.equal(isHeadingTo('155', THIRTEEN, null), null)
    assert.equal(isHeadingTo('155', THIRTEEN, on('77', '154', '155')), null)
    assert.equal(isHeadingTo('155', undefined, on('11', '42', '103')), null)
})
