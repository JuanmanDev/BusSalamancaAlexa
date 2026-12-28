/**
 * The live map on the Echo Show: which devices get it, what the first screen carries, and how
 * the refresh loop moves the buses (slide, appear, leave) and stops itself.
 */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { envelope, intent, speechOf, startFakes, useFakes, type FakeWorld } from './fakes.ts';
import {
    MAP_TICK, MAX_TICKS, initialSlots, mapFromTick, mapScreen, mapStore, panelRows, salamancaOffset, updateSlots, type Slot,
} from '../src/utils/MapAPL.ts';

let world: FakeWorld;
let invoke: (body: unknown) => Promise<any>;

/** Echo Show 8 (1280×800 px at 160 dpi) and an Echo Spot. */
const SHOW_8 = { pixelWidth: 1280, pixelHeight: 800, dpi: 160 };
const SPOT = { pixelWidth: 480, pixelHeight: 480, dpi: 160, shape: 'ROUND' };

before(async () => {
    world = await startFakes();
    useFakes(world);
    const { createSkill } = await import('../src/skill.ts');
    const { MemoryStorage } = await import('../src/services/StorageService.ts');
    const skill = createSkill(new MemoryStorage());
    invoke = (body) => skill.invoke(body as any);
});

after(async () => {
    await world.close();
});

/** A tick as the document sends it. `newSession`: Alexa renewed the session in between. */
function tick(args: unknown[], newSession = false) {
    return envelope({ type: 'Alexa.Presentation.APL.UserEvent', token: 'BusSalamancaMap', arguments: args }, { apl: true, viewport: SHOW_8, newSession });
}

/** The arguments of the first tick, as written in the document. */
function firstTick(out: any): unknown[] {
    return out.response.directives[0].document.onMount[0].arguments;
}

describe('which screens get a map', () => {
    test('a rectangular Echo Show does, in dp', () => {
        const env = envelope(intent('ShowMapIntent'), { apl: true, viewport: { pixelWidth: 1920, pixelHeight: 1200, dpi: 240 } });
        assert.deepEqual(mapScreen(env), { width: 1280, height: 800 });
    });

    test('a round Echo Spot, a speaker or a screen without APL do not', () => {
        assert.equal(mapScreen(envelope(intent('ShowMapIntent'), { apl: true, viewport: SPOT })), null);
        assert.equal(mapScreen(envelope(intent('ShowMapIntent'))), null);
        assert.equal(mapScreen(envelope(intent('ShowMapIntent'), { viewport: SHOW_8 })), null);
    });

    test('the side panel fits the rows it promises', () => {
        assert.equal(panelRows(480), 4);
        assert.equal(panelRows(800), 6);
    });
});

describe('the clock', () => {
    const CLOCK = `\${Time.format('HH:mm:ss', utcTime + ${salamancaOffset()})}`;

    test('Salamanca is one hour ahead of UTC in winter and two in summer', () => {
        assert.equal(salamancaOffset(new Date('2026-12-28T16:37:00Z')), 3_600_000);
        assert.equal(salamancaOffset(new Date('2026-07-01T23:30:00Z')), 7_200_000);
    });

    test('every screen shows the time with seconds, worked out by the device', async () => {
        const screens: [string, unknown, object][] = [
            ['stop', intent('CheckAnyStopIntent', { stopNumber: '199' }), SHOW_8],
            ['stop, round', intent('CheckAnyStopIntent', { stopNumber: '199' }), SPOT],
            ['city', intent('ShowMapIntent'), SHOW_8],
            ['help', intent('AMAZON.HelpIntent'), SHOW_8],
            ['stops of a street', intent('SearchStreetIntent', { street: 'Gran Vía' }), SHOW_8],
        ];
        for (const [name, request, viewport] of screens) {
            const out = await invoke(envelope(request as any, { apl: true, viewport } as any));
            const shown = out.response.directives.find((d: any) => d.type === 'Alexa.Presentation.APL.RenderDocument');
            assert.ok(JSON.stringify(shown.document).includes(JSON.stringify(CLOCK)), name);
        }
    });
});

