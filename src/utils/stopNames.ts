/**
 * Street names as the bus catalogue writes them, as people say them, and as OpenStreetMap writes
 * them, brought to one form.
 *
 * The SIRI catalogue abbreviates: "C/mno. Miranda, 55", "Avda. Lasalle, fren. 95",
 * "Pº. Canalejas, 12", "Gta. Ruta de la Plata, s/n". People say "camino de Miranda 55", Alexa
 * transcribes "calle pico jalama" or "juan pablo segundo", and OpenStreetMap writes
 * "Calle Camino de Miranda". Read raw, Alexa says "ce barra eme ene o" and a search for "camino
 * miranda" finds nothing.
 *
 * THIS FILE EXISTS TWICE, byte for byte: src/utils/stopNames.ts (the skill) and
 * web/shared/utils/stopNames.ts (the website, client and server). The two builds do not share a
 * source tree; test/stopNames.test.ts fails when the copies drift. Keep it free of imports.
 */

/** Abbreviated street types at the start of a catalogue name, longest first. */
const TYPE_ABBREVIATIONS: [RegExp, string][] = [
    [/^c\/\s*mno\.?\s*/i, 'Camino '],
    [/^c\/\s*no\.?\s*/i, 'Camino '],
    [/^cmno\.?\s+/i, 'Camino '],
    [/^c\/\s*/i, 'Calle '],
    [/^cl?\.\s*/i, 'Calle '],
    [/^avda\.?\s+/i, 'Avenida '],
    [/^avd?\.\s*/i, 'Avenida '],
    [/^av\s+/i, 'Avenida '],
    [/^p[º°ª]\.?\s*/i, 'Paseo '],
    [/^p[o]\.\s*/i, 'Paseo '],
    [/^pso\.?\s+/i, 'Paseo '],
    [/^pza\.?\s+/i, 'Plaza '],
    [/^pl\.\s*/i, 'Plaza '],
    [/^ctra\.?\s+/i, 'Carretera '],
    [/^g?lta\.?\s+/i, 'Glorieta '],
    [/^gta\.?\s+/i, 'Glorieta '],
    [/^rda\.?\s+/i, 'Ronda '],
    [/^trav?\.\s*/i, 'Travesía '],
    [/^urb\.\s*/i, 'Urbanización '],
];

/** Lower-case words that name a kind of street, in any of their spellings. */
const STREET_TYPE_WORDS = new Set([
    'c', 'cl', 'calle', 'avda', 'av', 'avd', 'avenida', 'p', 'po', 'pso', 'paseo', 'pza', 'pl', 'plaza',
    'plazuela', 'mno', 'cmno', 'cno', 'camino', 'ctra', 'carretera', 'rda', 'ronda', 'glta', 'gta',
    'glorieta', 'trav', 'travesia', 'cuesta', 'callejon', 'calleja', 'pasaje', 'urb', 'urbanizacion',
    'canada', 'cañada', 'cordel', 'prolongacion', 'via',
]);

/** Words that carry no meaning for matching: articles, "número", "frente", "parada". */
const FILLER_WORDS = new Set([
    'de', 'del', 'la', 'las', 'los', 'el', 'y', 'e', 'a', 'al', 'en', 'n', 'no', 'nº', 'num', 'numero',
    'sn', 's', 'fren', 'frente', 'esq', 'esquina', 'parada', 'paradas', 'cerca', 'junto',
]);

/** "Juan Pablo II", "Juan Pablo segundo" and "Juan Pablo 2" are one street. */
const NUMBER_WORDS: Record<string, string> = {
    i: '1', ii: '2', iii: '3', iv: '4', v: '5', vi: '6', vii: '7', viii: '8', ix: '9', x: '10', xi: '11', xii: '12', xiii: '13',
    primero: '1', segundo: '2', tercero: '3', cuarto: '4', quinto: '5', sexto: '6', septimo: '7', octavo: '8',
    noveno: '9', decimo: '10', undecimo: '11', duodecimo: '12',
    uno: '1', dos: '2', tres: '3', cuatro: '4', cinco: '5', seis: '6', siete: '7', ocho: '8', nueve: '9',
    diez: '10', once: '11', doce: '12', trece: '13',
};

