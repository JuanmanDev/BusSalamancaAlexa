import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { ToolAnnotations } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { BusLine, BusStop, StopArrival, WebApiClient, decodeEntities } from '../services/WebApiClient.js';
import { closuresSentence, doubtSentence, whenPhrase, whenShort } from '../utils/ArrivalSpeech.js';
import { parseStopNumber } from '../utils/StopNumberParser.js';
import { distancePhrase, nearbyStops, searchStops } from '../utils/stopSearch.js';
import { rankStopsByName } from '../utils/stopNames.js';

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
    'El número de parada es el que está impreso en el poste. Si dice una calle o un nombre, busca la parada con search_stops antes de consultar llegadas y ofrece leer el número.',
    'Si pide las paradas de cerca y tienes su latitud y longitud, usa nearby_stops. Si no tienes la ubicación, pídele una calle.',
    'Las paradas favoritas las guarda la skill Bus Salamanca en la cuenta de Alexa. Si pregunta por ellas, dile que diga: Alexa, abre Bus Salamanca y di mis paradas favoritas.',
    'Di el campo summary tal cual: ya es corto. Si dice "unos" minutos o un rango, repítelo así; no lo conviertas en un minuto exacto.',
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
const MAX_ARRIVALS = 6;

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



/** One sentence Alexa can say. The line list stays in the text and in `arrivals`. */
function arrivalSummary(stopNumber: string, stopName: string, arrivals: StopArrival[]): string {
    const where = stopName ? `la parada ${stopNumber}, ${stopName}` : `la parada ${stopNumber}`;
    if (!arrivals.length) {
        return `En ${where} no hay autobuses previstos ahora mismo. Fuera del horario de servicio esto es normal.`;
    }
    const bits = arrivals.slice(0, 3).map(a => {
        const dest = a.destination ? ` hacia ${a.destination}` : '';
        return `la línea ${a.lineId}${dest} ${whenPhrase(a)}`;
    });
    const extra = arrivals.length > 3 ? ` Hay ${arrivals.length - 3} más.` : '';
    const warnings = [doubtSentence(arrivals.slice(0, 3)), closuresSentence(arrivals.slice(0, 3))].filter(Boolean);
    return [`En ${where}, ${bits.join('; ')}.${extra}`, ...warnings].join(' ');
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

function formatArrivalLine(a: StopArrival): string {
    const towards = a.destination ? `, hacia ${a.destination}` : '';
    // A doubtful or lost bus already says "sin confirmar".
    const estimated = a.isEstimate && a.status === 'ok' ? ', estimado' : '';
    return `Línea ${a.lineId}${towards}: ${whenShort(a)}${estimated}.`;
}

/** Stops whose name contains what was said, for a request that named a street instead of a number. */
function stopsNamed(stops: BusStop[], said: string): BusStop[] {
    // Abbreviation-proof: "camino de Miranda" finds "C/mno. Miranda, 55".
    return rankStopsByName(stops, said, 20).map(r => r.stop);
}

function notUnderstood() {
    return {
        content: [{ type: 'text' as const, text: 'No he entendido el número de parada. Dime el número que aparece en el poste, por ejemplo 199.' }],
        isError: true as const,
    };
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
                + 'los minutos que faltan (un rango o "aproximado" cuando no es seguro al minuto: dilo así, '
                + 'no un minuto exacto) y un resumen en español para decir en voz alta. Si status es '
                + '"doubtful" o "lost", no digas que está llegando: la hora no está confirmada. El número de '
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
                    minutesRemaining: z.number().describe('Minutos que faltan, ya corregidos con el histórico'),
                    minutesLow: z.number().nullable().describe('Si no es seguro al minuto: mínimo del rango'),
                    minutesHigh: z.number().nullable().describe('Si no es seguro al minuto: máximo del rango'),
                    approximate: z.boolean().describe('Decirlo como aproximado ("unos 7 minutos")'),
                    closures: z.array(z.string()).describe('Calles cortadas hoy en su recorrido (datos abiertos del Ayuntamiento): puede haber desvíos'),
                    expectedArrivalTime: z.string(),
                    isEstimate: z.boolean().describe('El autobús ha dejado de salir en la lista oficial; los minutos son una estimación nuestra'),
                    status: z.enum(['ok', 'doubtful', 'lost']).describe('doubtful: la hora oficial no cuadra con la posición del autobús; lost: la lista oficial lo ha quitado sin verlo llegar y puede no pasar. En ambos los minutos son un cálculo propio'),
                    distanceMeters: z.number().nullable().describe('Metros aproximados a los que está el autobús; solo si status es doubtful o lost'),
                    metersAway: z.number().nullable().describe('Metros aproximados por su recorrido a los que está el autobús, sea cual sea su status; null si no se sabe'),
                })),
            },
        },
        async ({ stopNumber }) => {
            let parsed = parseStopNumber(String(stopNumber));
            if (parsed === null) {
                // Alexa+ sometimes passes the street it heard ("plaza mayor") as the stop number.
                // One stop by that name is as good as its number; several, and the person chooses.
                let named: BusStop[] = [];
                try {
                    named = stopsNamed(await api.getStops(), String(stopNumber));
                } catch { /* the catalogue is optional here */ }
                if (named.length === 1) {
                    parsed = Number(named[0].id);
                } else if (named.length > 1) {
                    const options = named.slice(0, 4).map(s => `la ${s.id}, ${s.name}`).join('; ');
                    return {
                        content: [{ type: 'text' as const, text: `Hay ${named.length} paradas con ese nombre: ${options}. ¿Cuál quieres?` }],
                        isError: true as const,
                    };
                } else {
                    return notUnderstood();
                }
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

            if (!arrivals.length && !stopName) {
                // Not in the catalogue: a misheard number, not a quiet stop.
                let known: boolean | null = null;
                try {
                    known = (await api.getStops()).some(s => String(s.id) === String(parsed));
                } catch { /* unknown */ }
                if (known === false) {
                    return {
                        content: [{ type: 'text' as const, text: `No existe la parada ${parsed} en los autobuses urbanos de Salamanca. El número está en el poste de la parada.` }],
                        isError: true as const,
                    };
                }
                // No arrivals and no stop name is the service being silent, not the stop being quiet.
                if (known === null) return unavailable();
            }

            const shown = arrivals.slice(0, MAX_ARRIVALS);
            const summary = arrivalSummary(String(parsed), stopName, shown);
            // The sentence to say comes first and alone; the detail follows for follow-up questions.
            const content = [{ type: 'text' as const, text: summary }];
            if (shown.length > 3) content.push({ type: 'text' as const, text: shown.map(formatArrivalLine).join('\n') });

            return {
                content,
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
                + 'vez de un número, cuando pidan ayuda para encontrar la parada de una calle cercana, '
                + 'o para comprobar que un número existe. Devuelve los números de parada que hay que '
                + 'pasar a get_stop_arrivals. Ignora tildes y mayúsculas. No devuelve minutos ni horarios.',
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
            const matches = searchStops(stops, query, limit ?? MAX_STOP_MATCHES);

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
        'nearby_stops',
        {
            title: 'Paradas cercanas',
            description:
                'Úsala cuando pregunten qué paradas tienen cerca, la parada más cercana, o pidan ayuda '
                + 'para elegir una parada y dispongas de su ubicación. Necesita latitud y longitud. '
                + 'Devuelve hasta tres paradas a menos de setecientos metros, con el número para '
                + 'get_stop_arrivals. No devuelve minutos. Si no tienes la ubicación, no la inventes: '
                + 'pide una calle y usa search_stops.',
            annotations: READ_ONLY_LIVE,
            inputSchema: {
                latitude: z.number().describe('Latitud de la persona, en grados'),
                longitude: z.number().describe('Longitud de la persona, en grados'),
            },
            outputSchema: {
                count: z.number(),
                summary: z.string(),
                stops: z.array(z.object({
                    id: z.string(),
                    name: z.string(),
                    meters: z.number(),
                })),
            },
        },
        async ({ latitude, longitude }) => {
            let stops;
            try {
                stops = await api.getStops();
            } catch (error) {
                return unavailableBecause('nearby_stops', error);
            }
            const near = nearbyStops(stops, latitude, longitude, 3, 700);
            const named = near.map(n => `parada ${n.stop.id}, ${n.stop.name}, ${distancePhrase(n.meters)}`).join(', ');
            const summary = near.length
                ? `Las paradas más cercanas son ${named}.`
                : 'No hay paradas urbanas a menos de setecientos metros. Pide una calle o el número del poste.';
            return {
                content: [{ type: 'text' as const, text: summary }],
                structuredContent: {
                    count: near.length,
                    summary,
                    stops: near.map(n => ({ id: String(n.stop.id), name: n.stop.name, meters: Math.round(n.meters) })),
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
