import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { decodePlaces, searchPlaces, type PlaceStop, type RawPlace } from '../server/utils/placeSearch.ts'

// The committed street index and a snapshot of the real stop catalogue (22 Dec 2026).
const places = decodePlaces((JSON.parse(readFileSync(new URL('../server/assets/places.json', import.meta.url), 'utf8')) as { places: RawPlace[] }).places)
const stops: PlaceStop[] = (JSON.parse(readFileSync(new URL('./fixtures/stops.json', import.meta.url), 'utf8')) as any[])
  .map(s => ({ id: s.id, name: s.name, lat: s.latitude, lng: s.longitude, lines: s.lines }))

const firstNear = (q: string) => searchPlaces(q, places, stops).places[0]

test('a street with no stop answers with the stops nearest to it', () => {
  for (const q of ['calle pico jalama', 'pico jálama', 'la calle pico de jálama', 'Calle del Pico de Jálama']) {
    const result = searchPlaces(q, places, stops)
    assert.equal(result.stops.length, 0, q)
    const place = result.places[0]
    assert.ok(place, `no place for "${q}"`)
    assert.match(place.name, /Pico de Jálama/)
    assert.ok(place.stops.slice(0, 2).some(s => s.id === '199'), `${q}: ${JSON.stringify(place.stops)}`)
    assert.ok(place.stops[0]!.meters < 400, `${q}: ${place.stops[0]!.meters} m`)
  }
})

test('a street with stops lists them first, under any abbreviation', () => {
  for (const q of ['camino miranda', 'camino de miranda', 'c/no miranda', 'cmno miranda 55']) {
    const ids = searchPlaces(q, places, stops).stops.map(s => s.id)
    assert.deepEqual(ids.slice(0, 2).sort(), ['199', '200'], q)
  }
  assert.equal(searchPlaces('camino de miranda 55', places, stops).stops[0]!.id, '199')
  assert.equal(searchPlaces('camino de miranda 5', places, stops).stops[0]!.id, '200')
  assert.match(searchPlaces('juan pablo segundo', places, stops).stops[0]!.name, /Juan Pablo II/)
  assert.match(searchPlaces('avenida de los maristas', places, stops).stops[0]!.name, /Maristas/)
  assert.match(searchPlaces('plaza españa', places, stops).stops[0]!.name, /^Pza\. España/)
})

test('a neighbourhood is a place too', () => {
  const place = firstNear('zurguen')
  assert.ok(place)
  assert.match(place.name, /Zurgu[eé]n/)
})

test('nothing for gibberish or a too short query', () => {
  assert.deepEqual(searchPlaces('xqzw', places, stops), { stops: [], places: [], placesFirst: false })
  assert.deepEqual(searchPlaces('de', places, stops), { stops: [], places: [], placesFirst: false })
})

test('the kind of street said picks the place over a stop on a similar street', () => {
  const square = searchPlaces('plaza mayor', places, stops)
  assert.equal(square.stops.length, 0, JSON.stringify(square.stops))
  assert.equal(square.places[0]!.name, 'Plaza Mayor')
  assert.equal(square.placesFirst, true)

  const street = searchPlaces('gran via', places, stops)
  assert.equal(street.placesFirst, false)
  assert.match(street.stops[0]!.name, /Gran Vía/)
})

test('a bare name that fits several places equally returns them all, scored alike', () => {
  const result = searchPlaces('mayor', places, stops)
  const top = result.places.filter(p => p.score === result.places[0]!.score).map(p => p.name)
  assert.ok(top.includes('Plaza Mayor') && top.includes('Calle Mayor'), JSON.stringify(top))
})

test('OpenStreetMap\'s "Calle Camino de Miranda" is the catalogue\'s "C/mno. Miranda"', () => {
  const result = searchPlaces('calle camino de miranda', places, stops)
  assert.deepEqual(result.stops.slice(0, 2).map(s => s.id).sort(), ['199', '200'])
})
