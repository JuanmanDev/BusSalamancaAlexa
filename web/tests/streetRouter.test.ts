import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createStreetRouter } from '../server/utils/streetRouter.ts'

const read = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'))
const metres = (a: { lat: number, lng: number }, b: { lat: number, lng: number }) =>
    Math.hypot((a.lat - b.lat) * 111_320, (a.lng - b.lng) * 111_320 * Math.cos(40.96 * Math.PI / 180))
const length = (points: { lat: number, lng: number }[]) => points.slice(1).reduce((sum, p, i) => sum + metres(points[i]!, p), 0)

/** A dual carriageway going north (east side) and south (west side), joined far to the north. */
function dualCarriageway() {
    const at = (x: number, y: number) => [4096000 + Math.round(y / 1.1132), -566000 + Math.round(x / 0.8406)]
    const nodes = [at(0, 0), at(0, 400), at(0, 800), at(-12, 800), at(-12, 400), at(-12, 0), at(200, 400)].flat()
    const ways = [[100, 1, 0, 1, 2], [100, 1, 2, 3], [100, 1, 3, 4, 5], [100, 3, 1, 6], [100, 3, 2, 6]]
    const point = (x: number, y: number) => ({ lat: 40.96 + y / 111_320, lng: -5.66 + x / 84_060 })
    return { data: { nodes, ways, turns: [] as number[][] }, point }
}

test('a stop drawn closer to the other carriageway does not send the bus round the block', () => {
    const { data, point } = dualCarriageway()
    const route = createStreetRouter(data)
    const { points, straightLegs } = route([point(3, 50), point(-8, 200), point(3, 350)])
    assert.equal(straightLegs, 0)
    assert.ok(length(points) < 320, `${length(points)} m`)
})

test('one-way streets and turn rules are respected', () => {
    const { data, point } = dualCarriageway()
    const back = createStreetRouter(data)([point(40, 350), point(-50, 50)])
    assert.ok(length(back.points) > 1000, 'the way back goes up to the turn')
    const turn = [point(3, 200), point(196, 400)]
    const free = createStreetRouter(data)(turn)
    const barred = createStreetRouter({ ...data, turns: [[0, 1, 3, 0]] })(turn)
    assert.ok(length(barred.points) > length(free.points), 'a barred turn is avoided')
})

test('a leg off the street network is drawn straight and the rest is not', () => {
    const { data, point } = dualCarriageway()
    const { points, at, straightLegs } = createStreetRouter(data)([point(3, 50), point(3, 350), point(3000, 3000)])
    assert.equal(straightLegs, 1)
    assert.equal(at.length, 3)
    assert.ok(metres(points[at[2]!]!, point(3000, 3000)) < 2)
})

test('the real lines go from stop to stop without detours', () => {
    const route = createStreetRouter(read('../server/assets/streets.json'))
    for (const { line, direction, stops } of read('./fixtures/line-directions.json')) {
        const places = stops.map(([, lat, lng]: [string, number, number]) => ({ lat, lng }))
        const { points, at, straightLegs } = route(places)
        const ratio = length(points) / length(places)
        assert.equal(straightLegs, 0, `line ${line}/${direction}`)
        assert.ok(ratio < 1.45, `line ${line}/${direction} is ${ratio.toFixed(2)} times the distance between its stops`)
        at.forEach((index, i) => {
            assert.ok(metres(points[index]!, places[i]) < 50, `line ${line}/${direction} passes by stop ${stops[i][0]}`)
            assert.ok(i === 0 || index >= at[i - 1]!)
        })
        // From Reyes de España 32 to Saavedra y Fajardo 18 line 9 used to be drawn 2.2 km round.
        const leg = stops.findIndex(([id]: [string]) => id === '6')
        if (line === '9' && leg >= 0 && stops[leg + 1]?.[0] === '144') {
            assert.ok(length(points.slice(at[leg], at[leg + 1]! + 1)) < 1200)
        }
    }
})

test('a stop far from any street is reached by the nearest one, not by a straight line across town (line 699, Eco-Raya)', () => {
    const route = createStreetRouter(read('../server/assets/streets.json'))
    const avenue = { lat: 40.9730323, lng: -5.6699984 }
    const plant = { lat: 40.9508743, lng: -5.7273392 }
    for (const stops of [[avenue, plant], [plant, avenue]]) {
        const { points, at, straightLegs } = route(stops)
        assert.equal(straightLegs, 0)
        const longest = Math.max(...points.slice(1).map((p, i) => metres(points[i]!, p)))
        assert.ok(longest < 800, `${longest} m in one straight piece`)
        assert.ok(metres(points[at[stops.indexOf(plant)]!]!, plant) < 2)
    }
})
