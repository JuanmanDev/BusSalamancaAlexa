/**
 * What kind of day it is for the buses of Salamanca: a working day, a Saturday, or a Sunday or
 * public holiday (the operator runs the Sunday timetable on holidays). The arrival model learns
 * its corrections separately for each kind of day.
 *
 * Holidays come from a static table, no paid service and no network: the national and Castilla
 * y León days published in the BOCYL, and Salamanca's two local days. Years not in the table
 * fall back to the rules (fixed dates plus Easter), which miss the moves a decree may make when
 * a holiday falls on a Sunday; add each year's decree when it is published.
 */

export type DayType = 'laborable' | 'sabado' | 'festivo'

export interface Holiday {
    /** YYYY-MM-DD, Europe/Madrid */
    date: string
    name: string
    scope: 'nacional' | 'autonomica' | 'local'
    /** false: the traditional date, not checked against the year's official bulletin. */
    verified: boolean
}

const TZ = 'Europe/Madrid'

// Castilla y León, Decreto 9/2025 (fiestas laborales 2026): All Saints' and the Constitution
// fall on Sunday and move to Monday 2 November and Monday 7 December.
// Castilla y León, Decreto 7/2026, BOCYL 30-03-2026 (fiestas laborales 2027): the Assumption
// falls on Sunday and moves to Monday 16 August.
// Salamanca's local days (San Juan de Sahagún, 12 June; Virgen de la Vega, 8 September) are the
// traditional ones: the 2026 and 2027 resolutions were not checked, so they are not "verified".
const TABLE: Record<number, Holiday[]> = {
    2026: [
        { date: '2026-01-01', name: 'Año Nuevo', scope: 'nacional', verified: true },
        { date: '2026-01-06', name: 'Epifanía del Señor', scope: 'nacional', verified: true },
        { date: '2026-04-02', name: 'Jueves Santo', scope: 'autonomica', verified: true },
        { date: '2026-04-03', name: 'Viernes Santo', scope: 'nacional', verified: true },
        { date: '2026-04-23', name: 'Fiesta de Castilla y León', scope: 'autonomica', verified: true },
        { date: '2026-05-01', name: 'Fiesta del Trabajo', scope: 'nacional', verified: true },
        { date: '2026-06-12', name: 'San Juan de Sahagún', scope: 'local', verified: false },
        { date: '2026-08-15', name: 'Asunción de la Virgen', scope: 'nacional', verified: true },
        { date: '2026-09-08', name: 'Virgen de la Vega', scope: 'local', verified: false },
        { date: '2026-10-12', name: 'Fiesta Nacional de España', scope: 'nacional', verified: true },
        { date: '2026-11-02', name: 'Todos los Santos (trasladado)', scope: 'autonomica', verified: true },
        { date: '2026-12-07', name: 'Día de la Constitución (trasladado)', scope: 'autonomica', verified: true },
        { date: '2026-12-08', name: 'Inmaculada Concepción', scope: 'nacional', verified: true },
        { date: '2026-12-25', name: 'Navidad', scope: 'nacional', verified: true },
    ],
    2027: [
        { date: '2027-01-01', name: 'Año Nuevo', scope: 'nacional', verified: true },
        { date: '2027-01-06', name: 'Epifanía del Señor', scope: 'nacional', verified: true },
        { date: '2027-03-25', name: 'Jueves Santo', scope: 'autonomica', verified: true },
        { date: '2027-03-26', name: 'Viernes Santo', scope: 'nacional', verified: true },
        { date: '2027-04-23', name: 'Fiesta de Castilla y León', scope: 'autonomica', verified: true },
        { date: '2027-05-01', name: 'Fiesta del Trabajo', scope: 'nacional', verified: true },
        { date: '2027-06-12', name: 'San Juan de Sahagún', scope: 'local', verified: false },
        { date: '2027-08-16', name: 'Asunción de la Virgen (trasladado)', scope: 'autonomica', verified: true },
        { date: '2027-09-08', name: 'Virgen de la Vega', scope: 'local', verified: false },
        { date: '2027-10-12', name: 'Fiesta Nacional de España', scope: 'nacional', verified: true },
        { date: '2027-11-01', name: 'Todos los Santos', scope: 'nacional', verified: true },
        { date: '2027-12-06', name: 'Día de la Constitución', scope: 'nacional', verified: true },
        { date: '2027-12-08', name: 'Inmaculada Concepción', scope: 'nacional', verified: true },
        { date: '2027-12-25', name: 'Navidad', scope: 'nacional', verified: true },
    ],
}

