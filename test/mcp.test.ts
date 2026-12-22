/**
 * The MCP server as Alexa+ (or any MCP host) sees it: an in-memory client listing and calling the
 * tools, against the fake web API. Checks the answers are short, spoken Spanish, accept the stop
 * number however it was said, and carry the web's arrivals unchanged.
 */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { arrivals199, startFakes, type FakeWorld } from './fakes.ts';
import { createMcpServer } from '../src/mcp/server.ts';
import { WebApiClient } from '../src/services/WebApiClient.ts';

let world: FakeWorld;
let client: Client;

before(async () => {
    world = await startFakes();
    const server = createMcpServer(new WebApiClient(world.webUrl));
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    client = new Client({ name: 'test', version: '1.0.0' });
    await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
});

after(async () => {
    await client.close();
    await world.close();
});

const call = (name: string, args: Record<string, unknown> = {}) => client.callTool({ name, arguments: args }) as Promise<any>;
const textOf = (r: any) => r.content.map((c: any) => c.text).join('\n');

describe('discovery', () => {
    test('four read-only tools, described in Spanish by when to use them', async () => {
        const { tools } = await client.listTools();
        assert.deepEqual(tools.map(t => t.name).sort(), ['get_line_stops', 'get_stop_arrivals', 'list_lines', 'nearby_stops', 'search_stops']);
        for (const t of tools) {
            assert.match(t.description ?? '', /^Úsala cuando/);
            assert.equal(t.annotations?.readOnlyHint, true);
        }
    });

    test('the instructions name the city and the failure mode', () => {
        const instructions = client.getInstructions() ?? '';
        assert.match(instructions, /Salamanca/);
        assert.match(instructions, /no responde/);
    });
});

describe('get_stop_arrivals', () => {
    test('short spoken summary first, the web\'s minutes unchanged', async () => {
        const r = await call('get_stop_arrivals', { stopNumber: 199 });
        assert.equal(r.isError, undefined);
        const s = r.structuredContent;
        assert.equal(s.stopName, 'Plaza Mayor');
        assert.equal(r.content[0].text, s.summary, 'the first text block is exactly the sentence to say');
        assert.equal(s.summary,
            'En la parada 199, Plaza Mayor, la línea 2 hacia Hospital está llegando; '
            + 'la línea 4 hacia Puente Ladrillo llega en 3 minutos; '
            + 'la línea 1 hacia Tejares llega en 5 a 9 minutos. Hay 1 más.');
        assert.ok(s.summary.length < 260, 'short enough to say in one breath');
        assert.doesNotMatch(textOf(r), /[≈–→]/, 'no symbols a voice would read out');
        // One arrival function: the minutes, ranges and "approximate" flags are the web's own.
        const web = arrivals199();
        assert.deepEqual(s.arrivals.map((a: any) => [a.lineId, a.minutesRemaining, a.minutesLow, a.minutesHigh, a.approximate]),
            web.map(a => [a.lineId, a.minutesRemaining, a.minutesLow, a.minutesHigh, a.approximate]));
        assert.match(textOf(r), /Línea 13, hacia Zurguén: unos 12 min\./);
        // The closure is on line 13, which the short summary does not read out: not mentioned there.
        assert.doesNotMatch(s.summary, /corte/);
        assert.deepEqual(s.arrivals[3].closures, ['C/ Toro']);
    });

    for (const said of ['199', 'ciento noventa y nueve', 'uno nueve nueve', 'la parada 199', 'plaza mayor']) {
        test(`stop said as ${JSON.stringify(said)}`, async () => {
            const r = await call('get_stop_arrivals', { stopNumber: said });
            assert.equal(r.isError, undefined, textOf(r));
            assert.equal(r.structuredContent.stopNumber, '199');
        });
    }

    test('a name shared by several stops asks which one', async () => {
        const r = await call('get_stop_arrivals', { stopNumber: 'avenida de portugal' });
        assert.equal(r.isError, true);
        assert.match(textOf(r), /Hay 2 paradas con ese nombre: la 45, Avenida de Portugal; la 46, Avenida de Portugal Final\. ¿Cuál quieres\?/);
    });

    test('a stop that does not exist is said so, not "no buses" nor "service down"', async () => {
        const r = await call('get_stop_arrivals', { stopNumber: 9999 });
        assert.equal(r.isError, true);
        assert.match(textOf(r), /No existe la parada 9999/);
    });

    test('a quiet stop: no buses due', async () => {
        const r = await call('get_stop_arrivals', { stopNumber: 41 });
        assert.equal(r.isError, undefined);
        assert.match(r.structuredContent.summary, /En la parada 41, Gran Vía no hay autobuses previstos/);
    });

    test('SIRI down: said as such', async () => {
        world.web.mode = 'siri-down';
        try {
            const r = await call('get_stop_arrivals', { stopNumber: 199 });
            assert.equal(r.isError, true);
            assert.match(textOf(r), /no responde/);
        } finally {
            world.web.mode = 'ok';
        }
    });

    test('nonsense is not guessed', async () => {
        const r = await call('get_stop_arrivals', { stopNumber: 'xx' });
        assert.equal(r.isError, true);
        assert.match(textOf(r), /No he entendido el número de parada/);
    });

    test('fast: a warm call makes one request, the arrivals', async () => {
        await call('get_stop_arrivals', { stopNumber: 199 });
        const before = world.web.requests.length;
        const started = performance.now();
        await call('get_stop_arrivals', { stopNumber: 199 });
        assert.deepEqual(world.web.requests.slice(before), ['/api/bus/stop/199/arrivals']);
        assert.ok(performance.now() - started < 500);
    });
});