describe('stop view', () => {
    test('arrivals beside the map; the session stays open with no microphone', async () => {
        const out = await invoke(envelope(intent('CheckAnyStopIntent', { stopNumber: '199' }), { apl: true, viewport: SHOW_8 }));
        assert.ok(speechOf(out).startsWith('Parada 199, Plaza Mayor.'));
        assert.equal(out.response.shouldEndSession, undefined, 'open, so the map keeps refreshing');
        assert.equal(out.response.reprompt, undefined, 'and no microphone');
        const directive = out.response.directives[0];
        assert.equal(directive.type, 'Alexa.Presentation.APL.RenderDocument');
        assert.equal(directive.token, 'BusSalamancaMap');
        const doc = JSON.stringify(directive.document);
        assert.ok(doc.includes('https://bussalamanca.juanman.tech/api/alexa/map.jpg?'), 'picture from the public site');
        assert.ok(doc.includes('Plaza Mayor') && doc.includes('5 a 9 min'), 'the panel shows what is said');
        assert.ok(doc.includes('"w=768') || doc.includes('w=768'), 'map is 60% of 1280 dp');
        assert.equal(directive.datasources.mapData.slots.length, 24);
        assert.equal(directive.datasources.mapData.slots[0].l, '4');
        const [name, gen, config] = firstTick(out);
        assert.equal(name, MAP_TICK);
        const map = mapStore.get(String(gen))!;
        assert.equal(map.kind, 'stop');
        assert.equal(map.stop, 199);
        assert.equal(map.slots[0]![0], '101');
        // The tick carries enough to rebuild the map without any session.
        const rebuilt = mapFromTick(String(gen), config)!;
        assert.deepEqual([rebuilt.kind, rebuilt.stop, rebuilt.rows, rebuilt.pool, rebuilt.lines], ['stop', 199, 6, 24, ['2', '4']]);
        assert.deepEqual(rebuilt.frame, map.frame);
    });

    test('without a usable screen the classic card is kept', async () => {
        const out = await invoke(envelope(intent('CheckAnyStopIntent', { stopNumber: '199' }), { apl: true, viewport: SPOT }));
        assert.equal(out.response.shouldEndSession, true);
        assert.ok(!JSON.stringify(out.response.directives).includes('map.jpg'));
    });

    test('if the map does not come, the arrivals still do, on the classic card', async () => {
        world.web.mapBroken = true;
        try {
            const out = await invoke(envelope(intent('CheckAnyStopIntent', { stopNumber: '199' }), { apl: true, viewport: SHOW_8 }));
            assert.ok(speechOf(out).startsWith('Parada 199, Plaza Mayor.'));
            assert.equal(out.response.shouldEndSession, true);
            assert.equal(out.response.directives[0].token, 'BusSalamancaToken');
        } finally {
            world.web.mapBroken = false;
        }
    });
});

describe('city and line maps', () => {
    test('"muéstrame el mapa" fills the screen and counts the buses', async () => {
        const out = await invoke(envelope(intent('ShowMapIntent'), { apl: true, viewport: SHOW_8 }));
        assert.equal(speechOf(out), 'Este es el mapa de los autobuses en directo. Ahora hay 2 autobuses circulando.');
        assert.equal(out.response.shouldEndSession, undefined);
        const doc = JSON.stringify(out.response.directives[0].document);
        assert.ok(doc.includes('Toda la red de Salamanca') && doc.includes('2 autobuses circulando'));
        assert.ok(doc.includes('w=1280&h=800'));
    });

    test('a line, said in words', async () => {
        const out = await invoke(envelope(intent('ShowMapIntent', { lineNumber: 'cuatro' }), { apl: true, viewport: SHOW_8 }));
        assert.match(speechOf(out), /^Este es el recorrido de la línea 4\./);
        assert.deepEqual(mapStore.get(String(firstTick(out)[1]))!.lines, ['4']);
    });

    test('a line that does not exist', async () => {
        const out = await invoke(envelope(intent('ShowMapIntent', { lineNumber: '77' }), { apl: true, viewport: SHOW_8 }));
        assert.equal(speechOf(out), 'No encuentro la línea 77 en los autobuses urbanos de Salamanca.');
        assert.equal(out.response.shouldEndSession, true);
    });

    test('a speaker is told where to see it', async () => {
        const out = await invoke(envelope(intent('ShowMapIntent')));
        assert.match(speechOf(out), /Echo Show/);
        assert.equal(out.response.shouldEndSession, true);
    });
});

