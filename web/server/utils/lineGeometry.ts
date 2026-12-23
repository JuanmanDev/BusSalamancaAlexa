import streets from '../assets/streets.json' with { type: 'json' }
import { loadLines, loadStops } from './catalogues'
import type { LatLng } from './mapFrame'
import { createStreetRouter, type StreetData } from './streetRouter'

export interface DirectionShape {
    id: string
    points: LatLng[]
    /** The stops of the direction, in order, and where in `points` each one is. */
    stops: string[]
    at: number[]
}

export type LineShapes = Record<string, DirectionShape[]>

let built: { key: string, shapes: Promise<LineShapes> } | null = null

/**
 * The streets every line runs along. Worked out here from the stops and the street network, about
 * a second for the whole city, and kept until the stops or the lines change.
 */
export async function lineShapes(): Promise<LineShapes> {
    // Through the catalogue layer rather than SIRI directly: it answers from the last good copy.
    const [lines, stops] = await Promise.all([loadLines(), loadStops()])
    if (!lines.length || !stops.length) throw new Error('Line or stop catalogue unavailable upstream')

    const places = new Map<string, LatLng>()
    for (const s of stops as any[]) {
        if (s.latitude && s.longitude) places.set(String(s.id), { lat: s.latitude, lng: s.longitude })
    }
    const directions: { line: string, id: string, stops: string[] }[] = (lines as any[]).flatMap(line => (line.directions ?? []).map((dir: any, i: number) => ({
        line: String(line.id),
        id: String(dir.id || i),
        stops: (dir.stops ?? []).map((s: any) => String(s.id)).filter((id: string) => places.has(id)) as string[],
    }))).filter((d: { stops: string[] }) => d.stops.length > 1)

    const key = JSON.stringify(directions.map(d => [d.line, d.id, d.stops.map(id => [id, places.get(id)])]))
    if (built?.key !== key) {
        const shapes = build(directions, places)
        const mine = built = { key, shapes }
        shapes.catch(() => { if (built === mine) built = null })
    }
    return built.shapes
}

async function build(directions: { line: string, id: string, stops: string[] }[], places: Map<string, LatLng>): Promise<LineShapes> {
    const started = Date.now()
    const route = createStreetRouter(streets as unknown as StreetData)
    const shapes: LineShapes = {}
    let straight = 0
    for (const { line, id, stops } of directions) {
        const { points, at, straightLegs } = route(stops.map(stop => places.get(stop)!))
        straight += straightLegs
        ;(shapes[line] ??= []).push({ id, points, stops, at })
        // Up to 60 ms each: let waiting requests through in between.
        await new Promise(resolve => setImmediate(resolve))
    }
    console.log(`[shapes] ${directions.length} directions drawn in ${Date.now() - started} ms, ${straight} legs straight`)
    return shapes
}
