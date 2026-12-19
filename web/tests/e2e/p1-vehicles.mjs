// Point 1 check: vehicle positions stop polling while hidden, refetch on return, vanish when stale.
import { chromium } from 'playwright-core'
// Any Chromium: CHROMIUM_PATH, or the one `npx playwright install chromium` downloads.
const exe = process.env.CHROMIUM_PATH || undefined
const BASE = process.env.BASE || 'http://localhost:3000'
const browser = await chromium.launch({ executablePath: exe, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] })
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'es-ES' })
const page = await ctx.newPage()
const results = []
const check = (name, ok, detail = '') => { results.push({ name, ok }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`) }
const reqs = []
page.on('request', r => { if (r.url().includes('/api/bus/vehicles')) reqs.push(Date.now()) })
let failVehicles = false
await page.route('**/api/bus/vehicles', route => failVehicles ? route.fulfill({ status: 500, body: '' }) : route.continue())
await page.goto(`${BASE}/map`, { waitUntil: 'domcontentloaded' })
await page.waitForTimeout(6000)
check('sondea posiciones con la página visible', reqs.length >= 2, `${reqs.length} peticiones en 6 s`)
const setVisibility = (state) => page.evaluate((state) => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state })
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => state === 'hidden' })
  document.dispatchEvent(new Event('visibilitychange'))
}, state)
await setVisibility('hidden')
await page.waitForTimeout(500)
const before = reqs.length
await page.waitForTimeout(8000)
check('oculta: no pide posiciones', reqs.length === before, `${reqs.length - before} peticiones ocultas`)
const t = Date.now()
await setVisibility('visible')
await page.waitForTimeout(700)
check('al volver pide posiciones al instante', reqs.some(x => x >= t))
const vehiclesDrawn = () => page.evaluate(() => {
  const map = window.__busMap
  if (map?.getSource?.('bus-vehicles')) return map.queryRenderedFeatures({ layers: ['bus-vehicles'] }).length
  return document.querySelectorAll('.vehicle-marker').length
})
const drawn = await vehiclesDrawn()
check('hay buses dibujados con datos frescos', drawn > 0, `${drawn}`)
failVehicles = true
await page.waitForTimeout(33000)
const after = await vehiclesDrawn()
check('sin posiciones nuevas durante >30 s: no se dibujan buses viejos', after === 0, `${after}`)
await browser.close()
const failed = results.filter(r => !r.ok)
console.log(`\n${results.length - failed.length}/${results.length} OK`)
process.exit(failed.length ? 1 : 0)
