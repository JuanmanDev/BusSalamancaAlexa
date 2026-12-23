/**
 * Stand-ins for the two services the skill and the MCP server read: the web app's API and the SIRI
 * SOAP service. They run in-process on free ports, so the tests need no network, no credentials
 * and never touch the production site.
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

export const STOPS = [
    { id: 199, name: 'Plaza Mayor', lines: ['1', '2', '4', '13'], latitude: 40.9650, longitude: -5.6640 },
    { id: 41, name: 'Gran Vía', lines: ['9', '11'], latitude: 40.9668, longitude: -5.6632 },
    { id: 55, name: 'C/mno. Miranda, 55', lines: ['9', '14'], latitude: 40.9300, longitude: -5.6900 },
    { id: 60, name: 'Pza. España, s/n', lines: ['1', '4', '7', '9', '11', '14'], latitude: 40.9310, longitude: -5.6900 },
    { id: 45, name: 'Avenida de Portugal', lines: ['2'], latitude: 40.9850, longitude: -5.6400 },
    { id: 46, name: 'Avenida de Portugal Final', lines: ['2'], latitude: 40.9860, longitude: -5.6390 },
];

export const LINES = [
    { id: '4', name: 'PUENTE LADRILLO - BUENOS AIRES', directions: [{ id: '1', name: 'Puente Ladrillo &gt; Buenos Aires', stops: [{ id: 199, order: 1 }, { id: 41, order: 2 }] }] },
];

/** What the web app's arrival model answers for stop 199: one exact, one arriving, one range, one approximate. */
export function arrivals199() {
    const at = (min: number) => new Date(Date.now() + min * 60_000).toISOString();
    return [
        { lineId: '2', lineName: '2', destination: 'Hospital', minutesRemaining: 0, minutesLow: null, minutesHigh: null, approximate: false, expectedArrivalTime: at(0), isEstimate: false },
        { lineId: '4', lineName: '4', destination: 'Puente Ladrillo', minutesRemaining: 3, minutesLow: null, minutesHigh: null, approximate: false, expectedArrivalTime: at(3), isEstimate: false },
        { lineId: '1', lineName: '1', destination: 'Tejares', minutesRemaining: 7, minutesLow: 5, minutesHigh: 9, approximate: true, expectedArrivalTime: at(7), isEstimate: false },
        { lineId: '13', lineName: '13', destination: 'Zurguén', minutesRemaining: 12, minutesLow: null, minutesHigh: null, approximate: true, closures: [{ street: 'C/ Toro', until: '2026-12-22' }], expectedArrivalTime: at(12), isEstimate: false },
    ];
}

const bus = (lineId: string, minutesRemaining: number, extra: object) => ({
    lineId, lineName: lineId, destination: '', minutesRemaining, minutesLow: null, minutesHigh: null,
    approximate: true, expectedArrivalTime: '', isEstimate: false, ...extra,
});

/** Stop 300: ghost buses, one the official time is wrong about and one it dropped, plus a status nobody knows. */
export function arrivals300() {
    return [
        bus('14', 0, { status: 'doubtful', distanceMeters: 900 }),
        bus('3', 4, { status: 'lost', distanceMeters: null, minutesLow: 3, minutesHigh: 6, isEstimate: true }),
        bus('7', 8, { status: 'vanished', distanceMeters: 'far' }),
    ];
}

/** Stop 55, the one of the example the short answer was asked for with. */
export function arrivals55() {
    return [bus('9', 2, { approximate: false, metersAway: 400 }), bus('14', 10, { approximate: false }), bus('9', 23, { approximate: false, metersAway: 6100 })];
}

/** Stop 60: more buses and lines than fit in one breath. */
export function arrivals60() {
    return [
        bus('9', 2, { approximate: false }), bus('9', 6, { approximate: false }), bus('14', 7, { approximate: false }),
        bus('1', 8, { status: 'lost', distanceMeters: 2300, metersAway: 2300 }), bus('4', 9, { approximate: false }),
        bus('7', 12, { approximate: false, metersAway: 200 }), bus('11', 15, { approximate: false }), bus('7', 30, { approximate: false }),
    ];
}

const LIST_199 = 'Línea 2 está llegando, línea 4 llega en 3 minutos, línea 1 en 5 a 9 minutos y línea 13 en unos 12 minutos.';
/** What the skill says: warnings in a few words. */
export const SPOKEN_199 = `${LIST_199} Puede haber desvíos en la línea 13.`;
/** What the Action API gives as text: warnings in full. */
export const TEXT_199 = `${LIST_199} Hay un corte de tráfico en Calle Toro: puede haber desvíos.`;

