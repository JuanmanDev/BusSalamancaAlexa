import { appendFile, mkdir, open, readdir, readFile, rename, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { constants, createGunzip, gzip, zstdCompress, zstdDecompress } from 'node:zlib'
import { madridTime } from './serviceCalendar.ts'

/**
 * Everything the server learns from the feed, kept for good: every answer of every stop, the buses'
 * positions, the arrivals detected, the ghosts, and what riders were told. The arrival model keeps
 * four weeks and a few numbers of each arrival; this is what a question about last winter, or a
 * better model, is answered from. Nothing here is ever deleted.
 *
 * In NUXT_DATA_DIR/history, one JSON object per line, `k` says which kind (see SCHEMA):
 *
 *   2026-12-29.<start>.part.gz   the day under way: once a minute what is new is added as a gzip
 *                                member of its own, so a power cut costs a minute, not the day;
 *   2026/2026-12-29.ndjson.zst   a finished day: its parts together, packed much tighter.
 *
 * Read them with `zcat` and `zstdcat`. Days are Salamanca's.
 */

const ROOT = join(process.env.NUXT_DATA_DIR || '/data', 'history')
const FLUSH_EVERY_MS = 60_000
/** With a disk that does not answer, the oldest lines go before the memory does. */
const MAX_PENDING = 100_000

/** Written at the start of every part: the files explain themselves years from now. */
const SCHEMA = {
    k: 'schema', v: 1,
    read: 'an answer of the feed. t: ms; s: stop; src: soap|json; a: [line, vehicle, expected s, timetable s, metres left, lat, lng, bearing, direction, destination, position recorded s, speed, delay, journey]',
    positions: 'the list of positions. t: ms; a: [vehicle, line, lat, lng, bearing, speed]',
    arrival: 'a bus got to a stop. t: ms; s: stop; l: line; v: vehicle; d: direction; how: at-stop|vanished; e: [minutes ahead, feed error s][]',
    ghost: 'a bus the feed contradicts itself about. t: ms; event; s: stop; l: line; v: vehicle; ...',
    said: 'what riders were told. t: ms; s: stop; a: [line, vehicle, minutes, low, high, approximate, status, basis]',
}

export type ArchiveKind = Exclude<keyof typeof SCHEMA, 'k' | 'v'>

const gzipAsync = promisify(gzip)
const zstdAsync = promisify(zstdCompress)
const unzstdAsync = promisify(zstdDecompress)

let pending: { day: string, line: string }[] = []
let part = newPart()
const opened = new Set<string>()
let timer: ReturnType<typeof setInterval> | null = null
let compactedFor = ''
let lastWriteAt = 0
let dropped = 0
let lastError: string | null = null

/** A new name for each start, and after a failed write: a broken end never has more added to it. */
function newPart(): string {
    return `${Date.now()}-${process.pid}-${Math.random().toString(36).slice(2, 6)}`
}

export function archive(kind: ArchiveKind, record: Record<string, unknown>): void {
    pending.push({ day: madridTime(Date.now()).date, line: JSON.stringify({ k: kind, ...record }) })
    if (pending.length > MAX_PENDING) {
        dropped += pending.length - MAX_PENDING
        pending = pending.slice(-MAX_PENDING)
    }
    if (!timer) {
        timer = setInterval(() => { void flushArchive() }, FLUSH_EVERY_MS)
        timer.unref?.()
    }
}

/** One at a time: the timer and the shutdown hook can ask at the same moment. */
let working: Promise<void> = Promise.resolve()
export function flushArchive(): Promise<void> {
    working = working.then(flush).catch((error) => {
        if (lastError === null) console.warn(`[History] Could not write to ${ROOT} (kept in memory, will retry):`, (error as Error).message)
        lastError = (error as Error).message
    })
    return working
}

async function flush(): Promise<void> {
    const batch = pending
    pending = []
    const days = new Map<string, string[]>()
    for (const { day, line } of batch) {
        const lines = days.get(day)
        if (lines) lines.push(line)
        else days.set(day, [line])
    }
    for (const [day, lines] of days) {
        try {
            await mkdir(ROOT, { recursive: true })
            const name = `${day}.${part}.part.gz`
            const text = (opened.has(name) ? [] : [JSON.stringify(SCHEMA)]).concat(lines).join('\n') + '\n'
            await appendFile(join(ROOT, name), await gzipAsync(text, { level: 9 }))
            opened.add(name)
            lastWriteAt = Date.now()
        } catch (error) {
            part = newPart()
            // Neither this day's lines nor those of the days still to write are lost.
            const left = [...days].slice([...days.keys()].indexOf(day)).flatMap(([d, ls]) => ls.map(line => ({ day: d, line })))
            pending = left.concat(pending)
            throw error
        }
    }
    lastError = null
    const today = madridTime(Date.now()).date
    if (compactedFor !== today) {
        compactedFor = today
        packing = packing.then(() => compactArchive(today))
    }
}

/**
 * On its own: a day takes most of a minute to pack, and nobody waits for it, least of all the last
 * write before shutting down. It only touches parts of days gone by, which get no more lines.
 */
let packing: Promise<void> = Promise.resolve()
export function archivePacked(): Promise<void> {
    return packing
}

const PART = /^(\d{4}-\d\d-\d\d)\..+\.part\.gz$/

/** Packs every finished day that still has parts. Safe to repeat, and to be cut short. */
async function compactArchive(today: string): Promise<void> {
    const days = new Map<string, string[]>()
    for (const name of (await readdir(ROOT).catch(() => [] as string[])).sort()) {
        const day = name.match(PART)?.[1]
        if (day && day < today) days.set(day, [...(days.get(day) ?? []), name])
    }
    for (const [day, names] of days) {
        try {
            await packDay(day, names)
        } catch (error) {
            // Its parts are still there, and still readable.
            console.warn(`[History] Could not pack ${day}, its parts stay:`, (error as Error).message)
        }
    }
}

async function packDay(day: string, names: string[]): Promise<void> {
    const dir = join(ROOT, day.slice(0, 4))
    const file = join(dir, `${day}.ndjson.zst`)
    const pieces: Buffer[] = []
    // Already packed once: lines that came after are added to it.
    const packed = await readFile(file).catch((error) => {
        if (error.code === 'ENOENT') return null
        throw error
    })
    if (packed) pieces.push(await unzstdAsync(packed) as Buffer)
    const damaged = new Set<string>()
    for (const name of names) {
        const { text, whole } = await readPart(join(ROOT, name))
        if (!whole) damaged.add(name)
        pieces.push(text)
    }
    const whole = Buffer.concat(pieces)
    const zst = await zstdAsync(whole, {
        params: {
            [constants.ZSTD_c_compressionLevel]: 19,
            // 32 MB: the same stop comes round every few seconds all day. The usual tools read up to 128 MB.
            [constants.ZSTD_c_windowLog]: 25,
            [constants.ZSTD_c_checksumFlag]: 1,
        },
    }) as Buffer
    if (!(await unzstdAsync(zst) as Buffer).equals(whole)) throw new Error('what was packed does not read back the same')

    await mkdir(dir, { recursive: true })
    const tmp = `${file}.tmp`
    const handle = await open(tmp, 'w')
    try {
        await handle.writeFile(zst)
        await handle.sync() // on the disk before the parts go
    } finally {
        await handle.close()
    }
    await rename(tmp, file)
    for (const name of names) {
        // What could be read of it is packed; the rest stays for whoever wants to try.
        if (damaged.has(name)) await rename(join(ROOT, name), join(ROOT, `${name}.damaged`))
        else await rm(join(ROOT, name))
    }
    console.log(`[History] Packed ${day}: ${whole.length} → ${zst.length} bytes`)
}

/** The lines of a part; of one cut short by a power cut, those before the cut. */
async function readPart(path: string): Promise<{ text: Buffer, whole: boolean }> {
    const data = await readFile(path)
    return await new Promise((resolve) => {
        const chunks: Buffer[] = []
        const gunzip = createGunzip()
        gunzip.on('data', chunk => chunks.push(chunk))
        gunzip.on('end', () => resolve({ text: Buffer.concat(chunks), whole: true }))
        gunzip.on('error', () => {
            const text = Buffer.concat(chunks)
            resolve({ text: text.subarray(0, text.lastIndexOf(10) + 1), whole: false })
        })
        gunzip.end(data)
    })
}

/** Whether it is really being kept, and how much there is. */
export async function archiveStats() {
    const files: { name: string, bytes: number }[] = []
    const list = async (dir: string) => {
        for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
            if (entry.isDirectory()) await list(join(dir, entry.name))
            else files.push({ name: entry.name, bytes: await stat(join(dir, entry.name)).then(s => s.size, () => 0) })
        }
    }
    await list(ROOT)
    const days = [...new Set(files.map(f => f.name.slice(0, 10)).filter(d => /^\d{4}-\d\d-\d\d$/.test(d)))].sort()
    return {
        days: days.length,
        firstDay: days[0] ?? null,
        lastDay: days.at(-1) ?? null,
        bytes: files.reduce((n, f) => n + f.bytes, 0),
        lastWriteAt: lastWriteAt ? new Date(lastWriteAt).toISOString() : null,
        waiting: pending.length,
        dropped,
        error: lastError,
    }
}
