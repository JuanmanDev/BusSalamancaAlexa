/**
 * Salamanca de Transportes' own JSON API — the one behind salamancadetransportes.com's
 * "tiempos de llegada" page.
 *
 * It fronts the same SIRI data as the SOAP service in `siri.ts`, but it is a plain JSON GET that
 * answers in a fraction of a second, and it stayed up when the SOAP host stopped accepting
 * connections. It sits behind Cloudflare, which rejects requests that look like a script (curl's
 * default User-Agent gets a 403), hence the browser-like headers.
 */

import { archive } from './observationArchive.ts'

const SITE_URL = 'https://salamancadetransportes.com'
/**
 * Where the API is called. Defaults to the site itself; TRANSPORTES_BASE_URL can point at a relay
 * (for example a small proxy on another network) if this server's network is ever refused again.
 */
const BASE_URL = (process.env.TRANSPORTES_BASE_URL || SITE_URL).replace(/\/+$/, '')
const TIMEOUT_MS = Number(process.env.TRANSPORTES_TIMEOUT_MS) || 5000

/**
 * A brake for the whole API. Cloudflare answers 403 (or "error code: 1005", a banned network)
 * when it decides we look like a bot, and in October–December 2026 this server kept calling it
 * thousands of times an hour after it had started refusing, which is how a block becomes
 * permanent. After a refusal nothing is sent for BLOCKED_MS; after any other failure (timeout,
 * 5xx) for FAILED_MS. Callers fall back to SOAP meanwhile, as they do for any failure.
 */
const BLOCKED_MS = Number(process.env.TRANSPORTES_BLOCKED_MS) || 10 * 60_000
const FAILED_MS = Number(process.env.TRANSPORTES_FAILED_MS) || 30_000
let pausedUntil = 0
let pauseReason = ''

export class TransportesPaused extends Error { }

/** Whether the API is being left alone right now, and why (for status pages and logs). */
export function transportesPause(): { paused: boolean, until: number, reason: string } {
    return { paused: Date.now() < pausedUntil, until: pausedUntil, reason: pauseReason }
}

function pause(ms: number, reason: string) {
    const until = Date.now() + ms
    if (until <= pausedUntil) return
    // One line per pause, not one per refused call.
    console.warn(`[transportes] pausing calls for ${Math.round(ms / 1000)}s: ${reason}`)
    pausedUntil = until
    pauseReason = reason
}

const HEADERS = {
    'accept': 'application/json, */*',
    'accept-language': 'es',
    'cache-control': 'no-cache',
    'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
    'referer': `${SITE_URL}/tiempos-de-llegada`,
}

/** One GET to the API, through the brake. Throws TransportesPaused without calling while paused. */
export async function getTransportesData(path: string): Promise<any[]> {
    if (Date.now() < pausedUntil) {
        throw new TransportesPaused(`Transportes API paused (${pauseReason})`)
    }

    let response: Response
    try {
        response = await fetch(`${BASE_URL}${path}`, {
            headers: HEADERS,
            signal: AbortSignal.timeout(TIMEOUT_MS),
        })
    } catch (error) {
        pause(FAILED_MS, (error as Error).message)
        throw error
    }

    if (!response.ok) {
        if (response.status === 403 || response.status === 429) {
            const body = await response.text().catch(() => '')
            pause(BLOCKED_MS, `HTTP ${response.status}${body.includes('1005') ? ' (network banned, CF 1005)' : ''}`)
        } else {
            pause(FAILED_MS, `HTTP ${response.status}`)
        }
        throw new Error(`Transportes API error: ${response.status} ${response.statusText} (${path})`)
    }

    const body = await response.json()
    if (!body || !Array.isArray(body.data)) {
        throw new Error(`Transportes API returned an unexpected body for ${path}`)
    }
    return body.data
}

/**
 * `aimedArrival` comes without an offset ("2026-10-28T10:10:00") and is Madrid wall-clock time,
 * while `expectedArrival` carries one ("…+01:00"). Borrowing the latter's offset reads the
 * former correctly, and both always fall on the same side of a DST change in practice.
 */
export function withOffsetOf(local: string | undefined, reference: string | undefined): Date | null {
    if (!local) return null
    if (/[zZ]|[+-]\d\d:?\d\d$/.test(local)) return new Date(local)
    const offset = reference?.match(/[+-]\d\d:\d\d$/)?.[0] ?? 'Z'
    const date = new Date(`${local}${offset}`)
    return isNaN(date.getTime()) ? null : date
}

