/**
 * How every voice of the app says when a bus comes: the classic skill, the Alexa+ Action API and
 * the MCP server. The numbers themselves are not computed here: they come from the web app's
 * arrival model (web/server/utils/stopArrivals.ts → presentArrivals), the same that the web page
 * shows, so all of them say the same arrival. This file only turns them into Spanish.
 */
import { spokenStopName } from './stopNames.js';

export interface ArrivalTiming {
    minutesRemaining: number;
    /** A range, when the model is not sure to the minute. */
    minutesLow?: number | null;
    minutesHigh?: number | null;
    /** Say it as approximate. */
    approximate?: boolean;
    /** doubtful or lost: never say it is arriving. Missing means ok. */
    status?: 'ok' | 'doubtful' | 'lost';
}

const UNCONFIRMED = 'sin confirmar';

function isUnsure(a: ArrivalTiming): boolean {
    return a.status === 'doubtful' || a.status === 'lost';
}

function isRange(a: ArrivalTiming): boolean {
    return a.minutesLow != null && a.minutesHigh != null && a.minutesHigh > a.minutesLow;
}

/** "llega en 7 minutos", "llega en unos 7 minutos", "llega en 5 a 9 minutos", "está llegando". A doubtful or lost bus "podría llegar". */
export function whenPhrase(a: ArrivalTiming): string {
    const unsure = isUnsure(a);
    const arrives = unsure ? 'podría llegar' : 'llega';
    const approximate = unsure || a.approximate;
    if (isRange(a)) {
        return a.minutesLow! < 1
            ? `${arrives} en menos de ${a.minutesHigh} minutos`
            : `${arrives} en ${a.minutesLow} a ${a.minutesHigh} minutos`;
    }
    if (a.minutesRemaining < 1) return unsure ? 'podría llegar en unos minutos' : 'está llegando';
    if (a.minutesRemaining === 1) return `${arrives} en ${approximate ? 'más o menos ' : ''}1 minuto`;
    return `${arrives} en ${approximate ? 'unos ' : ''}${a.minutesRemaining} minutos`;
}

/** The minutes alone; empty for a doubtful or lost bus with no time worth giving. */
function shortMinutes(a: ArrivalTiming): string {
    if (isRange(a)) return a.minutesLow! < 1 ? `menos de ${a.minutesHigh} min` : `${a.minutesLow} a ${a.minutesHigh} min`;
    if (a.minutesRemaining < 1) return isUnsure(a) ? '' : 'llegando';
    return `${a.approximate || isUnsure(a) ? 'unos ' : ''}${a.minutesRemaining} min`;
}

/**
 * Short form for cards and lists: "llegando", "7 min", "unos 7 min", "5 a 9 min". Words, not
 * symbols: an assistant may read this aloud, and "≈" or "–" do not survive text-to-speech.
 */
export function whenShort(a: ArrivalTiming): string {
    const minutes = shortMinutes(a);
    if (!isUnsure(a)) return minutes;
    return minutes ? `${minutes}, ${UNCONFIRMED}` : UNCONFIRMED;
}

/**
 * The two texts of a screen row. A doubtful or lost bus gets no clock time, which would look
 * exact; "sin confirmar" takes that small slot, as beside the minutes it does not fit.
 */
export function rowTiming(a: ArrivalTiming, now?: number): { when: string; clock: string } {
    if (!isUnsure(a)) return { when: whenShort(a), clock: arrivalClock(a.minutesRemaining, now) };
    const minutes = shortMinutes(a);
    return minutes ? { when: minutes, clock: UNCONFIRMED } : { when: UNCONFIRMED, clock: '' };
}

/** One sentence per bus, soonest first: "Línea 4 llega en 3 minutos. Línea 13 está llegando." */
export function arrivalsSentence(arrivals: (ArrivalTiming & { lineId: string })[], max = 4): string {
    return arrivals
        .slice(0, max)
        .map(a => `Línea ${a.lineId} ${whenPhrase(a)}.`)
        .join(' ');
}

/**
 * "Hay un corte de tráfico en Calle Toro: puede haber desvíos." for the streets closed along the
 * route of the buses read out; empty when there are none. At most two streets are named.
 */
export function closuresSentence(arrivals: { closures?: string[] }[]): string {
    // "C/ Toro" would be read letter by letter.
    const streets = [...new Set(arrivals.flatMap(a => a.closures ?? []).map(spokenStopName))];
    if (!streets.length) return '';
    if (streets.length === 1) return `Hay un corte de tráfico en ${streets[0]}: puede haber desvíos.`;
    const named = streets.slice(0, 2).join(' y ');
    const more = streets.length > 2 ? ` y ${streets.length - 2} más` : '';
    return `Hay cortes de tráfico en ${named}${more}: puede haber desvíos.`;
}

/**
 * The warning for the doubtful and lost buses read out; empty when all are ok. A line with one
 * of each is only named as lost, the worse of the two.
 */
export function doubtSentence(arrivals: { lineId: string; status?: ArrivalTiming['status'] }[]): string {
    const linesWith = (status: 'doubtful' | 'lost') =>
        [...new Set(arrivals.filter(a => a.status === status).map(a => a.lineId))];
    const lost = linesWith('lost');
    const doubtful = linesWith('doubtful').filter(line => !lost.includes(line));
    const listed = (lines: string[]) => lines.length === 1
        ? lines[0]
        : `${lines.slice(0, -1).join(', ')} y ${lines.at(-1)}`;

    const sentences: string[] = [];
    if (doubtful.length) {
        const one = doubtful.length === 1;
        sentences.push(`Ojo con ${one ? 'la línea' : 'las líneas'} ${listed(doubtful)}: la hora oficial no cuadra con la posición ${one ? 'del autobús' : 'de los autobuses'}, así que es un cálculo aproximado.`);
    }
    if (lost.length) {
        sentences.push(lost.length === 1
            ? `La línea ${lost[0]} ha desaparecido de la lista oficial sin que la hayamos visto llegar: puede tardar más o no pasar.`
            : `Las líneas ${listed(lost)} han desaparecido de la lista oficial sin que las hayamos visto llegar: pueden tardar más o no pasar.`);
    }
    return sentences.join(' ');
}

/**
 * The clock time a bus is due, for screens: "14:32", in Salamanca's time (where the bus is) and
 * in 24-hour form, as Spain writes times. Alexa does not tell skills whether a device is set to
 * 12 or 24 hours. Worked out from the minutes shown beside it, so the two always agree.
 */
export function arrivalClock(minutes: number, now: number = Date.now()): string {
    return new Intl.DateTimeFormat('es-ES', {
        timeZone: 'Europe/Madrid', hour: '2-digit', minute: '2-digit', hour12: false,
    }).format(new Date(now + Math.max(0, minutes) * 60_000));
}
