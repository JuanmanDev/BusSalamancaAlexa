import { test } from 'node:test'
import assert from 'node:assert/strict'
import { gapOf, placeOnStrip, spread } from '../app/utils/lineStrip.ts'

const LINES = [{ id: '11', stops: ['a', 'b', 'c', 'd'] }, { id: '22', stops: ['d', 'c', 'b', 'a'] }]
const trip = (direction: string, from: string, to: string, done = 0.5) => ({ direction, from, to, done })

test('a bus goes between its two stops, in its own direction', () => {
    assert.deepEqual(placeOnStrip(LINES, trip('22', 'c', 'b')), { direction: 1, leg: 1, done: 0.5 })
    const twice = [{ id: '1', stops: ['a', 'b'] }, { id: '2', stops: ['a', 'b'] }]
    assert.equal(placeOnStrip(twice, trip('2', 'a', 'b'))!.direction, 1)
})

test('a variant that is not listed is placed by its pair of stops, also when it skips some', () => {
    assert.deepEqual(placeOnStrip(LINES, trip('41', 'a', 'b', 0.25)), { direction: 0, leg: 0, done: 0.25 })
    assert.deepEqual(placeOnStrip(LINES, trip('41', 'a', 'c', 0.75)), { direction: 0, leg: 1, done: 0.5 })
    assert.equal(placeOnStrip(LINES, trip('41', 'a', 'x')), null)
    assert.equal(placeOnStrip(LINES, undefined), null)
})

test('at a stop, it is still on the leg that ends there', () => {
    const { leg, done } = placeOnStrip(LINES, trip('11', 'c', 'd', 1))!
    assert.equal(leg, 2)
    assert.ok(done > 0.99 && done < 1)
})

test('stops are apart by time, within what can be read', () => {
    assert.ok(gapOf(200) > gapOf(120))
    assert.equal(gapOf(5), gapOf(20))
    assert.equal(gapOf(900), gapOf(600))
})

test('labels of buses close together do not cover each other', () => {
    assert.deepEqual(spread([0, 10, 200, 230], 44), [0, 44, 200, 244])
})