/** "Zurguén (196) > Capuchinos (317)" → "Capuchinos": where the bus is heading, without stop ids. */
function destinationOf(directionName: string | undefined): string {
    if (!directionName) return ''
    const last = directionName.split('>').pop() ?? ''
    return last.replace(/\(\s*\d+\s*\)/g, '').replace(/\s+/g, ' ').trim()
}

/** The API title-cases names, which turns "Juan Pablo II" into "Juan Pablo Ii". */
function fixRomanNumerals(name: string): string {
    return name.replace(/\b[IVXLC][ivxlc]+\b/g, numeral => numeral.toUpperCase())
}

/** Same shape as `fetchArrivals` in `siri.ts`, so callers cannot tell which source answered. */
export async function fetchTransportesArrivals(stopId: string) {
    const data = await getTransportesData(`/api/siri/arrivals?stop=${encodeURIComponent(stopId)}`)
    const now = Date.now()
    const seconds = (time: Date | null) => (time && !isNaN(time.getTime()) ? Math.round(time.getTime() / 1000) : null)
    const number = (text: unknown) => (Number.isFinite(parseFloat(String(text))) ? parseFloat(String(text)) : null)
    archive('read', {
        t: now, s: stopId, src: 'json', a: data.map((visit: any) => [
            visit.lineCode ?? null, visit.vehicleId ?? null,
            seconds(withOffsetOf(visit.expectedArrival, visit.expectedArrival)), seconds(withOffsetOf(visit.aimedArrival, visit.expectedArrival)),
            number(visit.distance), number(visit.latitude), number(visit.longitude), number(visit.bearing),
            null, destinationOf(visit.directionName), null, number(visit.speed), visit.delay ?? null, null,
        ]),
    })

    return data.map((visit: any) => {
        const expected = withOffsetOf(visit.expectedArrival, visit.expectedArrival)
        const aimed = withOffsetOf(visit.aimedArrival, visit.expectedArrival)
        const expectedDate = expected ?? aimed ?? new Date(now)
        const latitude = parseFloat(visit.latitude)
        const longitude = parseFloat(visit.longitude)

        return {
            lineId: String(visit.lineCode ?? ''),
            lineName: String(visit.lineCode ?? ''),
            destination: destinationOf(visit.directionName),
            expectedArrivalTime: expectedDate.toISOString(),
            aimedArrivalTime: aimed ? aimed.toISOString() : null,
            minutesRemaining: Math.max(0, Math.round((expectedDate.getTime() - now) / 60000)),
            vehicleRef: visit.vehicleId ? String(visit.vehicleId) : null,
            // Metres along the route to the stop, signed: negative once the bus has passed it.
            distance: Number.isFinite(parseFloat(visit.distance)) ? parseFloat(visit.distance) : null,
            location: Number.isFinite(latitude) && Number.isFinite(longitude) && latitude !== 0
                ? { latitude, longitude }
                : undefined,
            // For the map (vehicleEstimate.ts); this source does not say the direction's id.
            track: {
                bearing: parseFloat(visit.bearing) || 0,
                directionId: '',
                distance: Math.abs(parseFloat(visit.distance)) <= 20_000 ? parseFloat(visit.distance) : null,
            },
            isEstimate: !expected,
        }
    }).sort((a, b) => a.minutesRemaining - b.minutesRemaining)
}

/** Same shape as `fetchStops` in `siri.ts`. */
export async function fetchTransportesStops() {
    const data = await getTransportesData('/api/siri/stops')

    return data.map((stop: any) => {
        const latitude = parseFloat(stop.latitude)
        const longitude = parseFloat(stop.longitude)
        return {
            id: String(stop.stopRef ?? ''),
            name: fixRomanNumerals(String(stop.stopName ?? '')),
            latitude: Number.isFinite(latitude) ? latitude : undefined,
            longitude: Number.isFinite(longitude) ? longitude : undefined,
            // Listed once per direction; the SOAP catalogue lists each line once.
            lines: [...new Set<string>((stop.lineRefs ?? []).map(String))],
        }
    }).filter(stop => stop.id)
}
