// Point 1 check: arrivals never shown as live when old; refetch on return from background.
import { chromium } from 'playwright-core'

// Any Chromium: CHROMIUM_PATH, or the one `npx playwright install chromium` downloads.
const exe = process.env.CHROMIUM_PATH || undefined
const BASE = process.env.BASE || 'http://localhost:3000'
const STOP = process.env.STOP || '41'

const browser = await chromium.launch({ executablePath: exe, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] })
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'es-ES', timezoneId: 'Europe/Madrid' })
const page = await ctx.newPage()
const results = []
const check = (name, ok, detail = '') => { results.push({ name, ok }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`) }

const arrivalRequests = []
page.on('request', r => { if (r.url().includes('/api/bus/arrivals')) arrivalRequests.push(Date.now()) })
page.on('pageerror', e => console.log('pageerror:', e.message))

let mode = 'live'
await page.route('**/api/bus/arrivals?*', async route => {
  if (mode === 'live') return route.continue()
  if (mode === 'fail') return route.fulfill({ status: 503, contentType: 'application/json', body: '{"statusCode":503}' })
  const res = await route.fetch()
  const body = await res.json()
  const ageMs = mode === 'old2' ? 2 * 60_000 : 4 * 60_000
  for (const s of Object.values(body.stops)) {
    if (s.observedAt) s.observedAt = new Date(Date.parse(s.observedAt) - ageMs).toISOString()
  }
  return route.fulfill({ response: res, json: body })
})

const card = page.locator('.glass-card', { hasText: 'Próximas llegadas' })
const rows = card.locator('ul > li')
const text = async () => (await card.innerText()).replace(/\s+/g, ' ')

await page.goto(`${BASE}/stop/${STOP}`, { waitUntil: 'domcontentloaded' })
await card.waitFor({ timeout: 20000 })
await page.waitForFunction(() => document.body.innerText.includes('En directo') || document.body.innerText.includes('No hay llegadas'), null, { timeout: 20000 })
const firstCount = await rows.count()
check('carga inicial muestra llegadas en directo', firstCount > 0 && (await text()).includes('En directo'), `${firstCount} filas`)

// --- Hidden page does not poll; coming back refetches at once ---
const setVisibility = (state) => page.evaluate((state) => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state })
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => state === 'hidden' })
  document.dispatchEvent(new Event('visibilitychange'))
}, state)
await page.waitForTimeout(500)
await setVisibility('hidden')
const beforeHidden = arrivalRequests.length
await page.waitForTimeout(14000) // > POLL_MS (12 s)
check('oculta: no sondea', arrivalRequests.length === beforeHidden, `${arrivalRequests.length - beforeHidden} peticiones con la página oculta`)
const tVisible = Date.now()
await setVisibility('visible')
await page.waitForTimeout(800)
const resumed = arrivalRequests.filter(t => t >= tVisible)
check('al volver (visibilitychange) pide al instante', resumed.length >= 1, resumed.length ? `${resumed[0] - tVisible} ms` : 'sin petición')

// --- bfcache restore ---
const tShow = Date.now()
await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })))
await page.waitForTimeout(800)
check('pageshow persisted (bfcache) pide al instante', arrivalRequests.some(t => t >= tShow))

// --- Page Lifecycle freeze/resume (Chrome/Android). Headless Chrome does not freeze a visible
// page through CDP, so the events are dispatched the way Chrome dispatches them. ---
await page.evaluate(() => document.dispatchEvent(new Event('freeze')))
await new Promise(r => setTimeout(r, 4000))
const tResume = Date.now()
await page.evaluate(() => document.dispatchEvent(new Event('resume')))
await page.waitForTimeout(1000)
check('freeze → resume (Android) pide al instante', arrivalRequests.some(t => t >= tResume))

// --- Data 2 min old: shown with its age, never as live ---
mode = 'old2'
await card.getByRole('button', { name: 'Actualizar' }).click()
await page.waitForFunction(() => /Actualizado hace 2 min/.test(document.body.innerText), null, { timeout: 8000 }).catch(() => {})
const t2 = await text()
check('dato de 2 min: muestra la edad y no "En directo"', /Actualizado hace 2 min/.test(t2) && !t2.includes('En directo') && (await rows.count()) > 0, t2.slice(0, 120))

// --- Data 4 min old: discarded, not counted down ---
mode = 'old4'
await card.getByRole('button', { name: 'Actualizar' }).click()
await page.waitForFunction(() => document.body.innerText.includes('No hay datos recientes'), null, { timeout: 8000 }).catch(() => {})
const t4 = await text()
check('dato de 4 min: se descarta (sin minutos)', t4.includes('No hay datos recientes') && (await rows.count()) === 0, t4.slice(0, 120))

// --- Back to live ---
mode = 'live'
await card.getByRole('button', { name: 'Reintentar' }).click()
await page.waitForFunction(() => document.body.innerText.includes('En directo'), null, { timeout: 8000 }).catch(() => {})
check('reintentar vuelve a directo', (await text()).includes('En directo') && (await rows.count()) > 0)

// --- Service down with no usable data: explains instead of "no buses" ---
mode = 'fail'
// A crawler's page: the server sends those without arrivals, as when it cannot get them in time.
const page2 = await (await browser.newContext({ locale: 'es-ES', timezoneId: 'Europe/Madrid', userAgent: 'check-bot' })).newPage()
await page2.route('**/api/bus/arrivals?*', route => route.fulfill({ status: 503, contentType: 'application/json', body: '{}' }))
await page2.goto(`${BASE}/stop/${STOP}`, { waitUntil: 'domcontentloaded' })
await page2.waitForTimeout(3000)
const t5 = (await page2.locator('.glass-card', { hasText: 'Próximas llegadas' }).innerText()).replace(/\s+/g, ' ')
check('fallo sin datos: mensaje de error, no "no hay llegadas"', !t5.includes('No hay llegadas') && /No se han podido|no responde/.test(t5), t5.slice(0, 140))

await browser.close()
const failed = results.filter(r => !r.ok)
console.log(`\n${results.length - failed.length}/${results.length} OK`)
process.exit(failed.length ? 1 : 0)
