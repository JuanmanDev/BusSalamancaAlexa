/**
 * How every voice of the app says when a bus comes: the classic skill, the Alexa+ Action API and
 * the MCP server. The numbers themselves are not computed here: they come from the web app's
 * arrival model (web/server/utils/stopArrivals.ts → presentArrivals), the same that the web page
 * shows, so all of them say the same arrival. This file only turns them into words:
 * Spanish unless another language's texts are passed in.
 */
import { es, type Messages } from '../i18n/index.js';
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

function isUnsure(a: ArrivalTiming): boolean {
    return a.status === 'doubtful' || a.status === 'lost';
}

function isRange(a: ArrivalTiming): boolean {
    return a.minutesLow != null && a.minutesHigh != null && a.minutesHigh > a.minutesLow;
}

/** "llega en 7 minutos", "llega en unos 7 minutos", "llega en 5 a 9 minutos", "está llegando". A doubtful or lost bus "podría llegar". */
export function whenPhrase(a: ArrivalTiming, t: Messages = es): string {
    const unsure = isUnsure(a);
    if (isRange(a)) {
        return a.minutesLow! < 1 ? t.lessThan(a.minutesHigh!, unsure) : t.between(a.minutesLow!, a.minutesHigh!, unsure);
    }
    if (a.minutesRemaining < 1) return unsure ? t.mightArriveSoon : t.arriving;
    return t.inMinutes(a.minutesRemaining, unsure || !!a.approximate, unsure);
}

/** The minutes alone; empty for a doubtful or lost bus with no time worth giving. */
function shortMinutes(a: ArrivalTiming, t: Messages): string {
    if (isRange(a)) return a.minutesLow! < 1 ? t.shortLessThan(a.minutesHigh!) : t.shortBetween(a.minutesLow!, a.minutesHigh!);
    if (a.minutesRemaining < 1) return isUnsure(a) ? '' : t.shortArriving;
    return t.shortMinutes(a.minutesRemaining, isUnsure(a) || !!a.approximate);
}

/**
 * Short form for cards and lists: "llegando", "7 min", "unos 7 min", "5 a 9 min". Words, not
 * symbols: an assistant may read this aloud, and "≈" or "–" do not survive text-to-speech.
 */
export function whenShort(a: ArrivalTiming, t: Messages = es): string {
    const minutes = shortMinutes(a, t);
    if (!isUnsure(a)) return minutes;
    return minutes ? `${minutes}, ${t.unconfirmed}` : t.unconfirmed;
}

/**
 * The two texts of a screen row. A doubtful or lost bus gets no clock time, which would look
 * exact; "sin confirmar" takes that small slot, as beside the minutes it does not fit.
 */
export function rowTiming(a: ArrivalTiming, now?: number, t: Messages = es): { when: string; clock: string } {
    if (!isUnsure(a)) return { when: whenShort(a, t), clock: arrivalClock(a.minutesRemaining, now) };
    const minutes = shortMinutes(a, t);
    return minutes ? { when: minutes, clock: t.unconfirmed } : { when: t.unconfirmed, clock: '' };
}

/** One sentence per bus, soonest first: "Línea 4 llega en 3 minutos. Línea 13 está llegando." */
export function arrivalsSentence(arrivals: (ArrivalTiming & { lineId: string })[], max = 4, t: Messages = es): string {
    return arrivals
        .slice(0, max)
        .map(a => t.lineSentence(a.lineId, whenPhrase(a, t)))
        .join(' ');
}

/**
 * "Hay un corte de tráfico en Calle Toro: puede haber desvíos." for the streets closed along the
 * route of the buses read out; empty when there are none. At most two streets are named.
 */
export function closuresSentence(arrivals: { closures?: string[] }[], t: Messages = es): string {
    // "C/ Toro" would be read letter by letter.
    const streets = [...new Set(arrivals.flatMap(a => a.closures ?? []).map(spokenStopName))];
    return streets.length ? t.closures(streets.map(t.place)) : '';
}

/**
 * The warning for the doubtful and lost buses read out; empty when all are ok. A line with one
 * of each is only named as lost, the worse of the two.
 */
export function doubtSentence(arrivals: { lineId: string; status?: ArrivalTiming['status'] }[], t: Messages = es): string {
    const linesWith = (status: 'doubtful' | 'lost') =>
        [...new Set(arrivals.filter(a => a.status === status).map(a => a.lineId))];
    const lost = linesWith('lost');
    const doubtful = linesWith('doubtful').filter(line => !lost.includes(line));
    return [doubtful.length ? t.doubtful(doubtful) : '', lost.length ? t.lost(lost) : ''].filter(Boolean).join(' ');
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
