/**
 * "Paradas cercanas" on an Echo, which has no GPS: the stops on the street of the address set for
 * the device in the Alexa app, matched against stop names without any geocoding service.
 */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { envelope, intent, speechOf, startFakes, useFakes, type FakeWorld } from './fakes.ts';
import { houseNumber, isSalamancaPostcode, stopsOnStreet, streetCore } from '../src/utils/addressStops.ts';

// Names as the real catalogue writes them.
const CATALOGUE = [
    { id: '222', name: 'C/ Gran Vía, 38', lines: ['1'] },
    { id: '223', name: 'C/ Gran Vía, 5', lines: ['1'] },
    { id: '41', name: 'Avda. Mirat, 43', lines: ['2'] },
    { id: '100', name: 'Avda. De Los Maristas, 1', lines: ['4'] },
    { id: '103', name: 'Pº. Canalejas, 12', lines: ['3'] },
    { id: '199', name: 'C/mno. Miranda, 55', lines: ['9'] },
    { id: '1', name: 'Pº. Los Madroños, s/n', lines: ['7'] },
    { id: '133', name: 'C/ Mayor de Chamberí, 46', lines: ['5'] },
];

describe('matching an address to stop names', () => {
    test('street types, articles and numbers are ignored', () => {
        assert.equal(streetCore('C/ Gran Vía, 38'), 'gran via');
        assert.equal(streetCore('Calle Gran Vía 40, 3ºB'), 'gran via');
        assert.equal(streetCore('Avda. De Los Maristas, 1'), 'maristas');
        assert.equal(streetCore('Avenida de los Maristas 7'), 'maristas');
        assert.equal(streetCore('Pº. Canalejas, 12'), 'canalejas');
        assert.equal(streetCore('Paseo de Canalejas, 30'), 'canalejas');
    });

    test('house numbers', () => {
        assert.equal(houseNumber('Calle Gran Vía 40, 3ºB'), 40);
        assert.equal(houseNumber('C/ Gran Vía, 38'), 38);
        assert.equal(houseNumber('Pº. Los Madroños, s/n'), null);
    });

    test('stops on the street, closest house number first', () => {
        const found = stopsOnStreet(CATALOGUE as any, 'Calle Gran Vía 40, 3ºB', 3);
        assert.deepEqual(found.map(f => f.stop.id), ['222', '223']);
        assert.deepEqual(stopsOnStreet(CATALOGUE as any, 'Paseo de Canalejas 30', 3).map(f => f.stop.id), ['103']);
        assert.deepEqual(stopsOnStreet(CATALOGUE as any, 'Avenida de los Maristas 7', 3).map(f => f.stop.id), ['100']);
    });

    test('OpenStreetMap and the catalogue name the same camino differently', () => {
        // The Alexa app writes the address as OpenStreetMap does; the catalogue says "C/mno.".
        assert.deepEqual(stopsOnStreet(CATALOGUE as any, 'Calle Camino de Miranda 55', 3).map(f => f.stop.id), ['199']);
        assert.deepEqual(stopsOnStreet(CATALOGUE as any, 'Camino de Miranda, 50', 3).map(f => f.stop.id), ['199']);
    });

    test('a street is not another street that starts the same', () => {
        assert.deepEqual(stopsOnStreet(CATALOGUE as any, 'Calle Mayor 5', 3), []);
    });

    test('no match for a street without stops, nor for a too-short name', () => {
        assert.equal(stopsOnStreet(CATALOGUE as any, 'Calle Toro 12', 3).length, 0);
        assert.equal(stopsOnStreet(CATALOGUE as any, 'C/ 5', 3).length, 0);
    });

    test('Salamanca city postcodes', () => {
        assert.equal(isSalamancaPostcode('37007'), true);
        assert.equal(isSalamancaPostcode('37900'), false);
        assert.equal(isSalamancaPostcode(undefined), false);
    });
});

describe('"paradas cercanas" on an Echo with no GPS', () => {
    let world: FakeWorld;
    let invoke: (body: unknown) => Promise<any>;

    before(async () => {
        world = await startFakes();
        useFakes(world);
        process.env.ALEXA_ADDRESS_PERMISSION = '1';
        const { createSkill } = await import('../src/skill.ts');
        const { MemoryStorage } = await import('../src/services/StorageService.ts');
        const skill = createSkill(new MemoryStorage());
        invoke = (body) => skill.invoke(body as any);
    });

    after(async () => {
        world.web.address = undefined;
        await world.close();
    });

    test('uses the device address and names the stop on that street', async () => {
        world.web.address = { addressLine1: 'Calle Gran Vía 12', city: 'Salamanca', postalCode: '37001', countryCode: 'ES' };
        const out = await invoke(envelope(intent('NearbyStopsIntent'), { api: world.webUrl }));
        assert.match(speechOf(out), /En tu calle está la parada 41, Gran Vía/);
        assert.equal(out.response.shouldEndSession, false);
    });

    test('a street with no stops says so and offers another street', async () => {
        world.web.address = { addressLine1: 'Calle Toro 12', city: 'Salamanca', postalCode: '37002' };
        const out = await invoke(envelope(intent('NearbyStopsIntent'), { api: world.webUrl }));
        assert.match(speechOf(out), /No encuentro paradas en tu calle, Calle Toro/);
    });

    test('an address outside the city is not matched against city stops', async () => {
        world.web.address = { addressLine1: 'Calle Gran Vía 3', city: 'Madrid', postalCode: '28013' };
        const out = await invoke(envelope(intent('NearbyStopsIntent'), { api: world.webUrl }));
        assert.match(speechOf(out), /no está en Salamanca capital/);
    });

    test('without the address permission it asks for it, plus location', async () => {
        world.web.address = 'denied';
        const out = await invoke(envelope(intent('NearbyStopsIntent'), { api: world.webUrl }));
        assert.match(speechOf(out), /No tengo permiso/);
        assert.equal(out.response.card?.type, 'AskForPermissionsConsent');
        assert.deepEqual(out.response.card?.permissions, ['read::alexa:device:all:address', 'alexa::devices:all:geolocation:read']);
    });

    test('GPS coordinates still win when the device has them', async () => {
        world.web.address = { addressLine1: 'Calle Toro 12', city: 'Salamanca', postalCode: '37002' };
        const out = await invoke(envelope(intent('NearbyStopsIntent'), { api: world.webUrl, geo: { lat: 40.9651, lng: -5.6641 } }));
        assert.match(speechOf(out), /la 199, Plaza Mayor, a \d+ metros/);
    });
});
