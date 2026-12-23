/**
 * The whole HTTP app in-process on a free port: the Alexa endpoint (body limits included), the
 * Alexa+ Action API and the MCP endpoint over Streamable HTTP. What `npm run test:local` checks
 * against a running server, without needing one.
 */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { SPOKEN_199, TEXT_199, canFulfill, envelope, intent, speechOf, startFakes, useFakes, type FakeWorld } from './fakes.ts';

let world: FakeWorld;
let server: Server;
let base: string;

before(async () => {
    world = await startFakes();
    useFakes(world);
    const { createApp } = await import('../src/app.ts');
    const { MemoryStorage } = await import('../src/services/StorageService.ts');
    const app = createApp(new MemoryStorage());
    server = await new Promise(resolve => {
        const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
    server.closeAllConnections();
    await new Promise(r => server.close(r));
    await world.close();
});

const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });

describe('Alexa endpoint', () => {
    test('a request through HTTP answers like the skill', async () => {
        const res = await post('/', envelope(intent('CheckAnyStopIntent', { stopNumber: '199' })));
        assert.equal(res.status, 200);
        assert.equal(speechOf(await res.json()), `Parada 199, Plaza Mayor. ${SPOKEN_199}`);
    });

    test('/alexa is the same endpoint', async () => {
        const res = await post('/alexa', envelope(canFulfill('CheckAnyStopIntent', { stopNumber: '199' })));
        assert.equal((await res.json()).response.canFulfillIntent.canFulfill, 'YES');
    });

    test('an Alexa+ sized envelope (over 100kb) is accepted', async () => {
        const res = await post('/', envelope({ type: 'LaunchRequest', _pad: 'x'.repeat(150_000) }));
        assert.equal(res.status, 200);
    });

    test('a body over 2mb is refused with 413', async () => {
        const res = await post('/', 'x'.repeat(3_000_000));
        assert.equal(res.status, 413);
    });

    test('health', async () => {
        assert.equal((await fetch(base + '/health')).status, 200);
    });
});

describe('Alexa+ Action API', () => {
    test('stop arrivals carry the same minutes and wording', async () => {
        const res = await fetch(base + '/api/action/stop/199');
        assert.equal(res.status, 200);
        const body = await res.json();
        assert.equal(body.linesText, TEXT_199);
        assert.deepEqual(body.arrivalData.map((a: any) => a.closures), [[], [], [], ['C/ Toro']]);
        assert.deepEqual(body.arrivalData.map((a: any) => a.when), ['llegando', '3 min', '5 a 9 min', 'unos 12 min']);
        assert.equal(body.source, 'web');
    });

    test('unknown stop: 404', async () => {
        assert.equal((await fetch(base + '/api/action/stop/9999')).status, 404);
    });

    test('SIRI down: 503, not an empty list', async () => {
        world.web.mode = 'siri-down';
        try {
            assert.equal((await fetch(base + '/api/action/stop/199')).status, 503);
        } finally {
            world.web.mode = 'ok';
        }
    });

    test('save and read a user\'s stop', async () => {
        assert.equal((await post('/api/action/user/u1/stop', { stopNumber: 41 })).status, 200);
        assert.deepEqual(await (await fetch(base + '/api/action/user/u1/stop')).json(), { stopNumber: 41 });
    });
});

describe('MCP over Streamable HTTP', () => {
    const rpc = async (method: string, params: unknown, id = 1) => {
        const res = await post('/mcp', { jsonrpc: '2.0', id, method, params }, { accept: 'application/json, text/event-stream' });
        assert.equal(res.status, 200);
        const text = await res.text();
        // The transport answers with a server-sent event; the JSON-RPC reply is its data line.
        const data = text.split('\n').find(l => l.startsWith('data: '));
        return JSON.parse(data ? data.slice(6) : text);
    };

    test('initialize, list and call, statelessly', async () => {
        const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
        assert.equal(init.result.serverInfo.name, 'bus-salamanca');

        const list = await rpc('tools/list', {}, 2);
        assert.ok(list.result.tools.some((t: any) => t.name === 'get_stop_arrivals'));

        const callRes = await rpc('tools/call', { name: 'get_stop_arrivals', arguments: { stopNumber: 'ciento noventa y nueve' } }, 3);
        assert.match(callRes.result.structuredContent.summary, /^En la parada 199, Plaza Mayor,/);
    });

    test('GET is refused: the endpoint is stateless', async () => {
        assert.equal((await fetch(base + '/mcp')).status, 405);
    });
});

describe('Alexa+ Action API: ghost buses', () => {
    test('arrivals carry their status and the warning', async () => {
        const body = await (await fetch(base + '/api/action/stop/300')).json();
        assert.deepEqual(body.arrivalData.map((a: any) => [a.status, a.distanceMeters]), [['doubtful', 900], ['lost', null], ['ok', null]]);
        assert.match(body.linesText, /Ojo con la línea 14: /);
    });
});