/** Spoken cardinals, for a house number said in words ("camino de miranda cincuenta y cinco"). */
const CARDINALS: Record<string, number> = {
    un: 1, uno: 1, una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9,
    diez: 10, once: 11, doce: 12, trece: 13, catorce: 14, quince: 15, dieciseis: 16, diecisiete: 17,
    dieciocho: 18, diecinueve: 19, veinte: 20, veintiuno: 21, veintiun: 21, veintidos: 22, veintitres: 23,
    veinticuatro: 24, veinticinco: 25, veintiseis: 26, veintisiete: 27, veintiocho: 28, veintinueve: 29,
    treinta: 30, cuarenta: 40, cincuenta: 50, sesenta: 60, setenta: 70, ochenta: 80, noventa: 90,
    cien: 100, ciento: 100, doscientos: 200, trescientos: 300, cuatrocientos: 400, quinientos: 500,
    seiscientos: 600, setecientos: 700, ochocientos: 800, novecientos: 900,
};

/**
 * A house number at the end of what was said, in digits or in words, and the words before it:
 * ["gran", "via", "cuarenta"] → 40 and ["gran", "via"]. At least one word is always left.
 */
function splitTrailingNumber(tokens: string[]): { tokens: string[]; number: number | null } {
    const last = tokens[tokens.length - 1];
    if (tokens.length > 1 && last !== undefined && /^\d{1,4}$/.test(last)) {
        return { tokens: tokens.slice(0, -1), number: Number(last) };
    }
    let i = tokens.length;
    let total = 0;
    let words = 0;
    while (i > 1) {
        const word = tokens[i - 1]!;
        if (word === 'y' && words > 0) { i--; continue; }
        const value = CARDINALS[word];
        if (value === undefined) break;
        total += value;
        words++;
        i--;
    }
    if (!words || tokens[i] === 'y') return { tokens, number: null };
    return { tokens: tokens.slice(0, i), number: total };
}

/** How a regnal number is read: ordinal up to ten, cardinal after ("Alfonso noveno", "Pío doce"). */
const ROMAN_SPOKEN: Record<string, string> = {
    I: 'primero', II: 'segundo', III: 'tercero', IV: 'cuarto', V: 'quinto', VI: 'sexto', VII: 'séptimo',
    VIII: 'octavo', IX: 'noveno', X: 'décimo', XI: 'once', XII: 'doce', XIII: 'trece',
};

/** Accent- and case-insensitive form: "Jálama" → "jalama". Keeps "ñ". */
export function foldText(text: string): string {
    return text
        .normalize('NFD')
        .replace(/n\u0303/g, '\u0000')
        .replace(/N\u0303/g, '\u0000')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/\u0000/g, 'ñ')
        .toLowerCase()
        .trim();
}

/**
 * The catalogue name with its abbreviations written out, for screens and for speech:
 * "C/mno. Miranda, 55" → "Camino Miranda, 55"; "Avda. Lasalle, fren. 95" → "Avenida Lasalle, frente al 95".
 */
export function expandStopName(name: string): string {
    let text = String(name ?? '').replace(/\s+/g, ' ').trim();
    for (const [pattern, full] of TYPE_ABBREVIATIONS) {
        if (pattern.test(text)) {
            text = text.replace(pattern, full);
            break;
        }
    }
    return text
        // "Avda. De Los Maristas" → "Avenida de los Maristas".
        .replace(/ (?:De|Del)(?: (?:La|Las|Los|El))?(?= )/g, m => m.toLowerCase())
        .replace(/\bfren(?:te)?\.\s*(?=\d)/gi, 'frente al ')
        .replace(/\bfrente\s+(?=\d)/gi, 'frente al ')
        .replace(/\bfren\.\s*/gi, 'frente ')
        .replace(/\s+,/g, ',')
        .trim();
}

/** As Alexa should say it: abbreviations out, "s/n" as words, kings' numbers as Spanish reads them. */
export function spokenStopName(name: string): string {
    return expandStopName(name)
        .replace(/\bs\/n\b/gi, 'sin número')
        .replace(/(\p{Lu}\p{Ll}+) (I{1,3}|IV|VI{0,3}|IX|XI{0,3}|X)(?![\p{L}\p{N}])/gu, (_, who: string, roman: string) =>
            `${who} ${ROMAN_SPOKEN[roman] ?? roman}`)
        // "Eco-Raya" → "Eco Raya"; a range of numbers keeps its dash.
        .replace(/(\p{L})-(\p{L})/gu, '$1 $2');
}

