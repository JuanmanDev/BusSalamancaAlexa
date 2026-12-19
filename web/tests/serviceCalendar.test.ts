import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dayTypeOf, easterSunday, holidayOn, holidaysOf, madridTime } from '../server/utils/serviceCalendar.ts'

const at = (iso: string) => Date.parse(iso)

test('Easter Sunday', () => {
    assert.deepEqual(easterSunday(2024), { month: 3, day: 31 })
    assert.deepEqual(easterSunday(2025), { month: 4, day: 20 })
    assert.deepEqual(easterSunday(2026), { month: 4, day: 5 })
    assert.deepEqual(easterSunday(2027), { month: 3, day: 28 })
    assert.deepEqual(easterSunday(2028), { month: 4, day: 16 })
})

test('kinds of day in Salamanca', () => {
    assert.equal(dayTypeOf(at('2026-12-21T10:00:00+01:00')), 'laborable') // Monday
    assert.equal(dayTypeOf(at('2026-12-19T10:00:00+01:00')), 'sabado')
    assert.equal(dayTypeOf(at('2026-12-20T10:00:00+01:00')), 'festivo') // Sunday
    assert.equal(dayTypeOf(at('2026-12-25T10:00:00+01:00')), 'festivo') // Christmas, a Friday
    assert.equal(dayTypeOf(at('2026-04-02T10:00:00+02:00')), 'festivo') // Holy Thursday (Castilla y León)
    assert.equal(dayTypeOf(at('2026-11-02T10:00:00+01:00')), 'festivo') // All Saints' moved to Monday (Decreto 9/2025)
    assert.equal(dayTypeOf(at('2026-12-07T10:00:00+01:00')), 'festivo') // Constitution moved to Monday
    assert.equal(dayTypeOf(at('2027-08-16T10:00:00+02:00')), 'festivo') // Assumption moved to Monday (Decreto 7/2026)
    assert.equal(dayTypeOf(at('2027-03-25T10:00:00+01:00')), 'festivo') // Holy Thursday 2027
    assert.equal(dayTypeOf(at('2027-03-24T10:00:00+01:00')), 'laborable')
})

test('the day is Salamanca\'s, not UTC\'s', () => {
    // 23:30 UTC on Christmas Eve is already Christmas Day in Madrid
    assert.equal(dayTypeOf(at('2026-12-24T23:30:00Z')), 'festivo')
    assert.equal(madridTime(at('2026-12-24T23:30:00Z')).date, '2026-12-25')
    // Summer time: 06:30 UTC is 08:30 in Madrid
    assert.equal(madridTime(at('2027-07-01T06:30:00Z')).hour, 8)
    assert.equal(madridTime(at('2027-01-15T06:30:00Z')).hour, 7)
})

test('holiday details: verified decrees vs traditional local days', () => {
    assert.equal(holidayOn(at('2026-12-25T12:00:00+01:00'))?.verified, true)
    const local = holidaysOf(2027).find(h => h.scope === 'local' && h.date === '2027-09-08')
    assert.equal(local?.verified, false)
    assert.equal(holidaysOf(2026).length, 14) // 12 regional + 2 local
    assert.equal(holidaysOf(2027).length, 14)
})

test('years without a decree fall back to the rules', () => {
    const y2028 = holidaysOf(2028)
    assert.ok(y2028.some(h => h.date === '2028-04-13' && h.name === 'Jueves Santo'))
    assert.ok(y2028.some(h => h.date === '2028-04-14' && h.name === 'Viernes Santo'))
    assert.ok(y2028.every(h => h.verified === false))
})