/** Gregorian Easter Sunday (anonymous algorithm), as month (1-12) and day. */
export function easterSunday(year: number): { month: number, day: number } {
    const a = year % 19
    const b = Math.floor(year / 100)
    const c = year % 100
    const d = Math.floor(b / 4)
    const e = b % 4
    const f = Math.floor((b + 8) / 25)
    const g = Math.floor((b - f + 1) / 3)
    const h = (19 * a + b - d - g + 15) % 30
    const i = Math.floor(c / 4)
    const k = c % 4
    const l = (32 + 2 * e + 2 * i - h - k) % 7
    const m = Math.floor((a + 11 * h + 22 * l) / 451)
    const month = Math.floor((h + l - 7 * m + 114) / 31)
    const day = ((h + l - 7 * m + 114) % 31) + 1
    return { month, day }
}

const pad = (n: number) => String(n).padStart(2, '0')

function shiftDays(year: number, month: number, day: number, delta: number): string {
    const d = new Date(Date.UTC(year, month - 1, day + delta))
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`
}

/** The holidays of a year: the verified table when there is one, else the rules. */
export function holidaysOf(year: number): Holiday[] {
    const known = TABLE[year]
    if (known) return known
    const easter = easterSunday(year)
    const rule = (date: string, name: string, scope: Holiday['scope']): Holiday => ({ date, name, scope, verified: false })
    return [
        rule(`${year}-01-01`, 'Año Nuevo', 'nacional'),
        rule(`${year}-01-06`, 'Epifanía del Señor', 'nacional'),
        rule(shiftDays(year, easter.month, easter.day, -3), 'Jueves Santo', 'autonomica'),
        rule(shiftDays(year, easter.month, easter.day, -2), 'Viernes Santo', 'nacional'),
        rule(`${year}-04-23`, 'Fiesta de Castilla y León', 'autonomica'),
        rule(`${year}-05-01`, 'Fiesta del Trabajo', 'nacional'),
        rule(`${year}-06-12`, 'San Juan de Sahagún', 'local'),
        rule(`${year}-08-15`, 'Asunción de la Virgen', 'nacional'),
        rule(`${year}-09-08`, 'Virgen de la Vega', 'local'),
        rule(`${year}-10-12`, 'Fiesta Nacional de España', 'nacional'),
        rule(`${year}-11-01`, 'Todos los Santos', 'nacional'),
        rule(`${year}-12-06`, 'Día de la Constitución', 'nacional'),
        rule(`${year}-12-08`, 'Inmaculada Concepción', 'nacional'),
        rule(`${year}-12-25`, 'Navidad', 'nacional'),
    ]
}

const partsFormat = new Intl.DateTimeFormat('en-GB', {
    timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short', hourCycle: 'h23',
})
const WEEKDAYS: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }

/** Local date and time in Salamanca for an instant. */
export function madridTime(ms: number): { date: string, year: number, weekday: number, hour: number, minute: number } {
    const parts: Record<string, string> = {}
    for (const p of partsFormat.formatToParts(ms)) parts[p.type] = p.value
    const year = Number(parts.year)
    return {
        date: `${parts.year}-${parts.month}-${parts.day}`,
        year,
        weekday: WEEKDAYS[parts.weekday!] ?? 0,
        hour: Number(parts.hour),
        minute: Number(parts.minute),
    }
}

export function holidayOn(ms: number): Holiday | null {
    const t = madridTime(ms)
    return holidaysOf(t.year).find(h => h.date === t.date) ?? null
}

export function dayTypeOf(ms: number): DayType {
    const t = madridTime(ms)
    if (t.weekday === 0 || holidaysOf(t.year).some(h => h.date === t.date)) return 'festivo'
    if (t.weekday === 6) return 'sabado'
    return 'laborable'
}
