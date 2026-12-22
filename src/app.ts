/**
 * The HTTP app: the Alexa endpoint, the Alexa+ Action API and the MCP server. It does not listen;
 * src/server.ts does, so the tests can run the whole app in-process on a free port.
 */
import express, { type ErrorRequestHandler, type RequestHandler } from 'express';
import { SkillRequestSignatureVerifier, TimestampVerifier } from 'ask-sdk-express-adapter';
import { createSkill } from './skill.js';
import type { IStorageService } from './services/StorageService.js';
import { SERVICE_UNAVAILABLE } from './services/BusService.js';
import { arrivalsService, sharedWebApi } from './services/ArrivalsService.js';
import { arrivalsSentence, closuresSentence, doubtSentence, whenShort } from './utils/ArrivalSpeech.js';
import { createMcpServer } from './mcp/server.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/** Builds the app over the given storage (SQLite in production, memory in the tests). */
export function createApp(storageService: IStorageService) {
    const skill = createSkill(storageService);
    const app = express();
    app.disable('x-powered-by');

    const verifySignature = process.env.VERIFY_SIGNATURE !== 'false'; // secure by default
    if (!verifySignature) {
        console.warn('[server] VERIFY_SIGNATURE=false → Alexa request signature/timestamp validation is DISABLED. Only use locally.');
    }

    // body-parser's default is 100kb. An Alexa+ envelope carries the conversation and the
    // viewport, and the live skill was answering those with PayloadTooLargeError before the
    // handler ever ran. Classic requests stay under the old limit, which is why only Alexa+ failed.
    const ALEXA_BODY_LIMIT = '2mb';

    function alexaEndpoint(): Array<RequestHandler | ErrorRequestHandler> {
        const verifiers = verifySignature
            ? [new SkillRequestSignatureVerifier(), new TimestampVerifier()]
            : [];

        const rejectEarlyParser: RequestHandler = (req, res, next) => {
            if (req.body) {
                res.status(500).type('text').send('Error in processing request. Do not register any parsers before the Alexa endpoint');
                return;
            }
            next();
        };

        const tooLarge: ErrorRequestHandler = (err, _req, res, next) => {
            const status = (err as { status?: number; statusCode?: number; type?: string }) ?? {};
            if (status.type === 'entity.too.large' || status.status === 413 || status.statusCode === 413) {
                console.error(`[alexa] body exceeded ${ALEXA_BODY_LIMIT}`);
                res.status(413).type('text').send('Payload too large');
                return;
            }
            next(err);
        };

        const dispatch: RequestHandler = async (req, res) => {
            const raw = typeof req.body === 'string' ? req.body : '';
            try {
                await Promise.all(verifiers.map((verifier) => verifier.verify(raw, req.headers)));
                const responseEnvelope = await skill.invoke(JSON.parse(raw));
                res.json(responseEnvelope);
            } catch (err) {
                const error = err as { name?: string; message?: string };
                const rejected = error.name === 'AskSdk.Request verification failed Error';
                // Enough to tell Amazon from a scanner, without logging the body or the user.
                let kind = '?';
                try { kind = JSON.parse(raw)?.request?.type ?? '?'; } catch { /* not JSON */ }
                console.error(`[alexa] ${rejected ? 'rejected' : 'failed'}: ${error.message} `
                    + `(path=${req.originalUrl} type=${kind} ua=${String(req.headers['user-agent'] ?? '-').slice(0, 60)} `
                    + `certUrl=${req.headers['signaturecertchainurl'] ? 'yes' : 'no'})`);
                res.status(rejected ? 400 : 500).type('text').send(`${error.name}, ${error.message}`);
            }
        };

        return [
            rejectEarlyParser,
            express.text({ type: '*/*', limit: ALEXA_BODY_LIMIT }),
            tooLarge,
            dispatch,
        ];
    }

    // Alexa Skills Kit endpoint. Must be registered BEFORE express.json() so the raw body
    // is still available for signature verification.
    app.post('/', alexaEndpoint());
    app.post('/alexa', alexaEndpoint());

    // Health check (Docker / reverse proxy)
    app.get('/health', (_req, res) => {
        res.json({ status: 'ok', uptime: process.uptime(), timestamp: new Date().toISOString() });
    });

    // ---------------------------------------------------------------------------
    // Alexa+ Action SDK style REST endpoints (plain JSON, described by openapi.yaml)
    // ---------------------------------------------------------------------------

    app.use(express.json());

    // Serve the OpenAPI schema for Alexa+ / agent discovery.
    // Check both ../openapi.yaml (src/ or dist/) and ./openapi.yaml (embedded $bunfs root / cwd).
    const openapiPath = [
        path.join(__dirname, '../openapi.yaml'),
        path.join(__dirname, 'openapi.yaml'),
        path.join(process.cwd(), 'openapi.yaml'),
    ].find(p => fs.existsSync(p));
    const openapiContent = openapiPath ? fs.readFileSync(openapiPath, 'utf8') : undefined;
    app.get('/openapi.yaml', (_req, res) => {
        if (openapiContent === undefined) return res.status(404).send('openapi.yaml not found');
        res.type('application/yaml').send(openapiContent);
    });

    app.get('/api/action/stop/:stopNumber', async (req, res) => {
        try {
            const stopNumber = parseInt(req.params.stopNumber, 10);
            if (isNaN(stopNumber) || stopNumber <= 0) {
                return res.status(400).json({ error: 'Invalid stop number' });
            }
            const report = await arrivalsService.getStopReport(stopNumber);

            if (!report.arrivals.length && report.known === false) {
                return res.status(404).json({ error: 'unknown_stop', message: `No existe la parada ${stopNumber} en Salamanca.` });
            }
            // SIRI down is not "no buses are coming": answer "unavailable", not an empty list.
            if (!report.available) {
                return res.status(503).json({
                    error: 'service_unavailable',
                    message: SERVICE_UNAVAILABLE,
                    stopData: { address: '', number: stopNumber.toString() },
                    arrivalData: [],
                });
            }
            // Same arrivals and wording as the web, the skill and the MCP server (one arrival model).
            res.json({
                linesText: [arrivalsSentence(report.arrivals), doubtSentence(report.arrivals.slice(0, 4)), closuresSentence(report.arrivals.slice(0, 4))].filter(Boolean).join(' '),
                stopData: { address: report.stopName, number: stopNumber.toString() },
                arrivalData: report.arrivals.map(a => ({
                    line: a.lineId,
                    destination: a.destination,
                    minutesRemaining: a.minutesRemaining,
                    minutesLow: a.minutesLow,
                    minutesHigh: a.minutesHigh,
                    approximate: a.approximate,
                    closures: a.closures,
                    status: a.status,
                    distanceMeters: a.distanceMeters,
                    when: whenShort(a),
                })),
                source: report.source,
                serviceAvailable: true,
            });
        } catch (error) {
            console.error(error);
            res.status(500).json({ error: 'Internal server error' });
        }
    });

    app.get('/api/action/user/:userId/stop', async (req, res) => {
        try {
            const stopNumber = await storageService.getStop(req.params.userId);
            res.json({ stopNumber: stopNumber || null });
        } catch (error) {
            console.error(error);
            res.status(500).json({ error: 'Internal server error' });
        }
    });

    app.post('/api/action/user/:userId/stop', async (req, res) => {
        try {
            const stopNumber = parseInt(req.body?.stopNumber, 10);
            if (isNaN(stopNumber) || stopNumber <= 0) {
                return res.status(400).json({ error: 'Invalid stop number in body' });
            }
            await storageService.saveStop(req.params.userId, stopNumber);
            res.json({ success: true });
        } catch (error) {
            console.error(error);
            res.status(500).json({ error: 'Internal server error' });
        }
    });

    // ---------------------------------------------------------------------------
    // MCP server — the same bus data, for any MCP host (Claude, editors, agents)
    //
    // Stateless: a server and transport per request, with no session to resume. The tools are
    // read-only lookups, so there is nothing to keep between calls, and every instance is cheap.
    // The WebApiClient is shared, because it holds the stop and line caches.
    // ---------------------------------------------------------------------------
    const mcpApi = sharedWebApi;

    app.post('/mcp', async (req, res) => {
        try {
            const mcpServer = createMcpServer(mcpApi);
            const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
            res.on('close', () => {
                void transport.close();
                void mcpServer.close();
            });
            await mcpServer.connect(transport);
            await transport.handleRequest(req, res, req.body);
        } catch (error) {
            console.error('[mcp] request failed', error);
            if (!res.headersSent) {
                res.status(500).json({
                    jsonrpc: '2.0',
                    error: { code: -32603, message: 'Internal server error' },
                    id: null,
                });
            }
        }
    });

    // Stateless mode has no stream to resume and no session to end.
    for (const method of ['get', 'delete'] as const) {
        app[method]('/mcp', (_req, res) => {
            res.status(405).json({
                jsonrpc: '2.0',
                error: { code: -32000, message: 'Method not allowed: this MCP endpoint is stateless, use POST' },
                id: null,
            });
        });
    }

    return app;
}