describe('refresh loop', () => {
    async function openCity() {
        world.web.vehicles = [{ id: '101', line: '4', x: 200, y: 150, estimate: false }, { id: '102', line: '2', x: 400, y: 300, estimate: false }];
        const out = await invoke(envelope(intent('ShowMapIntent'), { apl: true, viewport: SHOW_8 }));
        return firstTick(out);
    }

    test('a tick slides the buses that moved, places new ones, hides the ones gone, and asks again', async () => {
        const args = await openCity();
        world.web.vehicles = [
            { id: '101', line: '4', x: 230, y: 170, estimate: false }, // moved
            { id: '103', line: '7', x: 50, y: 60, estimate: false },   // new
        ];                                                             // 102 gone
        const out = await invoke(tick(args));
        const directive = out.response.directives[0];
        assert.equal(directive.type, 'Alexa.Presentation.APL.ExecuteCommands');
        assert.equal(directive.token, 'BusSalamancaMap');
        // The loop runs on its own sequencer, so a tap on the screen does not cancel it.
        assert.equal(directive.commands.length, 1);
        assert.equal(directive.commands[0].sequencer, 'mapLoop');
        const [parallel, next] = directive.commands[0].commands;
        const cmds = parallel.commands;
        const slide = cmds.find((c: any) => c.type === 'AnimateItem' && c.componentId === 'bus0');
        assert.deepEqual(slide.value[0].from, [{ translateX: 172 }, { translateY: 128 }]);
        assert.deepEqual(slide.value[0].to, [{ translateX: 202 }, { translateY: 148 }]);
        assert.ok(cmds.some((c: any) => c.componentId === 'bus1' && c.property === 'opacity' && c.value === 0), '102 hidden');
        assert.ok(cmds.some((c: any) => c.componentId === 'busLabel2' && c.value === '7'), '103 in the first free slot');
        assert.ok(cmds.some((c: any) => c.componentId === 'busCount' && c.value === '2 autobuses circulando'));
        assert.ok(cmds.some((c: any) => c.type === 'Idle'));
        assert.deepEqual(next, { type: 'SendEvent', arguments: args });
        assert.equal(out.response.shouldEndSession, undefined);
        assert.equal(mapStore.get(String(args[1]))!.ticks, 1);
    });

    test('a tick from a replaced map is dropped', async () => {
        const old = await openCity();
        await openCity();
        const out = await invoke(tick(old));
        assert.equal(out.response.directives, undefined);
    });

    test('a renewed session does not stop the loop', async () => {
        const args = await openCity();
        const out = await invoke(tick(args, true));
        assert.equal(out.response.directives[0].commands[0].commands[1].type, 'SendEvent');
    });

    test('after a restart the map is rebuilt from the tick and every bus placed afresh', async () => {
        const args = await openCity();
        mapStore.drop(String(args[1]));
        world.web.vehicles = [{ id: '555', line: '9', x: 300, y: 200, estimate: false }];
        const out = await invoke(tick(args, true));
        const cmds = out.response.directives[0].commands[0].commands[0].commands;
        assert.ok(cmds.some((c: any) => c.componentId === 'busLabel0' && c.value === '9'));
        const hidden = cmds.filter((c: any) => /^bus\d+$/.test(c.componentId) && c.property === 'opacity' && c.value === 0);
        assert.equal(hidden.length, 23, 'every other slot hidden, nothing stale left');
        assert.equal(mapStore.get(String(args[1]))!.slots[0]![0], '555');
    });

    test('a tick with unreadable arguments is ignored', async () => {
        const args = await openCity();
        mapStore.drop(String(args[1]));
        const out = await invoke(tick([MAP_TICK, args[1], '{not json']));
        assert.equal(out.response.directives, undefined);
    });

    test('the loop ends by itself', async () => {
        const args = await openCity();
        mapStore.get(String(args[1]))!.ticks = MAX_TICKS - 1;
        const out = await invoke(tick(args));
        const commands = out.response.directives[0].commands[0].commands;
        assert.ok(!commands.some((c: any) => c.type === 'SendEvent'));
        assert.equal(out.response.shouldEndSession, true);
        assert.equal(mapStore.get(String(args[1])), undefined);
    });

    test('a failed refresh leaves the buses where they are and keeps going', async () => {
        const args = await openCity();
        world.web.mode = 'broken';
        try {
            const out = await invoke(tick(args));
            const [parallel, next] = out.response.directives[0].commands[0].commands;
            assert.deepEqual(parallel.commands.map((c: any) => c.type), ['Idle']);
            assert.equal(next.type, 'SendEvent');
        } finally {
            world.web.mode = 'ok';
        }
    });
});

