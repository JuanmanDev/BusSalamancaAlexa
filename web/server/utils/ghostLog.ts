import { appendFile, rename, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { archive } from './observationArchive.ts'

/**
 * What happened to each ghost bus, one JSON line per change, in NUXT_DATA_DIR/ghost-buses.jsonl:
 * the arrival model only keeps arrivals, so without this a bus that never came leaves no trace.
 * Bounded: past MAX_BYTES the file becomes `.1` and a new one starts. The history keeps them all.
 */
const FILE = join(process.env.NUXT_DATA_DIR || '/data', 'ghost-buses.jsonl')
const MAX_BYTES = 1_000_000

export type GhostEvent = 'doubtful' | 'lost' | 'back' | 'gone'

let writing: Promise<void> = Promise.resolve()

export function logGhost(event: GhostEvent, stopId: string, arrival: any, extra: Record<string, unknown> = {}): void {
    const line = JSON.stringify({
        at: new Date().toISOString(), event, stopId, lineId: arrival.lineId, vehicleRef: arrival.vehicleRef,
        expected: arrival.expectedArrivalTime, ...extra,
    })
    archive('ghost', { t: Date.now(), event, s: stopId, l: arrival.lineId, v: arrival.vehicleRef, expected: arrival.expectedArrivalTime, ...extra })
    writing = writing.then(async () => {
        const size = await stat(FILE).then(s => s.size, () => 0)
        if (size > MAX_BYTES) await rename(FILE, `${FILE}.1`)
        await appendFile(FILE, `${line}\n`)
    }).catch(() => { /* no data directory (development): the log is a convenience */ })
}
