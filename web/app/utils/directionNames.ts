/** Names of the directions of a line, as the catalogue writes them. Pure, tested with plain Node. */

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
