import { test } from 'node:test'
import assert from 'node:assert/strict'

const load = (n: number) => import(`../app/utils/busNote.ts?${n}`) as Promise<typeof import('../app/utils/busNote.ts')>
const due = (note: typeof import('../app/utils/busNote.ts'), storage: any, times: number) =>
    Array.from({ length: times }, (_, i) => (note.busNoteDue(storage) ? i + 1 : 0)).filter(Boolean)

test('the note comes with the first bus opened and one in ten after it, across visits', async () => {
    const kept = new Map<string, string>()
    const storage = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { kept.set(k, v) } }
    assert.deepEqual(due(await load(1), storage, 12), [1, 11])
    assert.deepEqual(due(await load(2), storage, 12), [9]) // the 21st
})

test('without storage it still counts, and does not break the card', async () => {
    const broken = { getItem: () => { throw new Error('blocked') }, setItem: () => { throw new Error('blocked') } }
    assert.deepEqual(due(await load(3), broken, 11), [1, 11])
    assert.deepEqual(due(await load(4), null, 11), [1, 11])
})
