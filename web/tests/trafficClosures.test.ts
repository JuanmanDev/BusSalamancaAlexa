import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isActiveOn, parseClosures, runsAlong, stopsNearClosure } from '../server/utils/closureGeometry.ts'

// The shape the City of Salamanca publishes (cortes_trafico.geojson).
const GEOJSON = {
    type: 'FeatureCollection',
    features: [
        { type: 'Feature', properties: { ID: '1', Name: 'C. Diego Losada', fecha_inicio: '30/11/2026', fecha_fin: '30/12/2026' },
            geometry: { type: 'LineString', coordinates: [[-5.6495729, 40.9750168, 0.0], [-5.6495009, 40.974919, 0.0]] } },
        { type: 'Feature', properties: { ID: '4', Name: 'EMPEDRADA', fecha_inicio: '21/12/2026', fecha_fin: '22/12/2026' },
            geometry: { type: 'LineString', coordinates: [[-5.6708432, 40.9625425, 0], [-5.6716341, 40.9622462, 0]] } },
        { type: 'Feature', properties: { ID: '9', Name: 'Sin fechas', fecha_inicio: '', fecha_fin: '' },
            geometry: { type: 'LineString', coordinates: [[-5.66, 40.96, 0], [-5.661, 40.961, 0]] } },
    ],
}

test('parses the city\'s file, skipping closures without dates', () => {
    const closures = parseClosures(GEOJSON)
    assert.equal(closures.length, 2)
    assert.deepEqual(closures[0], {
        id: 'c-diego-losada-2026-11-30', street: 'C. Diego Losada', from: '2026-11-30', to: '2026-12-30',
        path: [[-5.6495729, 40.9750168], [-5.6495009, 40.974919]],
        parts: [[[-5.6495729, 40.9750168], [-5.6495009, 40.974919]]],
    })
    assert.deepEqual(parseClosures(null), [])
})

test('a closure keeps its id when the city numbers its file again', () => {
    const [first, second] = GEOJSON.features
    const alone = parseClosures({ features: [{ ...second, properties: { ...second!.properties, ID: '1' } }] })
    assert.equal(alone[0]!.id, parseClosures(GEOJSON)[1]!.id)
    assert.equal(new Set(parseClosures({ features: [first, first, first] }).map(c => c.id)).size, 3)
})

test('active from its first to its last day, both included', () => {
    const [, empedrada] = parseClosures(GEOJSON)
    assert.equal(isActiveOn(empedrada!, '2026-12-20'), false)
    assert.equal(isActiveOn(empedrada!, '2026-12-21'), true)
    assert.equal(isActiveOn(empedrada!, '2026-12-22'), true)
    assert.equal(isActiveOn(empedrada!, '2026-12-23'), false)
})

// A street running east-west at latitude 40.9600, about 250 m long.
const closure = { id: 'x', street: 'Calle', from: '2026-12-01', to: '2026-12-31', path: [[-5.6700, 40.9600], [-5.6670, 40.9600]] as [number, number][] }

test('a closure on the street the bus takes is on its route', () => {
    // Stops on the same street, a few metres off its centre line.
    const route = [[-5.6720, 40.96005], [-5.6685, 40.96004], [-5.6650, 40.96003]] as [number, number][]
    assert.equal(runsAlong(closure, [route]), true)
})

test('a side street that only touches the route is not', () => {
    // The route crosses the closed street's east end going north-south.
    const route = [[-5.6670, 40.9580], [-5.6670, 40.9620]] as [number, number][]
    assert.equal(runsAlong(closure, [route]), false)
})

test('a parallel street one block away is not', () => {
    const route = [[-5.6720, 40.9606], [-5.6650, 40.9606]] as [number, number][] // ~65 m north
    assert.equal(runsAlong(closure, [route]), false)
})

test('either direction of the line counts', () => {
    const away = [[-5.6720, 40.9650], [-5.6650, 40.9650]] as [number, number][]
    const along = [[-5.6650, 40.96003], [-5.6720, 40.96005]] as [number, number][]
    assert.equal(runsAlong(closure, [away, along]), true)
    assert.equal(runsAlong(closure, []), false)
})

test('stops within 40 m of the closure are the affected ones', () => {
    const stops = [
        { id: 'on', point: [-5.6685, 40.96005] as [number, number] },   // ~5 m off the street
        { id: 'end', point: [-5.6665, 40.9600] as [number, number] },    // ~40 m past its end
        { id: 'far', point: [-5.6685, 40.9620] as [number, number] },    // ~220 m north
    ]
    assert.deepEqual(stopsNearClosure(closure, stops), ['on'])
    assert.deepEqual(stopsNearClosure(closure, []), [])
})
