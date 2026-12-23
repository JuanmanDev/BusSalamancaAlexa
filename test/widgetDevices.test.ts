/**
 * Which devices the widget is pushed to: installs, taps and devices found out later.
 *
 * The app's modules are imported after useFakes, which sets the services they read at load time.
 */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { DataStoreService } from '../src/services/DataStoreService.ts';
import type { MemoryStorage as Storage } from '../src/services/StorageService.ts';
import { envelope, intent, speechOf, startFakes, useFakes, type FakeWorld } from './fakes.ts';

const PACKAGE = 'BusSalamancaWidget';

describe('devices with the widget', () => {
    let world: FakeWorld;
    let storage: Storage;
    let MemoryStorage: typeof Storage;
    let WidgetRefresher: typeof import('../src/services/WidgetRefresher.ts').WidgetRefresher;
    let invoke: (body: unknown) => Promise<any>;
    const DEVICE = 'amzn1.ask.device.TEST';
    const USER = 'amzn1.ask.account.TEST';
    const tap = (stop: string) => envelope({ type: 'Alexa.Presentation.APL.UserEvent', arguments: ['widgetOpen', stop] }, { apl: true });
    const withPackage = (body: any) => {
        body.context['Alexa.DataStore.PackageManager'] = { installedPackages: [{ packageId: PACKAGE, version: '1.1.0' }] };
        return body;
    };

    before(async () => {
        world = await startFakes();
        useFakes(world);
        const { createSkill } = await import('../src/skill.ts');
        ({ MemoryStorage } = await import('../src/services/StorageService.ts'));
        ({ WidgetRefresher } = await import('../src/services/WidgetRefresher.ts'));
        invoke = (body) => createSkill(storage).invoke(body as any);
    });
    after(() => world.close());

    test('any request from a device with the widget registers it, once', async () => {
        storage = new MemoryStorage();
        await invoke(withPackage(envelope(intent('AMAZON.HelpIntent'))));
        assert.deepEqual((await storage.getWidgetDevices()).map(d => [d.deviceId, d.userId]), [[DEVICE, USER]]);
        await storage.setWidgetPushHash(DEVICE, 'pushed');
        await invoke(withPackage(envelope(intent('AMAZON.HelpIntent'))));
        assert.equal((await storage.getWidgetDevices())[0]!.lastPushHash, 'pushed', 'a known device is not pushed to again');
        await invoke(withPackage(envelope(intent('AMAZON.HelpIntent'), { userId: 'other' })));
        const [device] = await storage.getWidgetDevices();
        assert.deepEqual([device!.userId, device!.lastPushHash], ['other', undefined]);
    });

    test('a device without the widget is not registered', async () => {
        storage = new MemoryStorage();
        await invoke(envelope(intent('AMAZON.HelpIntent')));
        assert.deepEqual(await storage.getWidgetDevices(), []);
    });

    test('install, update and removal', async () => {
        storage = new MemoryStorage();
        const event = (name: string, extra: object) => withPackage(envelope({ type: `Alexa.DataStore.PackageManager.${name}`, ...extra }));
        await invoke(event('UsagesInstalled', { payload: { packageId: PACKAGE } }));
        await storage.setWidgetPushHash(DEVICE, 'pushed');
        await invoke(event('UpdateRequest', { packageId: PACKAGE, fromVersion: '1.1.0', toVersion: '1.2.0' }));
        assert.equal((await storage.getWidgetDevices())[0]!.lastPushHash, undefined, 'an updated widget gets a full push');
        await invoke(event('UsagesRemoved', { payload: { packageId: PACKAGE } }));
        assert.deepEqual(await storage.getWidgetDevices(), []);
    });

    test('a tap opens the stop shown, else the saved one, else asks; and registers the device', async () => {
        storage = new MemoryStorage();
        assert.match(speechOf(await invoke(tap('199'))), /^En Plaza Mayor, línea 2/);
        assert.equal((await storage.getWidgetDevices()).length, 1);
        const asks = await invoke(tap(''));
        assert.equal(asks.response.shouldEndSession, false);
        assert.ok(asks.response.reprompt);
        await storage.saveStop(USER, 199);
        assert.match(speechOf(await invoke(tap(''))), /^En Plaza Mayor, línea 2/);
    });

    test('a new device, or a new saved stop, is served at any hour; the rest wait for the service', async () => {
        storage = new MemoryStorage();
        await storage.saveStop(USER, 199);
        await storage.trackWidgetDevice(DEVICE, USER, PACKAGE);
        const pushed: any[] = [];
        const store = {
            putObject: async (ids: string[], object: any) => {
                pushed.push(object.content);
                return { ok: true, delivered: ids, permanentlyUnavailable: [] };
            },
        } as unknown as DataStoreService;
        process.env.WIDGET_ACTIVE_HOURS = '0-0'; // never in service
        try {
            const refresher = new WidgetRefresher(storage, store);
            await refresher.tick();
            assert.deepEqual([pushed.length, pushed[0].stopNumber], [1, '199']);
            assert.match(pushed[0].arrivals[0].color, /^#[0-9A-F]{6}$/i);
            await refresher.tick();
            assert.equal(pushed.length, 1);
            await storage.saveStop(USER, 41);
            await refresher.tick();
            assert.deepEqual([pushed.length, pushed[1].stopNumber], [2, '41']);
        } finally {
            delete process.env.WIDGET_ACTIVE_HOURS;
        }
    });
});
