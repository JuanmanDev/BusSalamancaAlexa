import { test } from 'node:test'
import assert from 'node:assert/strict'
import { FeedReader, STEP_MS } from '../server/utils/feedReader.ts'

const MIN = 60_000
function setup(answer: (stop: string) => number | Error) {
    const t = { now: 1_000_000_000 }
    const read: string[] = []
    const last = new Map<string, number>()
    const reader = new FeedReader({
        stops: ['a', 'b', 'c'], now: () => t.now, random: () => 0.5, lastReadAt: s => last.get(s) ?? 0,
        read: async (s) => {
            read.push(s)
            const a = answer(s)
            if (a instanceof Error) throw a
            last.set(s, t.now)
            return a
        },
    })
    return { t, read, last, reader }
}

test('one stop per step, in turns', async () => {
    const { t, read, reader } = setup(() => 5)
    for (let i = 0; i < 4; i++) {
        assert.equal(await reader.step(), STEP_MS)
        t.now += 30_000
    }
    assert.deepEqual(read, ['a', 'b', 'c', 'a'])
})

test('a stop somebody has just read is not asked again', async () => {
    const { t, read, last, reader } = setup(() => 5)
    last.set('a', t.now - 20_000)
    await reader.step()
    await reader.step()
    assert.deepEqual(read, ['b'])
})

test('a round without buses is the night: hardly any calls until they are back', async () => {
    let buses = 0
    const { t, reader } = setup(() => buses)
    const waits: number[] = []
    for (let i = 0; i < 4; i++) { waits.push(await reader.step()); t.now += 10 * MIN }
    assert.deepEqual(waits, [STEP_MS, STEP_MS, 5 * MIN, 5 * MIN])
    buses = 1
    assert.equal(await reader.step(), STEP_MS)
})

test('failures wait twice as long each time, up to an hour, and are forgotten once it answers', async () => {
    let down = true
    const { t, reader } = setup(() => down ? new Error('timeout') : 3)
    const waits: number[] = []
    for (let i = 0; i < 8; i++) { const w = await reader.step(); waits.push(w / MIN); t.now += w }
    assert.deepEqual(waits, [1, 2, 4, 8, 16, 32, 60, 60])
    down = false
    assert.equal(await reader.step(), STEP_MS)
    down = true
    t.now += 2 * MIN
    assert.equal(await reader.step(), MIN)
})

test('a refusal stops it for hours', async () => {
    const { t, reader } = setup(() => new Error('SIRI service error: 403 Forbidden'))
    const first = await reader.step()
    assert.equal(first, 6 * 60 * MIN)
    assert.ok(reader.stats().pausedUntil)
    t.now += first
    assert.equal(await reader.step(), 12 * 60 * MIN)
})
