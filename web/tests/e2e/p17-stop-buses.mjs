// A stop's page: on its map stand out the buses on their way there; the rest fade but still open.
// Buses are invented, all of them drawn around the stop, with the trips of the real line 13.
import { mkdirSync } from 'node:fs'
import { chromium } from 'playwright-core'
const BASE = process.env.BASE || 'http://localhost:3000'
const OUT = process.env.OUT || './e2e-shots'
const STOP = '155'
mkdirSync(OUT, { recursive: true })
let failed = 0
const check = (name, ok, detail = '') => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`) }

const [lines, stops] = await Promise.all(['lines', 'stops'].map(k => fetch(`${BASE}/api/bus/${k}`).then(r => r.json())))
const stop = stops.find(s => s.id === STOP)
const thirteen = lines.find(l => l.id === '13')
const ways = thirteen.directions.map(d => ({ id: d.id, stops: d.stops.map(s => s.id) }))
const out = ways.filter(d => d.stops.includes(STOP)).sort((a, b) => b.stops.length - a.stops.length)[0]
const back = ways.find(d => !d.stops.includes(STOP) && d.stops.at(-1) === out.stops[0])
const elsewhere = lines.find(l => !l.directions.some(d => d.stops.some(s => s.id === STOP)))
const at = out.stops.indexOf(STOP)
const leg = (way, i, done = 0.5) => ({ direction: way.id, from: way.stops[i], to: way.stops[i + 1], done })
const bus = (id, east, north, trip, lineId = '13') => ({ id, lineId, lineName: 'x', longitude: stop.longitude + east * 0.0012, latitude: stop.latitude + north * 0.0009, bearing: 90, destination: 'Destino', delay: 0, isEstimate: false, timestamp: Date.now(), trip })
const buses = passed => [
  bus('201', -1, 1, leg(out, passed ? at : at - 2)),
  bus('202', 1, 1, leg(back, 5)),
  bus('203', -1, -1, leg(back, back.stops.length - 2, 1)),
  bus('204', 1, -1, null),
  bus('205', 0, 1.4, null, elsewhere.id),
]
const EXPECTED = { 201: 'highlighted', 202: 'dimmed', 203: 'highlighted', 204: 'normal', 205: 'dimmed' }

async function run(mode) {
  const flat = mode === 'nogl'
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || undefined,
    args: flat ? ['--disable-gpu', '--disable-3d-apis'] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  })
  const context = await browser.newContext({ locale: 'es-ES', serviceWorkers: 'block', viewport: { width: 1400, height: 900 } })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  let passed = false
  await page.route('**/api/bus/vehicles', route => route.fulfill({ json: buses(passed) }))
  await page.goto(`${BASE}/stop/${STOP}`, { waitUntil: 'domcontentloaded' })

  // What the map drew: without WebGL only the state's class is there, in the order of the list.
  const states = () => page.evaluate((flat) => {
    if (flat) return [...document.querySelectorAll('.flat-map-vehicle')].map(e => /is-(\w+)/.exec(e.className)[1]).sort().join()
    const map = window.__busMap
    if (!map?.getLayer?.('bus-vehicles')) return ''
    return Object.fromEntries(map.queryRenderedFeatures({ layers: ['bus-vehicles'] }).map(f => [f.properties.id, f.properties.state]))
  }, flat)
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(flat ? Object.values(b).sort().join() : b)
  const until = async (wanted) => {
    let seen
    for (const end = Date.now() + 25000; Date.now() < end; await page.waitForTimeout(300)) if (same(seen = await states(), wanted)) break
    return seen
  }
  let seen = await until(EXPECTED)
  check(`${mode}: destacan los que vienen y el que espera para salir; los demás, atenuados`, same(seen, EXPECTED), JSON.stringify(seen))
  await page.waitForTimeout(800)
  await page.screenshot({ path: `${OUT}/p17-${mode}.png` })

  passed = true
  const after = { ...EXPECTED, 201: 'dimmed' }
  seen = await until(after)
  check(`${mode}: al pasar la parada, se atenúa`, same(seen, after), JSON.stringify(seen))

  if (!flat) {
    const point = await page.evaluate(() => {
      const map = window.__busMap, f = map.queryRenderedFeatures({ layers: ['bus-vehicles'] }).find(f => f.properties.id === '202')
      const p = map.project(f.geometry.coordinates), r = map.getContainer().getBoundingClientRect()
      return { x: r.x + p.x, y: r.y + p.y }
    })
    await page.mouse.click(point.x, point.y)
    const card = page.locator('[data-vehicle-card]')
    await card.waitFor({ timeout: 5000 }).catch(() => {})
    check(`${mode}: uno atenuado también se abre`, await card.count() === 1 && /202/.test(await card.innerText()))
  }
  check(`${mode}: sin errores`, errors.length === 0, errors.slice(0, 3).join(' | '))
  await browser.close()
}
const wanted = (process.env.ONLY ?? 'gl,nogl').split(',')
await Promise.all(wanted.map(mode => run(mode).catch(e => check(`${mode}: termina`, false, e.message.split('\n')[0]))))
process.exit(failed ? 1 : 0)
