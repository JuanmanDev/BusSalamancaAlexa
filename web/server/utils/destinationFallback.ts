/**
 * Where a bus is heading when SIRI does not say. Both of its sources can answer an arrival with an
 * empty destination (the JSON API's `directionName` and SOAP's `DestinationName` come back empty
 * for some lines), and the page then reads "Destino desconocido". The line catalogue knows each
 * direction's name ("Los Alcaldes (298) > Hospitales (39)") and its stops, which is enough to say
 * where a bus calling at a given stop can be going. Pure, so it is tested with plain Node.
 */

export interface CatalogueDirection {
    name?: string
    stops?: { id: string | number, order?: number }[]
}

const ENTITIES: Record<string, string> = { gt: '>', lt: '<', amp: '&', quot: '"', apos: "'" }

/** The catalogue ships names with their HTML entities ("&gt;"), sometimes escaped twice. */
export function decodeEntities(text: string): string {
    let out = text
    for (let i = 0; i < 2; i++) {
        out = out.replace(/&(?:#(\d+)|#x([0-9a-f]+)|([a-z]+));/gi, (whole, dec, hex, name) => {
            if (dec) return String.fromCodePoint(Number(dec))
            if (hex) return String.fromCodePoint(parseInt(hex, 16))
            return ENTITIES[String(name).toLowerCase()] ?? whole
        })
    }
    return out
}

/** "Los Alcaldes (298) &gt; Hospitales (39)" → "Hospitales": the end of the direction, without the stop id. */
export function directionEnd(directionName: string | undefined): string {
    const decoded = decodeEntities(directionName ?? '')
    if (!decoded.includes('>')) return ''
    const last = decoded.split('>').pop() ?? ''
    return last.replace(/\(\s*\d+\s*\)/g, '').replace(/\s+/g, ' ').trim()
}

export interface FallbackDestination {
    /** The one place buses of this line leaving this stop head to; '' when there is none or it is ambiguous. */
    destination: string
    /** The stop is where every direction of the line ends: the bus arriving is finishing its trip. */
    terminus: boolean
}

/**
 * The destination of a line's buses at a stop, from the directions that call there and do not
 * end there. One distinct destination → it. None because the stop is the end of all of them →
 * `terminus`. Several different destinations (a stop shared by two branches) → nothing: guessing
 * would be worse than saying nothing.
 */
export function fallbackDestination(directions: CatalogueDirection[] | undefined, stopId: string): FallbackDestination {
    // Stops in travel order: the catalogue gives each its `order`, the array is not guaranteed sorted.
    const ordered = (directions ?? []).map(d => ({
        ...d,
        stops: [...(d.stops ?? [])].sort((a, b) => (a.order ?? 0) - (b.order ?? 0)),
    }))
    const serving = ordered.filter(d => d.stops.some(s => String(s.id) === stopId))
    if (!serving.length) return { destination: '', terminus: false }

    const heading = new Map<string, string>()
    for (const d of serving) {
        const stops = d.stops
        if (String(stops[stops.length - 1]?.id) === stopId) continue
        const end = directionEnd(d.name)
        if (end) heading.set(end.toLocaleLowerCase('es'), end)
    }

    if (heading.size === 1) return { destination: [...heading.values()][0]!, terminus: false }
    return { destination: '', terminus: heading.size === 0 && serving.every(d => String(d.stops.at(-1)?.id) === stopId) }
}
