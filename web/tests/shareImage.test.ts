import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fitText } from '../server/utils/fitText.ts'
import { growDown, project } from '../server/utils/mapFrame.ts'

const measure = (value: string, size: number) => value.length * size / 2

test('a name keeps the largest size that fits, and is only cut when none does', () => {
    assert.deepEqual(fitText(measure, 'Pza. Mayor', 1000, 64, 38), { value: 'Pza. Mayor', size: 64 })
    assert.deepEqual(fitText(measure, 'x'.repeat(40), 1000, 64, 38), { value: 'x'.repeat(40), size: 50 })
    const cut = fitText(measure, 'x'.repeat(100), 1000, 64, 38)
    assert.ok(cut.value.endsWith('…') && measure(cut.value, cut.size) <= 1000)
})

test('growing a frame downwards leaves everything where it was', () => {
    const frame = { lat: 40.965, lng: -5.664, zoom: 15, width: 600, height: 208 }
    const before = project(frame, 40.966, -5.66)
    const after = project(growDown(frame, 315), 40.966, -5.66)
    assert.ok(Math.abs(before.x - after.x) < 0.01 && Math.abs(before.y - after.y) < 0.01)
})
