import { test } from 'node:test'
import assert from 'node:assert/strict'
import { tripOf } from '../app/utils/vehicleTrip.ts'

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
