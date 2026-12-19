/**
 * How every voice of the app says when a bus comes: the classic skill, the Alexa+ Action API and
 * the MCP server. The numbers themselves are not computed here: they come from the web app's
 * arrival model (web/server/utils/stopArrivals.ts → presentArrivals), the same that the web page
 * shows, so all of them say the same arrival. This file only turns them into Spanish.
 */

export interface ArrivalTiming {
    minutesRemaining: number;
    /** A range, when the model is not sure to the minute. */
    minutesLow?: number | null;
    minutesHigh?: number | null;
    /** Say it as approximate. */
    approximate?: boolean;
}

function isRange(a: ArrivalTiming): boolean {
    return a.minutesLow != null && a.minutesHigh != null && a.minutesHigh > a.minutesLow;
}

/** "llega en 7 minutos", "llega en unos 7 minutos", "llega en 5 a 9 minutos", "está llegando". */
export function whenPhrase(a: ArrivalTiming): string {
    if (isRange(a)) {
        return a.minutesLow! < 1
            ? `llega en menos de ${a.minutesHigh} minutos`
            : `llega en ${a.minutesLow} a ${a.minutesHigh} minutos`;
    }
    if (a.minutesRemaining < 1) return 'está llegando';
    if (a.minutesRemaining === 1) return a.approximate ? 'llega en más o menos 1 minuto' : 'llega en 1 minuto';
    return `llega en ${a.approximate ? 'unos ' : ''}${a.minutesRemaining} minutos`;
}

/**
 * Short form for cards and lists: "llegando", "7 min", "unos 7 min", "5 a 9 min". Words, not
 * symbols: an assistant may read this aloud, and "≈" or "–" do not survive text-to-speech.
 */
export function whenShort(a: ArrivalTiming): string {
    if (isRange(a)) return a.minutesLow! < 1 ? `menos de ${a.minutesHigh} min` : `${a.minutesLow} a ${a.minutesHigh} min`;
    if (a.minutesRemaining < 1) return 'llegando';
    return `${a.approximate ? 'unos ' : ''}${a.minutesRemaining} min`;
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
    const streets = [...new Set(arrivals.flatMap(a => a.closures ?? []))];
    if (!streets.length) return '';
    if (streets.length === 1) return `Hay un corte de tráfico en ${streets[0]}: puede haber desvíos.`;
    const named = streets.slice(0, 2).join(' y ');
    const more = streets.length > 2 ? ` y ${streets.length - 2} más` : '';
    return `Hay cortes de tráfico en ${named}${more}: puede haber desvíos.`;
}
