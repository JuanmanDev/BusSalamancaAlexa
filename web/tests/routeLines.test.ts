import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mainDirections, linesBetween, rideShape } from '../app/utils/routeLines.ts'

const line = (id: string, ...directions: string[][]) => ({
    id, name: id, directions: directions.map((stops, i) => ({ id: String(i), name: '', stops: stops.map(s => ({ id: s })) })),
}) as any

const LINES = [
    line('1', ['a', 'b', 'c', 'd'], ['d', 'c', 'b', 'a']),
    line('2', ['x', 'a', 'd']),
    line('3', ['d', 'a']),
    line('4', ['a', 'p', 'q', 'r', 's', 't', 'u', 'd']),
    line('27', ['a', 'c', 'd']),
]

test('a line serves a leg only when it calls at both stops in that order, in one direction', () => {
    assert.deepEqual(linesBetween(LINES, 'a', 'd'), [{ id: '2', stops: 1 }, { id: '27', stops: 2 }, { id: '1', stops: 3 }])
    assert.deepEqual(linesBetween(LINES, 'd', 'a').map(l => l.id), ['3', '1'])
    assert.deepEqual(linesBetween(LINES, 'x', 'c'), [])
})

test('lines with no bus on the street are left out, unless nothing is known', () => {
    assert.deepEqual(linesBetween(LINES, 'a', 'd', new Set(['1', '2'])).map(l => l.id), ['2', '1'])
    assert.equal(linesBetween(LINES, 'a', 'd', new Set()).length, 3)
})

test('on a loop that calls twice at a stop, the shorter ride counts', () => {
    assert.deepEqual(linesBetween([line('9', ['a', 'b', 'c', 'a', 'd'])], 'a', 'd'), [{ id: '9', stops: 1 }])
})

test('the ride is cut from the shape between its stops', () => {
    const points = [0, 1, 2, 3, 4].map(n => ({ lat: n, lng: 0 }))
    const shapes = [{ points, stops: ['a', 'b', 'c'], at: [0, 2, 4] }]
    assert.deepEqual(rideShape(shapes, 'b', 'c'), points.slice(2))
    assert.equal(rideShape(shapes, 'c', 'a'), null)
    assert.equal(rideShape(undefined, 'a', 'b'), null)
})

test('a line lists its longest direction, and others only when they add stops', () => {
    const direction = (id: string, ...stops: string[]) => ({ id, stops: stops.map(stop => ({ id: stop })) })
    const listed = mainDirections([direction('short', 'b', 'c'), direction('out', 'a', 'b', 'c', 'd'), direction('back', 'd', 'e', 'a')])
    assert.deepEqual(listed.map(d => d.id), ['out', 'back'])
})
