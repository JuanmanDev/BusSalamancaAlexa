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

/** The verb and the time apart ("llega" + "en 7 minutos"), so that a list can say the verb once. */
function whenParts(a: ArrivalTiming, t: Messages): { verb: string; time: string } {
    const unsure = isUnsure(a);
    const verb = unsure ? t.mightArrive : t.arrives;
    if (isRange(a)) {
        return { verb, time: a.minutesLow! < 1 ? t.lessThan(a.minutesHigh!) : t.between(a.minutesLow!, a.minutesHigh!) };
    }
    if (a.minutesRemaining < 1) return unsure ? { verb, time: t.inAWhile } : { verb: t.arriving, time: '' };
    return { verb, time: t.inMinutes(a.minutesRemaining, unsure || !!a.approximate) };
}

/** "llega en 7 minutos", "llega en unos 7 minutos", "llega en 5 a 9 minutos", "está llegando". A doubtful or lost bus "podría llegar". */
export function whenPhrase(a: ArrivalTiming, t: Messages = es): string {
    const { verb, time } = whenParts(a, t);
    return time ? `${verb} ${time}` : verb;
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

/**
 * All the buses in one sentence, soonest first: "línea 9 llega en 2 minutos, línea 14 en 10 minutos
 * y línea 9 en 23 minutos". The verb is left out only while it stays the same, so a sure bus never
 * borrows the "podría llegar" of the one before it, nor the other way round.
 */
export function arrivalsList(arrivals: (ArrivalTiming & { lineId: string })[], t: Messages = es): string {
    let said = '';
    return t.join(arrivals.map(a => {
        const { verb, time } = whenParts(a, t);
        const phrase = !time ? verb : verb === said ? time : `${verb} ${time}`;
        said = verb;
        return `${t.lineLabel(a.lineId)} ${phrase}`;
    }));
}

export function capitalised(text: string): string {
    return text.charAt(0).toUpperCase() + text.slice(1);
}

/** The list as a sentence of its own: "Línea 4 llega en 3 minutos y línea 13 en 8 minutos." */
export function arrivalsSentence(arrivals: (ArrivalTiming & { lineId: string })[], max = 4, t: Messages = es): string {
    return arrivals.length ? `${capitalised(arrivalsList(arrivals.slice(0, max), t))}.` : '';
}

/**
 * Which buses to read out. Up to `max`, all of them. With more, only the next bus of each line, up
 * to `max` lines; `otherLines` are the lines left unsaid, to be named so the person can ask.
 */
export function chooseSpoken<T extends { lineId: string }>(arrivals: T[], max = 4): { spoken: T[]; otherLines: string[] } {
    if (arrivals.length <= max) return { spoken: arrivals, otherLines: [] };
    const next = arrivals.filter((a, i) => arrivals.findIndex(b => b.lineId === a.lineId) === i);
    return { spoken: next.slice(0, max), otherLines: next.slice(max).map(a => a.lineId) };
}

/** Closer than this, and due soon, a bus is "cerca"; from FAR_M on it is "lejos". */
const NEAR_M = 600;
const FAR_M = 1500;

/**
 * "Ya está cerca, a 300 metros." Empty when the distance is not known, when "está llegando" already
 * says it, or when the bus is beside the stop but not due for long: it is waiting at the terminus
 * or has yet to go round, and "cerca" would send someone running for nothing.
 */
export function distanceSentence(a: ArrivalTiming & { metersAway?: number | null }, t: Messages = es): string {
    if (a.metersAway == null) return '';
    const distance = t.distance(a.metersAway);
    if (a.metersAway >= FAR_M) return t.far(distance);
    if (a.metersAway > NEAR_M) return t.away(distance);
    if (a.minutesRemaining > 5) return '';
    if (isUnsure(a)) return t.away(distance);
    return a.minutesRemaining < 1 && !isRange(a) ? '' : t.near(distance);
}

/** One line: its next bus and how far it is, then the one after. "Línea 9 llega en 2 minutos. Ya está cerca, a 300 metros. El siguiente llega en 23 minutos." */
export function oneLineSentence(buses: (ArrivalTiming & { lineId: string; metersAway?: number | null })[], t: Messages = es): string {
    const [next, following] = buses;
    if (!next) return '';
    return [
        arrivalsSentence([next], 1, t),
        distanceSentence(next, t),
        following ? t.nextBus(whenPhrase(following, t)) : '',
    ].filter(Boolean).join(' ');
}

/**
 * The warnings in a few words, for the answer about a whole stop: which lines may not come and
 * which may be diverted. Asking about one line gives the reasons (doubtSentence, closuresSentence).
 */
export function briefWarnings(arrivals: { lineId: string; status?: ArrivalTiming['status']; closures?: string[] }[], t: Messages = es): string {
    const lines = (test: (a: (typeof arrivals)[number]) => boolean) => [...new Set(arrivals.filter(test).map(a => a.lineId))];
    const lost = lines(a => a.status === 'lost');
    const diverted = lines(a => !!a.closures?.length);
    return [lost.length ? t.mayNotCome(lost) : '', diverted.length ? t.diversions(diverted) : ''].filter(Boolean).join(' ');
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