function rawTokens(text: string): string[] {
    return foldText(expandStopName(text))
        .replace(/[^a-z0-9ñ]+/g, ' ')
        .split(' ')
        .filter(Boolean);
}

/**
 * The words that identify a street, with the type, articles and house number dropped:
 * "C/mno. Miranda, 55" → ["miranda"]; "la calle del Pico de Jálama" → ["pico", "jalama"];
 * "Avda. Juan Pablo II, frente 46" → ["juan", "pablo", "2"].
 */
export function placeTokens(text: string): string[] {
    const beforeComma = String(text ?? '').split(',')[0] ?? '';
    // A trailing number is the house number ("camino miranda 55", "gran via cuarenta").
    const tokens = splitTrailingNumber(rawTokens(beforeComma)).tokens;
    // Leading types and fillers, interleaved: "la calle del camino de ...".
    let start = 0;
    while (start < tokens.length - 1 && (STREET_TYPE_WORDS.has(tokens[start]!) || FILLER_WORDS.has(tokens[start]!))) start++;
    const core = tokens.slice(start)
        .filter(w => !FILLER_WORDS.has(w))
        .map(w => NUMBER_WORDS[w] ?? w);
    // Never down to nothing: "Calle La Paz" keeps "paz", "Plaza" alone keeps "plaza".
    return core.length ? core : tokens.slice(-1);
}

/** The house number: "Calle Toro 12, 3ºB" → 12; "Avda. Lasalle, fren. 95" → 95; "s/n" → null. */
export function placeHouseNumber(text: string): number | null {
    const folded = foldText(String(text ?? ''));
    const [street = '', ...rest] = folded.split(',');
    // An address: the number ends the street part ("calle gran via 40, 3ºb", "gran via cuarenta").
    const trailing = street.match(/[a-zñ]\.?\s+(?:n[ºo.]?\s*)?(\d{1,4})\s*$/);
    if (trailing) return Number(trailing[1]);
    const spoken = splitTrailingNumber(rawTokens(street));
    if (spoken.number !== null) return spoken.number;
    // A catalogue name: the number follows the comma ("c/ gran via, 38", "avda. lasalle, fren. 95").
    const afterComma = rest.join(',').match(/^\s*(?:(?:fren(?:te)?\.?|n[ºo.]?|num\.?)\s*)?(\d{1,4})\b/);
    return afterComma ? Number(afterComma[1]) : null;
}

function editDistance(a: string, b: string, max: number): number {
    if (Math.abs(a.length - b.length) > max) return max + 1;
    let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
        const current = [i];
        let best = i;
        for (let j = 1; j <= b.length; j++) {
            const cost = a[i - 1] === b[j - 1] ? 0 : 1;
            current[j] = Math.min(previous[j]! + 1, current[j - 1]! + 1, previous[j - 1]! + cost);
            best = Math.min(best, current[j]!);
        }
        if (best > max) return max + 1;
        previous = current;
    }
    return previous[b.length]!;
}

/** 3: every word exact; 2: some only as a beginning ("grav" → "gran"); 1: some misheard; 0: no. */
export type MatchTier = 0 | 1 | 2 | 3;

function tokenTier(said: string, name: string): MatchTier {
    if (said === name) return 3;
    if (said.length >= 3 && name.startsWith(said)) return 2;
    if (/^\d+$/.test(said) || /^\d+$/.test(name)) return 0;
    const allowed = said.length >= 8 ? 2 : said.length >= 5 ? 1 : 0;
    if (allowed && editDistance(said, name, allowed) <= allowed) return 1;
    return 0;
}

/**
 * How well what was said names this place: every word said must be one of the place's words
 * (in any order), exactly, as its beginning, or nearly. Extra words in the place are fine.
 */
export function matchPlace(saidTokens: string[], placeTokensList: string[]): MatchTier {
    if (!saidTokens.length || !placeTokensList.length) return 0;
    let tier: MatchTier = 3;
    const free = [...placeTokensList];
    for (const said of saidTokens) {
        let best: MatchTier = 0;
        let at = -1;
        free.forEach((word, i) => {
            const t = tokenTier(said, word);
            if (t > best) { best = t; at = i; }
        });
        if (!best) return 0;
        free.splice(at, 1);
        if (best < tier) tier = best;
    }
    return tier;
}

