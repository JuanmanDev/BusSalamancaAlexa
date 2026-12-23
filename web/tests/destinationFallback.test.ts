import { test } from 'node:test'
import assert from 'node:assert/strict'
import { decodeEntities, directionEnd } from '../app/utils/directionNames.ts'
import { fallbackDestination } from '../server/utils/destinationFallback.ts'

const stops = (...ids: number[]) => ids.map((id, i) => ({ id: String(id), order: i + 1 }))

// Line 5 as the catalogue publishes it (names with HTML entities), abridged to the stops that matter.
const LINE_5 = [
    { name: 'Ciudad Jardín (129) &gt; Los Alcaldes (206)', stops: stops(129, 40, 298) },
    { name: 'Los Alcaldes (206) &gt; Ciudad Jardín (129)', stops: stops(298, 39, 129) },
    { name: 'Hospitales (36) &gt; Los Alcaldes (206)', stops: stops(36, 298) },
    { name: 'Ciudad Jardín (129) &gt; Hospitales (36)', stops: stops(129, 36) },
    { name: 'Hospitales (39) &gt; Ciudad Jardín (129)', stops: stops(39, 129) },
    { name: 'Los Alcaldes (298) &gt; Hospitales (39)', stops: stops(298, 39) },
]

test('decodes the entities of catalogue names', () => {
    assert.equal(decodeEntities('A &gt; B'), 'A > B')
    assert.equal(decodeEntities('A &amp;gt; B'), 'A > B')
    assert.equal(decodeEntities('Ca&#241;ada &amp; Co'), 'Cañada & Co')
    assert.equal(decodeEntities('&unknown;'), '&unknown;')
})

test('the end of a direction, without the stop id', () => {
    assert.equal(directionEnd('Los Alcaldes (298) &gt; Hospitales (39)'), 'Hospitales')
    assert.equal(directionEnd('Zurguén (196) > Capuchinos (317)'), 'Capuchinos')
    assert.equal(directionEnd('Sin flecha'), '')
    assert.equal(directionEnd(undefined), '')
})

test('line 5 at stop 39: the directions that end there do not count', () => {
    // 62 ends at 39 (would be "Hospitales"); 52 and 22 leave it towards Ciudad Jardín.
    assert.deepEqual(fallbackDestination(LINE_5, '39'), { destination: 'Ciudad Jardín', terminus: false })
})

test('a stop where every direction ends is a terminus', () => {
    const ends = [{ name: 'A (1) &gt; B (2)', stops: stops(1, 2) }, { name: 'C (3) &gt; B (2)', stops: stops(3, 2) }]
    assert.deepEqual(fallbackDestination(ends, '2'), { destination: '', terminus: true })
})

test('different destinations from one stop are not guessed', () => {
    assert.deepEqual(fallbackDestination(LINE_5, '129'), { destination: '', terminus: false })
    // 129 starts a direction to Los Alcaldes and another to Hospitales.
})

test('a line the catalogue does not know says nothing', () => {
    assert.deepEqual(fallbackDestination(undefined, '39'), { destination: '', terminus: false })
    assert.deepEqual(fallbackDestination([], '39'), { destination: '', terminus: false })
})

test('trips that stop short on the same way: every end, nearest first', () => {
    const line = [
        { name: 'Ciudad Jardín (129) &gt; Los Alcaldes (206)', stops: stops(129, 35, 36, 298, 206) },
        { name: 'Ciudad Jardín (129) &gt; Hospitales (36)', stops: stops(129, 35, 36) },
    ]
    assert.deepEqual(fallbackDestination(line, '35'), { destination: 'Hospitales - Los Alcaldes', terminus: false })
    assert.deepEqual(fallbackDestination(line, '36'), { destination: 'Los Alcaldes', terminus: false })
})
