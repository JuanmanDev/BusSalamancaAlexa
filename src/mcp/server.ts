import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { ToolAnnotations } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { BusLine, BusStop, StopArrival, WebApiClient, decodeEntities } from '../services/WebApiClient.js';
import { parseStopNumber } from '../utils/StopNumberParser.js';

/**
 * MCP server exposing Salamanca's real-time bus data.
 *
 * Alexa+ (MCP Toolkit) is one host: it discovers these tools over Streamable HTTP and speaks
 * the result. Claude and other agents use the same server. The data comes from the web app's
 * API rather than SIRI directly, so these tools share the same coalesced call per stop as the
 * website and the Echo Show widget.
 *
 * Tool descriptions say when to call them, because that is what Alexa+ matches against a
 * spoken request. Every answer includes a short Spanish `summary` Alexa can say, plus the
 * fields a program can read. Nothing here has a side effect.
 */

const SERVER_NAME = 'bus-salamanca';
const SERVER_VERSION = '1.1.0';

/**
 * Read by the Alexa+ orchestrator at connect time. It decides whether a request belongs
 * here, so the text has to name the city, the language and the failure mode.
 */
const SERVER_INSTRUCTIONS = [
    'Datos en tiempo real de los autobuses urbanos de Salamanca (España), de Salamanca de Transportes.',
    'Úsalo solo para esa ciudad. Responde siempre en español.',
    'No inventes minutos, líneas ni paradas: di únicamente lo que devuelvan las herramientas.',
    'Si una herramienta dice que el servicio no responde, dilo así. No lo conviertas en "no hay autobuses".',
    'El número de parada es el que está impreso en el poste. Si la persona dice una calle o un nombre, busca la parada antes de consultar llegadas.',
].join(' ');

/** Live lookups. Safe to retry, nothing is changed, and the answer depends on the outside world. */
const READ_ONLY_LIVE: ToolAnnotations = {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: true,
};

/** Long stop and line lists are useless to a model in full; these keep answers legible. */
const MAX_STOP_MATCHES = 25;
const MAX_ARRIVALS = 10;

/**
 * Salamanca de Transportes answers 200 with nothing when it is unwell, so a tool that reported
 * "no buses due" would be stating something it does not know. Every tool says this instead.
 */
const SERVICE_UNAVAILABLE_TEXT =
    'No se puede consultar el estado de los autobuses ahora mismo: el servicio de Salamanca de '
    + 'Transportes (SIRI) no responde. Vuelve a intentarlo en unos minutos.';

function unavailable() {
    // No structuredContent here. An isError result that still carries a partial object fails
    // the client's output-schema check, and Alexa then drops the sentence below.
    return {
        content: [{ type: 'text' as const, text: SERVICE_UNAVAILABLE_TEXT }],
        isError: true as const,
    };
}

function whenPhrase(minutes: number): string {
    if (minutes < 1) return 'está llegando';
    if (minutes === 1) return 'llega en 1 minuto';
    return `llega en ${minutes} minutos`;
}

/** One sentence Alexa can say. The line list stays in the text and in `arrivals`. */
function arrivalSummary(stopNumber: string, stopName: string, arrivals: StopArrival[]): string {
    const where = stopName ? `la parada ${stopNumber}, ${stopName}` : `la parada ${stopNumber}`;
    if (!arrivals.length) {
        return `En ${where} no hay autobuses previstos ahora mismo. Fuera del horario de servicio esto es normal.`;
    }
    const bits = arrivals.slice(0, 3).map(a => {
        const dest = a.destination ? ` hacia ${a.destination}` : '';
        return `la línea ${a.lineId}${dest} ${whenPhrase(a.minutesRemaining)}`;
    });
    const extra = arrivals.length > 3 ? ` Hay ${arrivals.length - 3} más.` : '';
    return `En ${where}, ${bits.join('; ')}.${extra}`;
}

/**
 * Any failure to reach the data is the same thing from the caller's side, whether it arrives as
 * a 503, a 502 or a refused connection — and "GET /api/bus/stops -> 502" is not an answer to
 * give someone asking about a bus. The real error is logged for whoever maintains this.
 */
function unavailableBecause(tool: string, error: unknown) {
    console.error(`[mcp] ${tool} could not reach the bus data:`, error);
    return unavailable();
}

/** Accent- and case-insensitive matching, so "zurguen" finds "ZURGUÉN". */
function normalise(text: string): string {
    return text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim();
}

function formatArrivalLine(a: { lineId: string; destination: string; minutesRemaining: number; isEstimate: boolean }): string {
    const when = a.minutesRemaining < 1 ? 'llegando' : `${a.minutesRemaining} min`;
    const towards = a.destination ? ` → ${a.destination}` : '';
    const estimated = a.isEstimate ? ' (estimado)' : '';
    return `Línea ${a.lineId}${towards}: ${when}${estimated}`;
}

