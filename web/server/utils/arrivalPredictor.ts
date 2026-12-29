import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { archive } from './observationArchive.ts'
import { ArrivalModel, type ArrivalPrediction, type ObservedArrival, type PredictQuery } from './arrivalModel.ts'

/**
 * The server's one arrival model: learns from every stop the server reads, predicts for every
 * answer it gives. Kept in NUXT_DATA_DIR (the volume that survives deploys) and saved every two
 * minutes; a restart loses at most that much learning.
 */

const DATA_DIR = process.env.NUXT_DATA_DIR || '/data'
const FILE = join(DATA_DIR, 'arrival-model.json')
const SAVE_EVERY_MS = 2 * 60_000

let model: ArrivalModel | null = null
let dirty = false
let warned = false

function load(): ArrivalModel {
    try {
        if (existsSync(FILE)) {
            const loaded = ArrivalModel.fromJSON(JSON.parse(readFileSync(FILE, 'utf8')))
            console.log(`[ArrivalModel] Loaded ${FILE}: ${loaded.stats().samples} samples`)
            return loaded
        }
    } catch (error) {
        console.warn(`[ArrivalModel] Could not read ${FILE}, starting empty:`, (error as Error).message)
    }
    return new ArrivalModel()
}

/** Saves run one after another: the timer and the shutdown hook can ask at the same moment. */
let saving: Promise<void> = Promise.resolve()
function save(): Promise<void> {
    saving = saving.then(writeModel)
    return saving
}

async function writeModel(): Promise<void> {
    if (!dirty || !model) return
    dirty = false
    try {
        mkdirSync(DATA_DIR, { recursive: true })
        const tmp = `${FILE}.tmp`
        await writeFile(tmp, JSON.stringify(model.toJSON()))
        await rename(tmp, FILE)
    } catch (error) {
        dirty = true
        if (!warned) {
            warned = true
            console.warn(`[ArrivalModel] Could not save to ${FILE} (learning stays in memory):`, (error as Error).message)
        }
    }
}

export function arrivalModel(): ArrivalModel {
    if (!model) {
        model = load()
        const timer = setInterval(() => { void save() }, SAVE_EVERY_MS)
        timer.unref?.()
    }
    return model
}

export function learnFromStop(stopId: string, arrivals: ObservedArrival[], observedAt: number): void {
    const detections = arrivalModel().observe(stopId, arrivals, observedAt)
    for (const d of detections) {
        archive('arrival', {
            t: Math.round(d.arrivedAt), s: d.stopId, l: d.lineId, v: d.vehicleRef, d: d.samples[0]?.direction, how: d.how,
            e: d.samples.map(s => [Math.round(s.horizonMin * 10) / 10, Math.round(s.errorS)]),
        })
    }
    if (detections.some(d => d.samples.length)) dirty = true
}

export function predictArrival(query: PredictQuery): ArrivalPrediction {
    return arrivalModel().predict(query)
}

export function saveArrivalModelNow(): Promise<void> {
    dirty = true
    return save()
}
