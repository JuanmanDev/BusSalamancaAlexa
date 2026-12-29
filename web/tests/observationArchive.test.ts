import { after, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { appendFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gunzipSync, gzipSync, zstdDecompressSync } from 'node:zlib'

const dir = mkdtempSync(join(tmpdir(), 'history-'))
process.env.NUXT_DATA_DIR = dir
const root = join(dir, 'history')
let a: typeof import('../server/utils/observationArchive.ts')

const clock = (iso: string) => mock.timers.setTime(Date.parse(iso))
const parts = () => readdirSync(root).filter(f => f.endsWith('.part.gz')).sort()
const packed = (day: string) => zstdDecompressSync(readFileSync(join(root, day.slice(0, 4), `${day}.ndjson.zst`))).toString().trim().split('\n').map(l => JSON.parse(l))

before(async () => {
    mock.timers.enable({ apis: ['Date', 'setInterval'], now: Date.parse('2026-12-29T12:00:00+01:00') })
    a = await import('../server/utils/observationArchive.ts')
})
after(() => { mock.timers.reset(); rmSync(dir, { recursive: true, force: true }) })

test('each flush adds to the day, readable at once with any gzip tool', async () => {
    a.archive('read', { t: 1, s: '199', a: [] })
    await a.flushArchive()
    a.archive('read', { t: 2, s: '199', a: [] })
    await a.flushArchive()
    assert.equal(parts().length, 1)
    const lines = gunzipSync(readFileSync(join(root, parts()[0]!))).toString().trim().split('\n').map(l => JSON.parse(l))
    assert.deepEqual(lines.map(l => l.k), ['schema', 'read', 'read'])
    assert.deepEqual(lines.slice(1).map(l => l.t), [1, 2])
})

test('a finished day is packed, with what a restart and a power cut left of it', async () => {
    // Another start of the server that day, and one whose last write was cut in half.
    writeFileSync(join(root, '2026-12-29.9-other.part.gz'), gzipSync('{"k":"read","t":3}\n'))
    const cut = gzipSync(`${Array.from({ length: 500 }, (_, i) => JSON.stringify({ k: 'read', t: 100 + i, r: Math.sin(i) })).join('\n')}\n`)
    writeFileSync(join(root, '2026-12-29.9-power.part.gz'), gzipSync('{"k":"read","t":4}\n'))
    appendFileSync(join(root, '2026-12-29.9-power.part.gz'), cut.subarray(0, cut.length >> 1))

    clock('2026-12-30T00:05:00+01:00')
    a.archive('read', { t: 5, s: '199', a: [] })
    await a.flushArchive()
    await a.archivePacked()

    const times = packed('2026-12-29').filter(l => l.k === 'read').map(l => l.t)
    for (const t of [1, 2, 3, 4]) assert.ok(times.includes(t), `line ${t} is packed`)
    assert.equal(parts().length, 1) // only today's
    assert.ok(parts()[0]!.startsWith('2026-12-30'))
    assert.ok(existsSync(join(root, '2026-12-29.9-power.part.gz.damaged')), 'the damaged part is kept')
})

test('lines that turn up after a day was packed are added to it', async () => {
    writeFileSync(join(root, '2026-12-29.9-late.part.gz'), gzipSync('{"k":"read","t":6}\n'))
    const before = packed('2026-12-29').length
    clock('2026-12-31T00:05:00+01:00')
    await a.flushArchive()
    await a.archivePacked()
    assert.equal(packed('2026-12-29').length, before + 1)
    assert.deepEqual(packed('2026-12-30').filter(l => l.k === 'read').map(l => l.t), [5])
})

test('a disk that fails loses nothing: the lines wait and are written later', async () => {
    rmSync(root, { recursive: true })
    writeFileSync(root, 'not a directory')
    a.archive('read', { t: 7 })
    await a.flushArchive()
    const broken = await a.archiveStats()
    assert.equal(broken.waiting, 1)
    assert.ok(broken.error)
    rmSync(root)
    await a.flushArchive()
    const mended = await a.archiveStats()
    assert.equal(mended.waiting, 0)
    assert.equal(mended.error, null)
    assert.equal(mended.dropped, 0)
    assert.equal(gunzipSync(readFileSync(join(root, parts()[0]!))).toString().includes('"t":7'), true)
})
