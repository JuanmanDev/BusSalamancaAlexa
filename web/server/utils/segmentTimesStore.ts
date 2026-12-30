import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import seed from '../assets/segment-times.json' with { type: 'json' }
import { SegmentTimes } from './segmentTimes.ts'

/**
 * The server's one set of times between stops. It starts from the ones that come with the app
 * (server/assets/segment-times.json, written by scripts/segment-times.mjs from the history)
 * and goes on learning from every reading; kept in NUXT_DATA_DIR, which survives deploys.
 */
const DATA_DIR = process.env.NUXT_DATA_DIR || '/data'
const FILE = join(DATA_DIR, 'segment-times.json')
const SAVE_EVERY_MS = 5 * 60_000

let times: SegmentTimes | null = null
let dirty = false
let warned = false

function load(): SegmentTimes {
    try {
        if (existsSync(FILE)) return SegmentTimes.fromJSON(JSON.parse(readFileSync(FILE, 'utf8')))
    } catch (error) {
        console.warn(`[SegmentTimes] Could not read ${FILE}, starting from the ones of the app:`, (error as Error).message)
    }
    return SegmentTimes.fromJSON(seed)
}

export function segmentTimes(): SegmentTimes {
    if (!times) {
        times = load()
        setInterval(() => { void saveSegmentTimes() }, SAVE_EVERY_MS).unref?.()
    }
    return times
}

export function learnSegment(...seen: Parameters<SegmentTimes['observe']>): void {
    if (segmentTimes().observe(...seen)) dirty = true
}

/** One at a time: the timer and the shutdown hook can ask at the same moment. */
let saving: Promise<void> = Promise.resolve()
export function saveSegmentTimes(): Promise<void> {
    return saving = saving.then(async () => {
        if (!dirty || !times) return
        dirty = false
        try {
            mkdirSync(DATA_DIR, { recursive: true })
            await writeFile(`${FILE}.tmp`, JSON.stringify(times))
            await rename(`${FILE}.tmp`, FILE)
        } catch (error) {
            dirty = true
            if (!warned) console.warn(`[SegmentTimes] Could not save to ${FILE} (learning stays in memory):`, (error as Error).message)
            warned = true
        }
    })
}