describe('other tools', () => {
    test('search_stops ignores accents and case', async () => {
        const r = await call('search_stops', { query: 'GRAN VIA' });
        assert.equal(r.structuredContent.count, 1);
        assert.equal(r.structuredContent.stops[0].id, '41');
    });

    test('nearby_stops names the closest and skips the far ones', async () => {
        const r = await call('nearby_stops', { latitude: 40.9651, longitude: -5.6641 });
        assert.equal(r.structuredContent.count, 2);
        assert.deepEqual(r.structuredContent.stops.map((s: { id: string }) => s.id), ['199', '41']);
        assert.match(r.structuredContent.summary, /parada 199, Plaza Mayor/);
    });

    test('list_lines', async () => {
        const r = await call('list_lines');
        assert.equal(r.structuredContent.count, 1);
        assert.match(r.structuredContent.summary, /1 líneas urbanas: 4\./);
    });

    test('get_line_stops decodes the direction names', async () => {
        const r = await call('get_line_stops', { lineId: '4' });
        assert.equal(r.structuredContent.directions[0].name, 'Puente Ladrillo > Buenos Aires');
        assert.deepEqual(r.structuredContent.directions[0].stops.map((s: any) => s.id), ['199', '41']);
    });

    test('get_line_stops for a line that does not exist', async () => {
        const r = await call('get_line_stops', { lineId: '99' });
        assert.equal(r.isError, true);
    });
});

describe('ghost buses', () => {
    test('a doubtful or lost bus is said as unconfirmed, with its status in the data', async () => {
        const r = await call('get_stop_arrivals', { stopNumber: 300 });
        assert.equal(r.isError, undefined, textOf(r));
        const s = r.structuredContent;
        assert.deepEqual(s.arrivals.map((a: any) => [a.status, a.distanceMeters]), [['doubtful', 900], ['lost', null], ['ok', null]]);
        assert.doesNotMatch(textOf(r), /llegando|según horario/);
        assert.match(s.summary, /la línea 14 podría llegar en unos minutos; la línea 3 podría llegar en 3 a 6 minutos/);
        assert.match(s.summary, /Ojo con la línea 14: .* La línea 3 ha desaparecido/);
    });
});
