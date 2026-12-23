/**
 * The Echo Show widget: the saved stop and another favourite, each bus with its minutes and the
 * clock time it is due.
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { widgetContent } from '../src/services/WidgetRefresher.ts';
import { WebApiClient } from '../src/services/WebApiClient.ts';
import { startFakes } from './fakes.ts';

// 14:00 in Salamanca (winter, UTC+1).
const NOW = Date.parse('2026-12-22T13:00:00Z');

const snapshots = new Map([
    [199, { address: 'C/mno. Miranda, 55', arrivals: [{ line: '9', minutes: 3 }, { line: '14', minutes: 12 }, { line: '92', minutes: 20 }] }],
    [41, { address: 'Avda. Mirat, 43', arrivals: [] }],
    [7, null],
]);

describe('widget content', () => {
    test('one stop: up to four buses, each with the time it is due', () => {
        const c = widgetContent([199], snapshots, NOW);
        assert.equal(c.status, 'ok');
        assert.equal(c.stopName, 'Camino Miranda, 55');
        assert.deepEqual(c.arrivals.map(a => [a.line, a.label, a.clock]), [['9', '3 min', '14:03'], ['14', '12 min', '14:12'], ['92', '20 min', '14:20']]);
        assert.equal(c.stops.length, 1);
    });

    test('two favourites: two buses each, and the old fields still describe the first stop', () => {
        const c = widgetContent([199, 41], snapshots, NOW);
        assert.equal(c.stopNumber, '199');
        assert.equal(c.arrivals.length, 3, 'an installed older widget keeps its full list');
        assert.deepEqual(c.stops.map(s => [s.stopNumber, s.status, s.arrivals.length]), [['199', 'ok', 2], ['41', 'no-arrivals', 0]]);
        assert.equal(c.stops[1]!.stopName, 'Avenida Mirat, 43');
    });

    test('an unreachable service is not shown as "no buses"', () => {
        const c = widgetContent([7], snapshots, NOW);
        assert.equal(c.status, 'unavailable');
    });

    test('no stop saved asks for one', () => {
        const c = widgetContent([], snapshots, NOW);
        assert.equal(c.status, 'no-stop');
        assert.deepEqual(c.stops, []);
    });

    test('the widget document switches views with display, never with when or data', () => {
        const raw = readFileSync(new URL('../skill-package/dataStorePackages/BusSalamancaWidget/documents/document.json', import.meta.url), 'utf8');
        const doc = JSON.parse(raw);
        const [single, multi, setup] = doc.mainTemplate.items[0].item.items.filter((i: any) => i.type === 'Container');
        assert.match(single.display, /w\.stops\.length > 1\) \? 'none'/);
        assert.match(multi.display, /w\.stops\.length > 1 \? 'normal'/);
        assert.match(setup.display, /w\.stopNumber == ''/);
        // `when` and `data` are evaluated once, when the widget is first drawn with the defaults.
        assert.doesNotMatch(raw, /"when":/);
        assert.doesNotMatch(raw, /"data":/);
        assert.match(raw, /w\.stops\[1\]\.arrivals\[1\]\.clock/);
    });
});

describe('ghost buses on the widget', () => {
    test('no "<1 min" and no clock time for an unconfirmed bus', () => {
        const ghosts = new Map([[300, { address: 'C/ Toro, 1', arrivals: [
            { line: '14', minutes: 0, status: 'doubtful' as const },
            { line: '3', minutes: 4, minutesLow: 3, minutesHigh: 6, status: 'lost' as const },
        ] }]]);
        const c = widgetContent([300], ghosts, NOW);
        assert.deepEqual(c.arrivals.map(a => [a.label, a.clock]), [['sin confirmar', ''], ['3 a 6 min', 'sin confirmar']]);
        // document.json highlights `minutes < 3` as about to arrive.
        assert.deepEqual(c.arrivals.map(x => x.minutes < 3), [false, false]);
    });
});

describe('ghost buses from the web API to the widget', () => {
    test('the snapshot keeps the status', async () => {
        const world = await startFakes();
        try {
            const snapshot = await new WebApiClient(world.webUrl).getSnapshot(300);
            const c = widgetContent([300], new Map([[300, { ...snapshot, address: 'C/ Toro, 1' }]]), NOW);
            assert.deepEqual(c.arrivals.map(a => a.label), ['sin confirmar', '3 a 6 min', '8 min']);
        } finally {
            await world.close();
        }
    });
});

const PACKAGE = 'BusSalamancaWidget';
const packageFile = (name: string) =>
    JSON.parse(readFileSync(new URL(`../skill-package/dataStorePackages/${PACKAGE}/${name}`, import.meta.url), 'utf8'));

describe('widget package', () => {
    test('asks Alexa to report installs and updates: without it no device is ever pushed to', () => {
        const { manifest } = packageFile('manifest.json');
        assert.equal(manifest.installStateChanges, 'INFORM');
        assert.equal(manifest.updateStateChanges, 'INFORM');
    });

    test('its pictures exist, with the preview at the size Amazon asks for', () => {
        const { metadata } = packageFile('manifest.json').publishingInformation.locales['es-ES'][0];
        const png = readFileSync(new URL(`../web/public${new URL(metadata.previews[0]).pathname}`, import.meta.url));
        assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [328, 552]);
        const image = JSON.stringify(packageFile('documents/document.json')).match(/"source":"(https:[^"]+)"/)![1]!;
        assert.ok(readFileSync(new URL(`../web/public${new URL(image).pathname}`, import.meta.url)).length > 0);
    });

    test('before the first push it does not claim that no stop is saved', () => {
        assert.doesNotMatch(packageFile('datasources/default.json').widgetDefaults.message, /guard/i);
    });
});