/** One spelling per kind of street, so "Avda." and "avenida" compare equal. */
const CANONICAL_TYPE: Record<string, string> = {
    c: 'calle', cl: 'calle', calle: 'calle', calleja: 'calle', callejon: 'calle',
    avda: 'avenida', av: 'avenida', avd: 'avenida', avenida: 'avenida',
    p: 'paseo', po: 'paseo', pso: 'paseo', paseo: 'paseo',
    pza: 'plaza', pl: 'plaza', plaza: 'plaza', plazuela: 'plaza',
    mno: 'camino', cmno: 'camino', cno: 'camino', camino: 'camino',
    ctra: 'carretera', carretera: 'carretera',
    glta: 'glorieta', gta: 'glorieta', glorieta: 'glorieta',
    rda: 'ronda', ronda: 'ronda', trav: 'travesia', travesia: 'travesia', cuesta: 'cuesta', pasaje: 'pasaje',
};

/**
 * Every kind of street named before the name itself: "Calle Camino de Miranda" → ["calle",
 * "camino"] (OpenStreetMap writes it so; the catalogue says "C/mno. Miranda"); "Pº. Canalejas" →
 * ["paseo"]; "Gran Vía" → [].
 */
export function placeTypes(text: string): string[] {
    const types: string[] = [];
    for (const word of rawTokens(String(text ?? '').split(',')[0] ?? '')) {
        const type = CANONICAL_TYPE[word];
        if (type) { if (!types.includes(type)) types.push(type); continue; }
        if (!FILLER_WORDS.has(word)) break;
    }
    return types;
}

/** The first kind of street named: "la calle del Pico" → "calle"; none → null. */
export function placeType(text: string): string | null {
    return placeTypes(text)[0] ?? null;
}

/**
 * How well a query names a place, as one number (higher is better, 0 is no match): the match
 * tier first, then fewer words beyond those said ("plaza españa" is Plaza España before
 * Avenida Reyes de España), and the same kind of street when the query named one ("plaza mayor"
 * is not Calle Mayor de Chamberí).
 */
export function placeScore(said: string[], saidTypes: string[], words: string[], types: string[]): number {
    const tier = matchPlace(said, words);
    if (!tier) return 0;
    const extra = Math.max(0, words.length - said.length);
    // Only a clash when no kind is shared: "Calle Camino de Miranda" is the camino of "C/mno. Miranda".
    const typeClash = saidTypes.length && types.length && !saidTypes.some(t => types.includes(t)) ? 3 : 0;
    return Math.max(1, tier * 10 - Math.min(extra, 3) * 2 - typeClash);
}

export interface RankedStop<S> {
    stop: S;
    tier: MatchTier;
    /** placeScore of the stop's name against the query. */
    score: number;
    /** Difference between house numbers, when both are known: a rough stand-in for distance. */
    numberGap: number | null;
}

/**
 * Stops whose street is the one asked for, best first by placeScore, then the closest house
 * number, then the shortest name.
 */
export function rankStopsByName<S extends { id: string | number; name: string }>(
    stops: S[], query: string, limit: number,
): RankedStop<S>[] {
    const said = placeTokens(query);
    if (!said.length || said.join('').length < 3) return [];
    const saidTypes = placeTypes(query);
    const number = placeHouseNumber(query);
    return stops
        .map(stop => {
            const words = placeTokens(stop.name);
            const tier = matchPlace(said, words);
            const score = tier ? placeScore(said, saidTypes, words, placeTypes(stop.name)) : 0;
            const stopNumber = tier ? placeHouseNumber(stop.name) : null;
            return {
                stop,
                tier,
                score,
                numberGap: number !== null && stopNumber !== null ? Math.abs(number - stopNumber) : null,
            };
        })
        .filter(r => r.tier > 0)
        .sort((a, b) => (b.score - a.score)
            || ((a.numberGap ?? Infinity) - (b.numberGap ?? Infinity))
            || (a.stop.name.length - b.stop.name.length))
        .slice(0, limit);
}