function soapAnswer(): string {
    const inSix = new Date(Date.now() + 6 * 60_000).toISOString();
    return `<?xml version="1.0" encoding="utf-8"?>
<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body>
<GetStopMonitoringResponse xmlns="http://tempuri.org/"><GetStopMonitoringResult><Answer><StopMonitoringDelivery>
<MonitoredStopVisit><MonitoredVehicleJourney><LineRef>4</LineRef><MonitoredCall>
<StopPointName>Plaza Mayor</StopPointName><AimedArrivalTime>${inSix}</AimedArrivalTime><ExpectedArrivalTime>${inSix}</ExpectedArrivalTime>
</MonitoredCall></MonitoredVehicleJourney></MonitoredStopVisit>
</StopMonitoringDelivery></Answer></GetStopMonitoringResult></GetStopMonitoringResponse>
</soap:Body></soap:Envelope>`;
}

export interface FakeWorld {
    webUrl: string;
    siriUrl: string;
    /** ok: normal. siri-down: the web app answers 503. broken: the web app answers 502 (container down). */
    web: { mode: 'ok' | 'siri-down' | 'broken'; mapBroken?: boolean; places?: unknown; address?: Record<string, string> | 'denied' | null; requests: string[]; vehicles: { id: string; line: string; x: number; y: number; estimate: boolean }[] };
    siri: { requests: number };
    dbPath: string;
    close(): Promise<void>;
}

function listen(server: http.Server): Promise<string> {
    return new Promise(resolve => server.listen(0, '127.0.0.1', () => {
        resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
    }));
}

export async function startFakes(): Promise<FakeWorld> {
    const web: FakeWorld['web'] = {
        mode: 'ok', requests: [],
        vehicles: [{ id: '101', line: '4', x: 200, y: 150, estimate: false }, { id: '102', line: '2', x: 400, y: 300, estimate: false }],
    };
    const siri: FakeWorld['siri'] = { requests: 0 };

    const webServer = http.createServer((req, res) => {
        const url = req.url ?? '';
        web.requests.push(url);
        const json = (status: number, body: unknown) => {
            res.writeHead(status, { 'content-type': 'application/json' });
            res.end(JSON.stringify(body));
        };
        if (web.mode === 'broken') return json(502, { error: 'bad gateway' });
        if (url === '/api/bus/stops') return json(200, STOPS);
        if (url === '/api/bus/lines') return json(200, LINES);
        // Alexa's Device Settings API, served by the same fake (apiEndpoint points here).
        if (/^\/v1\/devices\/[^/]+\/settings\/address$/.test(url)) {
            if (req.headers.authorization !== 'Bearer TEST-TOKEN') return json(401, {});
            if (web.address === 'denied') return json(403, { type: 'FORBIDDEN' });
            if (!web.address) { res.writeHead(204); res.end(); return; }
            return json(200, web.address);
        }
        if (url.startsWith('/api/alexa/') && web.mapBroken) return json(500, { error: 'map down' });
        if (url.startsWith('/api/alexa/map?')) {
            const q = new URL(url, 'http://x').searchParams;
            const line = q.get('line');
            if (line && line !== '4') return json(404, { statusMessage: `No line ${line}` });
            const frame = { lat: 40.96498, lng: -5.66404, zoom: q.get('stop') ? 15 : 14, width: Number(q.get('w')), height: Number(q.get('h')) };
            return json(200, {
                frame,
                lines: q.get('stop') ? ['2', '4'] : line ? [line] : [],
                stop: q.get('stop') ? { id: q.get('stop'), name: 'Plaza Mayor', x: frame.width / 2, y: frame.height / 2, lines: ['2', '4'] } : undefined,
                image: `/api/alexa/map.jpg?lat=40.96498&lng=-5.66404&z=${frame.zoom}&w=${frame.width}&h=${frame.height}&theme=dark`,
                vehicles: web.vehicles,
                attribution: '© OpenStreetMap',
            });
        }
        // The street index lives in the web app; unset, the skill falls back to its own name search.
        if (url.startsWith('/api/bus/places?')) return web.places ? json(200, web.places) : json(404, { error: 'not found' });
        if (url.startsWith('/api/alexa/vehicles?')) return json(200, { vehicles: web.vehicles });
        const m = url.match(/^\/api\/bus\/stop\/(\d+)\/arrivals$/);
        if (m) {
            if (web.mode === 'siri-down') return json(503, { statusMessage: 'Bus service unavailable' });
            const due: Record<string, () => unknown[]> = { 199: arrivals199, 300: arrivals300, 55: arrivals55, 60: arrivals60 };
            return json(200, due[m[1]]?.() ?? []);
        }
        json(404, { error: 'not found' });
    });

    const siriServer = http.createServer((req, res) => {
        siri.requests++;
        req.resume();
        req.on('end', () => {
            res.writeHead(200, { 'content-type': 'text/xml; charset=utf-8' });
            res.end(soapAnswer());
        });
    });

    const [webUrl, siriUrl] = await Promise.all([listen(webServer), listen(siriServer)]);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bus-skill-test-'));

    return {
        webUrl,
        siriUrl,
        web,
        siri,
        dbPath: path.join(dir, 'storage.db'),
        close: async () => {
            webServer.closeAllConnections();
            siriServer.closeAllConnections();
            await Promise.all([
                new Promise(r => webServer.close(r)),
                new Promise(r => siriServer.close(r)),
            ]);
            fs.rmSync(dir, { recursive: true, force: true });
        },
    };
}

