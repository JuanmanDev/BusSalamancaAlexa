import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
    advanceNotice, noticeAlertOptions, noticeStage, noticeTag, progressBar, progressFraction, startNotice,
} from '../app/utils/arrivalNotice.ts'

test('progress bar draws ten cells', () => {
    assert.equal(progressBar(0), '▱▱▱▱▱▱▱▱▱▱')
    assert.equal(progressBar(1), '▰▰▰▰▰▰▰▰▰▰')
    assert.equal(progressBar(0.34), '▰▰▰▱▱▱▱▱▱▱')
    assert.equal(progressBar(-2), '▱▱▱▱▱▱▱▱▱▱')
    assert.equal(progressBar(7), '▰▰▰▰▰▰▰▰▰▰')
    assert.equal(progressBar(NaN), '▱▱▱▱▱▱▱▱▱▱')
    assert.equal([...progressBar(0.5, 6)].length, 6)
})

test('progress is the share of the wait gone, clamped', () => {
    assert.equal(progressFraction(10, 10), 0)
    assert.equal(progressFraction(5, 10), 0.5)
    assert.equal(progressFraction(0, 10), 1)
    // Delayed beyond the start: empty, not negative
    assert.equal(progressFraction(14, 10), 0)
    // Set when already due
    assert.equal(progressFraction(0, 0), 1)
})

test('start: no alert owed for the stage the user tapped in', () => {
    assert.deepEqual(startNotice(12), { stage: 0, initialMins: 12 })
    assert.deepEqual(startNotice(1), { stage: 1, initialMins: 1 })
    // Never a zero-length bar
    assert.equal(startNotice(0).initialMins, 1)
})

test('alerts once on reaching two minutes, not on every wobble', () => {
    let s = startNotice(9)
    const seen: boolean[] = []
    for (const mins of [8, 6, 3, 2, 3, 2, 1, 0]) {
        const r = advanceNotice(s, mins)
        seen.push(r.alert)
        s = r.state
    }
    assert.deepEqual(seen, [false, false, false, true, false, false, false, false])
    assert.equal(s.stage, 1)
    assert.equal(s.initialMins, 9)
})

test('a bus that jumps straight to due alerts once', () => {
    const r = advanceNotice(startNotice(6), 0)
    assert.equal(r.alert, true)
    assert.equal(noticeStage(0), 1)
})

test('alert options never combine silent with vibrate', () => {
    assert.deepEqual(noticeAlertOptions(false), { silent: true, renotify: false })
    const loud = noticeAlertOptions(true)
    assert.equal(loud.silent, false)
    assert.equal(loud.renotify, true)
    assert.ok(loud.vibrate && loud.vibrate.length > 0)
})

test('tag is stable per alert', () => {
    assert.equal(noticeTag('4_41_1700000000000'), 'bus-notification-4_41_1700000000000')
})
