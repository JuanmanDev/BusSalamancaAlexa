// Point 5/7 checks on the production build: street-closure note on screen, the notification bell
// keeps a bus while SIRI moves its time, console warnings, and the service worker caching the map.
import { mkdirSync } from 'node:fs'
import { chromium } from 'playwright-core'

// Any Chromium: CHROMIUM_PATH, or the one `npx playwright install chromium` downloads.
const exe = process.env.CHROMIUM_PATH || undefined
const BASE = process.env.BASE || 'http://localhost:3000'
const OUT = process.env.OUT || 'e2e-shots'
mkdirSync(OUT, { recursive: true })
const results = []
const check = (name, ok, detail = '') => { results.push({ name, ok }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`) }
const browser = await chromium.launch({ executablePath: exe, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] })
const mobile = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'es-ES',
  geolocation: { latitude: 40.9651, longitude: -5.6640, accuracy: 20 }, permissions: ['geolocation', 'notifications'] }

// --- 1. Closure note on a stop whose lines cross today's closure -------------------------------
{
  await fetch(`${BASE}/api/bus/prediction-stats`) // starts the closures download
  await new Promise(r => setTimeout(r, 3000))
  const stats = await (await fetch(`${BASE}/api/bus/prediction-stats`)).json()
  const closure = stats.closures.today.find(c => c.lines.length)
  if (!closure) {
    console.log('SKIP no active closure on a bus route today')
  } else {
    const stops = await (await fetch(`${BASE}/api/bus/stops`)).json()
    let stopId = null
    for (const s of stops.filter(s => s.lines?.some(l => closure.lines.includes(l))).slice(0, 15)) {
      const arr = await (await fetch(`${BASE}/api/bus/stop/${s.id}/arrivals`)).json()
      if (arr.some(a => a.closures?.length)) { stopId = s.id; break }
    }
    const ctx = await browser.newContext(mobile)
    const page = await ctx.newPage()
    await page.goto(`${BASE}/stop/${stopId}`, { waitUntil: 'networkidle' })
    const note = page.locator('section[aria-labelledby="stop-closures"]').getByText(closure.street)
    await note.first().waitFor({ timeout: 20000 }).catch(() => {})
    const text = await note.first().textContent().catch(() => null)
    check('la parada lista el corte en el recorrido de sus buses', !!text, `/stop/${stopId}: ${text}`)
    const icons = await page.locator('li [class*="construction"]').count()
    check('las filas de las líneas afectadas llevan el icono', icons >= 1, `${icons} iconos`)
    await page.screenshot({ path: `${OUT}/p7-closure.png` })
    await ctx.close()
  }
}

// --- 2. The bell keeps the same bus when SIRI moves its time ---------------------------------
{
  const ctx = await browser.newContext(mobile)
  const page = await ctx.newPage()
  let shiftS = 0
  const shift = (v) => {
    if (Array.isArray(v)) return v.map(shift)
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) =>
      [k, (typeof x === 'string' && /(ArrivalTime|arrivalTime|earliest|latest)$/.test(k) && !Number.isNaN(Date.parse(x)))
        ? new Date(Date.parse(x) + shiftS * 1000).toISOString() : shift(x)]))
    return v
  }
  await page.route('**/api/bus/arrivals?**', async (route) => {
    const res = await route.fetch()
    const body = await res.json()
    await route.fulfill({ response: res, json: shift(body) })
  })
  await page.goto(`${BASE}/stop/41`, { waitUntil: 'networkidle' })
  // The last bus: the first may arrive, which rightly ends its alert, before the next poll.
  const bell = page.locator('li button:has([class*="lucide"][class*="bell"])').last()
  await bell.waitFor({ timeout: 20000 })
  await bell.click()
  await page.waitForTimeout(800)
  const ringingNow = await page.locator('li button [class*="bell-ring"]').count()
  check('tocar la campana sigue el bus', ringingNow === 1, `${ringingNow} campanas activas`)
  // SIRI moves every bus 50 s later; the next poll (12 s) brings the new times.
  shiftS = 50
  await page.waitForTimeout(14000)
  const ringingAfter = await page.locator('li button [class*="bell-ring"]').count()
  check('tras un sondeo con otra hora, la campana sigue activa', ringingAfter === 1, `${ringingAfter} campanas activas`)
  await page.locator('li button:has([class*="bell-ring"])').first().click()
  await page.waitForTimeout(500)
  const tracked = await page.evaluate(() => document.querySelectorAll('li button [class*="bell-ring"]').length)
  check('otro toque la apaga (no crea un segundo aviso)', tracked === 0, `${tracked} activas`)
  await ctx.close()
}

// --- 3. Console warnings and errors across the main pages -------------------------------------
{
  const ctx = await browser.newContext(mobile)
  const page = await ctx.newPage()
  const seen = new Map()
  page.on('console', m => { if (m.type() === 'warning' || m.type() === 'error') { const k = `${m.type()}: ${m.text().slice(0, 140)}`; seen.set(k, (seen.get(k) || 0) + 1) } })
  page.on('pageerror', e => { const k = `pageerror: ${e.message.slice(0, 140)}`; seen.set(k, (seen.get(k) || 0) + 1) })
  for (const path of ['/', '/map', '/stop/41', '/line/4']) {
    await page.goto(`${BASE}${path}`, { waitUntil: 'networkidle' })
    await page.waitForTimeout(3000)
  }
  console.log('INFO consola:', seen.size ? '' : 'limpia')
  for (const [k, n] of seen) console.log(`  ${n}× ${k}`)
  // The base style (openfreemap) filters POIs with [">=", ["get", "rank"], n]; features without a
  // rank log this once per layer and worker. It shows up with all of our layers removed too
  // (checked by removing every bus-* layer and loading a new area), so it is not ours, and it is harmless: those features are left out as intended.
  const known = (k) => k.includes('Expected value to be of type number, but found null')
  const ours = [...seen.keys()].filter(k => !known(k))
  check('consola: ningún aviso propio (solo el conocido del estilo base)', ours.length === 0, ours.join(' | '))
  check('sin errores de página', ![...seen.keys()].some(k => k.startsWith('pageerror')))
  await ctx.close()
}

// --- 4. Service worker: map tiles and catalogue from the cache on return -----------------------
{
  const ctx = await browser.newContext(mobile)
  const page = await ctx.newPage()
  await page.goto(`${BASE}/map`, { waitUntil: 'networkidle' })
  const sw = await page.evaluate(() => navigator.serviceWorker?.ready.then(r => !!r.active).catch(() => false))
  check('el service worker se instala', sw)
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForTimeout(4000)
  // The stops come inside the page; the line shapes are fetched when the browser is idle (8 s or later).
  for (let i = 0; i < 35 && !(await page.evaluate(async () => !!(await caches.match('/api/bus/all-lines-geometry?v=3')))); i++) await page.waitForTimeout(1000)
  const caches1 = await page.evaluate(async () => Object.fromEntries(await Promise.all((await caches.keys()).map(async k => [k, (await (await caches.open(k)).keys()).length]))))
  console.log('INFO caches:', JSON.stringify(caches1))
  check('teselas del mapa en caché', (caches1['map-tiles'] || 0) > 0, `${caches1['map-tiles'] || 0}`)
  check('trazados de las líneas en caché', (caches1['api-catalogue'] || 0) > 0, `${caches1['api-catalogue'] || 0}`)
  let tiles = 0, fromSw = 0, live = 0, liveFromSw = 0
  page.on('response', r => {
    const u = new URL(r.url())
    if (u.hostname === 'tiles.openfreemap.org' && /\.pbf$/.test(u.pathname) && !u.pathname.startsWith('/fonts')) { tiles++; if (r.fromServiceWorker()) fromSw++ }
    if (u.pathname.startsWith('/api/bus/arrivals') || u.pathname.startsWith('/api/bus/vehicles')) { live++; if (r.fromServiceWorker()) liveFromSw++ }
  })
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForTimeout(4000)
  check('al volver, las teselas salen del service worker', tiles > 0 && fromSw === tiles, `${fromSw}/${tiles}`)
  check('los datos en vivo nunca se guardan en caché', !Object.keys(caches1).some(k => /arrival|vehicle/.test(k)), Object.keys(caches1).join(','))
  await ctx.close()
}

await browser.close()
const failed = results.filter(r => !r.ok).length
console.log(`${results.length - failed}/${results.length} ${failed ? 'FALLAN' : 'OK'}`)
process.exit(failed ? 1 : 0)