function lineSummary(line: BusLine): string {
    const directions = (line.directions ?? []).map(d => decodeEntities(d.name)).join(' | ');
    return `Línea ${line.id}: ${decodeEntities(line.name)}${directions ? ` — ${directions}` : ''}`;
}

function stopSummary(stop: BusStop): string {
    const lines = stop.lines?.length ? ` (líneas ${stop.lines.join(', ')})` : '';
    return `Parada ${stop.id}: ${stop.name}${lines}`;
}

/**
 * Builds a server instance. In stateless HTTP mode one is created per request, so this must stay
 * cheap — the client it closes over holds the only cached state, and is shared.
 */
export function createMcpServer(api: WebApiClient): McpServer {
    const server = new McpServer(
        {
            name: SERVER_NAME,
            version: SERVER_VERSION,
            title: 'Bus Salamanca',
            description: 'Llegadas en tiempo real de los autobuses urbanos de Salamanca (España).',
            websiteUrl: 'https://bussalamanca.juanman.tech',
        },
        { instructions: SERVER_INSTRUCTIONS },
    );

    server.registerTool(
        'get_stop_arrivals',
        {
            title: 'Próximos autobuses de una parada',
            description:
                'Úsala cuando pregunten cuándo llega el autobús, cuánto falta, o los próximos buses '
                + 'de una parada de Salamanca (España). Devuelve las líneas que van a pasar, el destino, '
                + 'los minutos que faltan y un resumen en español para decir en voz alta. El número de '
                + 'parada es el del poste; acepta dígitos o palabras ("ciento noventa y nueve"). Si no '
                + 'hay número, llama antes a search_stops. No la uses para listar líneas ni paradas.',
            annotations: READ_ONLY_LIVE,
            inputSchema: {
                stopNumber: z.union([z.number().int().positive(), z.string()])
                    .describe('Número de parada, en dígitos o en palabras. Ejemplo: 199'),
            },
            outputSchema: {
                serviceAvailable: z.boolean(),
                stopNumber: z.string(),
                stopName: z.string(),
                summary: z.string().describe('Frase en español para decir en voz alta'),
                arrivals: z.array(z.object({
                    lineId: z.string(),
                    lineName: z.string(),
                    destination: z.string(),
                    minutesRemaining: z.number(),
                    expectedArrivalTime: z.string(),
                    isEstimate: z.boolean(),
                })),
            },
        },
        async ({ stopNumber }) => {
            const parsed = parseStopNumber(String(stopNumber));
            if (parsed === null) {
                const summary = 'No he entendido el número de parada. Dime el número que aparece en el poste, por ejemplo 199.';
                return {
                    content: [{ type: 'text' as const, text: summary }],
                    isError: true as const,
                };
            }

            let arrivals, stopName;
            try {
                [arrivals, stopName] = await Promise.all([
                    api.getArrivals(parsed),
                    api.getStopName(parsed),
                ]);
            } catch (error) {
                return unavailableBecause('get_stop_arrivals', error);
            }

            // No arrivals and no stop name is the service being silent, not the stop being quiet.
            if (!arrivals.length && !stopName) return unavailable();

            const shown = arrivals.slice(0, MAX_ARRIVALS);
            const summary = arrivalSummary(String(parsed), stopName, shown);
            const body = shown.length
                ? shown.map(formatArrivalLine).join('\n')
                : 'No hay autobuses previstos ahora mismo. Fuera del horario de servicio esto es normal.';

            return {
                content: [{ type: 'text', text: `${summary}\n${body}` }],
                structuredContent: {
                    serviceAvailable: true,
                    stopNumber: String(parsed),
                    stopName,
                    summary,
                    arrivals: shown,
                },
            };
        },
    );

    server.registerTool(
        'search_stops',
        {
            title: 'Buscar una parada',
            description:
                'Úsala cuando digan una calle, una plaza o el nombre de una parada de Salamanca en '
                + 'vez de un número, o para comprobar que un número existe. Devuelve los números de '
                + 'parada que hay que pasar a get_stop_arrivals. Ignora tildes y mayúsculas. No '
                + 'devuelve minutos ni horarios.',
            annotations: READ_ONLY_LIVE,
            inputSchema: {
                query: z.string().min(1).describe('Parte del nombre, de la calle, o el número de parada'),
                limit: z.number().int().min(1).max(MAX_STOP_MATCHES).optional()
                    .describe(`Máximo de resultados (por defecto ${MAX_STOP_MATCHES})`),
            },
            outputSchema: {
                query: z.string(),
                count: z.number(),
                summary: z.string(),
                stops: z.array(z.object({
                    id: z.string(),
                    name: z.string(),
                    lines: z.array(z.string()),
                })),
            },
        },
        async ({ query, limit }) => {
            let stops;
            try {
                stops = await api.getStops();
            } catch (error) {
                return unavailableBecause('search_stops', error);
            }
            const needle = normalise(query);
            const matches = stops
                .filter(s => normalise(s.name).includes(needle) || String(s.id) === query.trim())
                .slice(0, limit ?? MAX_STOP_MATCHES);

            const named = matches.slice(0, 5).map(s => `parada ${s.id} ${s.name}`).join(', ');
            const summary = matches.length
                ? `Hay ${matches.length} paradas que coinciden con "${query}": ${named}.`
                : `No hay paradas de Salamanca que coincidan con "${query}".`;

            return {
                content: [{ type: 'text', text: matches.length ? `${summary}\n${matches.map(stopSummary).join('\n')}` : summary }],
                structuredContent: {
                    query,
                    count: matches.length,
                    summary,
                    stops: matches.map(s => ({ id: String(s.id), name: s.name, lines: s.lines ?? [] })),
                },
            };
        },
    );

    server.registerTool(
        'list_lines',
        {
            title: 'Líneas de autobús',
            description:
                'Úsala cuando pregunten qué líneas de autobús hay en Salamanca o cómo se llama una '
                + 'línea. Devuelve todas las líneas urbanas con su nombre y sus sentidos. No dice '
                + 'cuándo llega un autobús: para eso usa get_stop_arrivals.',
            annotations: READ_ONLY_LIVE,
            inputSchema: {},
            outputSchema: {
                count: z.number(),
                summary: z.string(),
                lines: z.array(z.object({
                    id: z.string(),
                    name: z.string(),
                    directions: z.array(z.string()),
                })),
            },
        },
        async () => {
            let lines;
            try {
                lines = await api.getLines();
            } catch (error) {
                return unavailableBecause('list_lines', error);
            }
            const ids = lines.map(l => String(l.id)).join(', ');
            const summary = lines.length
                ? `En Salamanca hay ${lines.length} líneas urbanas: ${ids}.`
                : 'No hay líneas de autobús disponibles ahora mismo.';
            const mapped = lines.map(l => ({
                id: String(l.id),
                name: decodeEntities(l.name),
                directions: (l.directions ?? []).map(d => decodeEntities(d.name)),
            }));
            return {
                content: [{ type: 'text', text: `${summary}\n${lines.map(lineSummary).join('\n')}` }],
                structuredContent: { count: lines.length, summary, lines: mapped },
            };
        },
    );

    server.registerTool(
        'get_line_stops',
        {
            title: 'Paradas de una línea',
            description:
                'Úsala cuando pregunten por dónde pasa una línea de Salamanca o en qué parada cogerla. '
                + 'Devuelve las paradas en orden, por sentido, con número y nombre. No devuelve minutos '
                + 'ni horarios: para saber cuándo llega, usa get_stop_arrivals con el número de parada.',
            annotations: READ_ONLY_LIVE,
            inputSchema: {
                lineId: z.string().min(1).describe('Número de la línea, por ejemplo "2"'),
            },
            outputSchema: {
                found: z.boolean(),
                lineId: z.string(),
                name: z.string(),
                summary: z.string(),
                directions: z.array(z.object({
                    id: z.string(),
                    name: z.string(),
                    stops: z.array(z.object({ id: z.string(), name: z.string() })),
                })),
            },
        },
        async ({ lineId }) => {
            let lines, stops;
            try {
                [lines, stops] = await Promise.all([api.getLines(), api.getStops()]);
            } catch (error) {
                return unavailableBecause('get_line_stops', error);
            }
            const line = lines.find(l => String(l.id) === lineId.trim());

            if (!line) {
                return {
                    content: [{ type: 'text' as const, text: `No existe la línea "${lineId}" en los autobuses urbanos de Salamanca.` }],
                    isError: true as const,
                };
            }

            const nameById = new Map(stops.map(s => [String(s.id), s.name]));
            const directions = (line.directions ?? []).map(direction => ({
                id: String(direction.id),
                name: decodeEntities(direction.name),
                stops: [...direction.stops]
                    .sort((a, b) => a.order - b.order)
                    .map(s => ({ id: String(s.id), name: nameById.get(String(s.id)) || '' })),
            }));

            const lineName = decodeEntities(line.name);
            const senseNames = directions.map(d => d.name).join('; ');
            const summary = directions.length
                ? `La línea ${line.id}, ${lineName}, tiene ${directions.length} sentidos: ${senseNames}.`
                : `La línea ${line.id}, ${lineName}, no tiene paradas publicadas.`;

            const text = [
                summary,
                lineSummary(line),
                ...directions.map(d =>
                    `\n${d.name}\n` + d.stops.map((s, i) => `  ${i + 1}. ${s.id} — ${s.name}`).join('\n')),
            ].join('\n');

            return {
                content: [{ type: 'text', text }],
                structuredContent: { found: true, lineId: String(line.id), name: lineName, summary, directions },
            };
        },
    );

    return server;
}