/** Points the app at the fakes. Must run before the app's modules are imported. */
export function useFakes(world: FakeWorld) {
    process.env.WEB_API_URL = world.webUrl;
    process.env.SIRI_URL = world.siriUrl;
    process.env.DATABASE_PATH = world.dbPath;
    process.env.VERIFY_SIGNATURE = 'false';
    delete process.env.ALEXA_SKILL_ID;
}

/** An Alexa request envelope, as the classic Alexa and Alexa+ send them. */
export function envelope(request: Record<string, unknown>, opts: { newSession?: boolean; attributes?: Record<string, unknown>; apl?: boolean; userId?: string; geo?: { lat: number; lng: number } | 'denied'; viewport?: { pixelWidth: number; pixelHeight: number; dpi: number; shape?: string }; api?: string } = {}) {
    const userId = opts.userId ?? 'amzn1.ask.account.TEST';
    return {
        version: '1.0',
        session: {
            new: opts.newSession ?? true,
            sessionId: 'amzn1.echo-api.session.test',
            application: { applicationId: 'amzn1.ask.skill.test' },
            attributes: opts.attributes ?? {},
            user: { userId },
        },
        context: {
            ...(opts.viewport ? { Viewport: { shape: 'RECTANGULAR', ...opts.viewport } } : {}),
            System: {
                application: { applicationId: 'amzn1.ask.skill.test' },
                user: { userId },
                device: { deviceId: 'amzn1.ask.device.TEST', supportedInterfaces: opts.apl ? { 'Alexa.Presentation.APL': {} } : {} },
                ...(opts.api ? { apiEndpoint: opts.api, apiAccessToken: 'TEST-TOKEN' } : {}),
            },
            ...(opts.geo === 'denied'
                ? { Geolocation: { locationServices: { access: 'DISABLED', status: 'DISABLED' } } }
                : opts.geo
                    ? { Geolocation: { locationServices: { access: 'ENABLED', status: 'RUNNING' }, coordinate: { latitudeInDegrees: opts.geo.lat, longitudeInDegrees: opts.geo.lng, accuracyInMeters: 15 } } }
                    : {}),
        },
        request: {
            requestId: 'amzn1.echo-api.request.test',
            timestamp: new Date().toISOString(),
            locale: 'es-ES',
            ...request,
        },
    };
}

export function intent(name: string, slots: Record<string, string | undefined> = {}) {
    return {
        type: 'IntentRequest',
        intent: {
            name,
            confirmationStatus: 'NONE',
            slots: Object.fromEntries(Object.entries(slots).map(([k, v]) => [k, { name: k, value: v, confirmationStatus: 'NONE' }])),
        },
    };
}

export function canFulfill(name: string, slots: Record<string, string | undefined> = {}) {
    return {
        type: 'CanFulfillIntentRequest',
        intent: {
            name,
            slots: Object.fromEntries(Object.entries(slots).map(([k, v]) => [k, { name: k, value: v }])),
        },
    };
}

/** The text Alexa would say, without the SSML wrapper. */
export function speechOf(envelopeOut: any): string {
    const speech = envelopeOut?.response?.outputSpeech;
    return String(speech?.ssml ?? speech?.text ?? '').replace(/<\/?speak>/g, '').trim();
}