describe('slot table', () => {
    test('a bus that jumps across the map is placed, not slid', () => {
        const slots: Slot[] = [['1', '4', 10, 10, 0], null];
        const { commands } = updateSlots(slots, [{ id: '1', line: '4', x: 600, y: 500, estimate: false }]);
        assert.equal(commands.length, 1);
        assert.equal(commands[0].type, 'SetValue');
        assert.equal(commands[0].property, 'transform');
    });

    test('a full pool keeps the buses it has', () => {
        const slots: Slot[] = [['1', '4', 10, 10, 0]];
        const { slots: next } = updateSlots(slots, [
            { id: '1', line: '4', x: 12, y: 10, estimate: false },
            { id: '2', line: '5', x: 50, y: 50, estimate: false },
        ]);
        assert.deepEqual(next, [['1', '4', 12, 10, 0]]);
    });

    test('pool has room for buses still to come', () => {
        assert.equal(initialSlots([]).length, 24);
        const many = Array.from({ length: 70 }, (_, i) => ({ id: String(i), line: '1', x: i, y: i, estimate: false }));
        assert.equal(initialSlots(many).length, 80);
    });

    test('an estimated bus is shown faded', () => {
        const { commands } = updateSlots([null], [{ id: '9', line: '3', x: 5, y: 5, estimate: true }]);
        assert.ok(commands.some((c: any) => c.property === 'opacity' && c.value === 0.55));
    });
});

describe('touch on the Echo Show', () => {
    const tap = (...args: string[]) => envelope({ type: 'Alexa.Presentation.APL.UserEvent', token: 'BusSalamancaMap', arguments: args }, { apl: true, viewport: SHOW_8, newSession: false });

    /** Every node of an APL tree, depth first. */
    function nodes(item: any): any[] {
        if (!item || typeof item !== 'object') return [];
        const children = [item.item, ...(Array.isArray(item.items) ? item.items : []), ...(Array.isArray(item.item) ? item.item : [])];
        return [item, ...children.flatMap(nodes)];
    }

    test('the stop view shows when each bus is due, and every bus row can be tapped', async () => {
        const out = await invoke(envelope(intent('CheckAnyStopIntent', { stopNumber: '199' }), { apl: true, viewport: SHOW_8 }));
        const all = nodes(out.response.directives[0].document.mainTemplate.items[0]);
        const clock = all.find(n => n.id === 'arrClock1');
        assert.match(clock.text, /^\d{2}:\d{2}$/, 'a 24-hour clock under the minutes');
        const row = all.find(n => n.id === 'arrTouch1');
        assert.equal(row.type, 'TouchWrapper');
        assert.deepEqual(row.onPress[0].arguments, ['openLine', '${line}', '199']);
        assert.equal(row.bind[0].value, '4');
        assert.ok(all.some(n => n.type === 'TouchWrapper' && n.onPress?.[0]?.arguments?.[0] === 'openCity'));
        assert.ok(all.some(n => n.type === 'TouchWrapper' && n.onPress?.[0]?.arguments?.[0] === 'saveStop'));
        // The first tick runs on the loop's own sequencer, so a tap does not cancel it.
        assert.equal(out.response.directives[0].document.onMount[0].sequencer, 'mapLoop');
    });

    test('tapping a bus opens its line, with a way back to the stop', async () => {
        const out = await invoke(tap('openLine', '4', '199'));
        const directive = out.response.directives.find((d: any) => d.type === 'Alexa.Presentation.APL.RenderDocument');
        assert.ok(directive, 'a new map screen');
        assert.match(speechOf(out), /línea 4/);
        const all = nodes(directive.document.mainTemplate.items[0]);
        const back = all.find(n => n.type === 'TouchWrapper' && n.onPress?.[0]?.arguments?.[0] === 'openStop');
        assert.deepEqual(back.onPress[0].arguments, ['openStop', '199']);
    });

    test('tapping back opens the stop again', async () => {
        const out = await invoke(tap('openStop', '199'));
        assert.match(speechOf(out), /^Parada 199/);
    });

    test('saving from the screen keeps the map and marks the button', async () => {
        const out = await invoke(tap('saveStop', '41'));
        assert.match(speechOf(out), /parada 41 está en tus favoritas/);
        assert.equal(out.response.shouldEndSession, undefined);
        assert.equal(out.response.directives[0].commands[0].componentId, 'saveLabel');
    });

    test('the arrivals refresh rewrites the clock and the line a row opens', async () => {
        const { arrivalRowCommands } = await import('../src/utils/MapAPL.ts');
        const cmds = arrivalRowCommands(2, [{ line: '13', destination: 'Zurguén', when: '5 min', clock: '14:32' }]);
        assert.ok(cmds.some(c => c.componentId === 'arrClock0' && c.value === '14:32'));
        assert.ok(cmds.some(c => c.componentId === 'arrTouch0' && c.property === 'line' && c.value === '13'));
    });
});
