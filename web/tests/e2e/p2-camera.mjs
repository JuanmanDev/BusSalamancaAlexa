// Point 2 check: framing of stop / line / nearby+user, on mobile and desktop, after rotation,
// fullscreen panel, tab return, a 0-size container, a previous move with other padding; and
// stops drawn above buses.
import { chromium } from 'playwright-core'

// Any Chromium: CHROMIUM_PATH, or the one `npx playwright install chromium` downloads.
const exe = process.env.CHROMIUM_PATH || undefined
const BASE = process.env.BASE || 'http://localhost:3000'
const OUT = process.env.OUT || 'e2e-shots'
const results = []
const check = (name, ok, detail = '') => { results.push({ name, ok }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`) }

const stops = await (await fetch(`${BASE}/api/bus/stops`)).json()
const lines = await (await fetch(`${BASE}/api/bus/lines`)).json()
const byId = new Map(stops.map(s => [s.id, s]))
const STOP = byId.get('41')
const lineStops = (line) => [...new Set(line.directions.flatMap(d => d.stops.map(s => s.id)))].map(id => byId.get(id)).filter(s => s?.latitude)
const longest = lines.map(l => ({ l, n: lineStops(l).length })).sort((a, b) => b.n - a.n)[0].l
const LINE_ID = process.env.LINE || longest.id
const LINE_STOPS = lineStops(lines.find(l => l.id === LINE_ID)).map(s => ({ lng: s.longitude, lat: s.latitude }))

const browser = await chromium.launch({ executablePath: exe, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] })

async function newPage(viewport, extra = {}) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1, locale: 'es-ES', timezoneId: 'Europe/Madrid', ...extra })
  const page = await ctx.newPage()
  page.on('pageerror', e => console.log('  pageerror:', e.message))
  return { ctx, page }
}

async function settle(page, quiet = 800, timeout = 15000) {
  await page.waitForFunction((quiet) => {
    const m = window.__busMap
    if (!m) return false
    if (!window.__hooked) { window.__hooked = true; window.__lastMove = performance.now(); m.on('move', () => { window.__lastMove = performance.now() }) }
    return !m.isMoving() && performance.now() - window.__lastMove > quiet
  }, quiet, { timeout, polling: 100 })
}

/** Screen positions of points and the window rect (page coordinates). */
async function measure(page, points) {
  return page.evaluate((points) => {
    const m = window.__busMap
    const c = m.getContainer().getBoundingClientRect()
    const fs = document.querySelector('#__nuxt').__vue_app__.config.globalProperties.$pinia._s.get('map').isFullscreen
    const el = document.getElementById('mapPreviewContainer')
    const r = fs || !el ? { left: 0, top: 0, right: innerWidth, bottom: innerHeight } : el.getBoundingClientRect()
    const w = { left: r.left, top: r.top, right: r.right, bottom: r.bottom - 44 } // controls band
    const pts = points.map(p => { const s = m.project([p.lng, p.lat]); return { x: s.x + c.left, y: s.y + c.top } })
    return { pts, win: { left: w.left, top: w.top, right: w.right, bottom: w.bottom }, zoom: m.getZoom(), padding: m.getPadding() }
  }, points)
}

function inside({ pts, win }, tol = 2) {
  const visibleTop = Math.max(win.top, 0)
  return pts.every(p => p.x >= win.left - tol && p.x <= win.right + tol && p.y >= visibleTop - tol && p.y <= win.bottom + tol)
}
function centred({ pts, win }, tol = 3) {
  const p = pts[0]
  const cx = (win.left + win.right) / 2
  const cy = (Math.max(win.top, 0) + win.bottom) / 2
  return Math.abs(p.x - cx) <= tol && Math.abs(p.y - cy) <= tol ? true : `${(p.x - cx).toFixed(1)},${(p.y - cy).toFixed(1)} px off`
}
function tight({ pts, win }, margin = 28, tol = 0.08) {
  const xs = pts.map(p => p.x), ys = pts.map(p => p.y)
  const fx = (Math.max(...xs) - Math.min(...xs)) / (win.right - win.left - 2 * margin)
  const fy = (Math.max(...ys) - Math.min(...ys)) / (win.bottom - Math.max(win.top, 0) - 2 * margin)
  return Math.max(fx, fy) >= 1 - tol ? true : `fill ${(Math.max(fx, fy) * 100).toFixed(0)}%`
}
const store = (page, fn, arg) => page.evaluate(({ fn, arg }) => {
  const s = document.querySelector('#__nuxt').__vue_app__.config.globalProperties.$pinia._s.get('map')
  return new Function('s', 'arg', fn)(s, arg)
}, { fn, arg })
const setVisibility = (page, state) => page.evaluate((state) => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state })
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => state === 'hidden' })
  document.dispatchEvent(new Event('visibilitychange'))
}, state)

console.log(`línea de prueba: ${LINE_ID} (${LINE_STOPS.length} paradas)`)
import { mkdirSync } from 'node:fs'
mkdirSync(OUT, { recursive: true })

// ---------- Mobile ----------
{
  const { ctx, page } = await newPage({ width: 390, height: 844 }, { isMobile: true, hasTouch: true })
  await page.goto(`${BASE}/stop/41`, { waitUntil: 'domcontentloaded' })
  await settle(page)
  let m = await measure(page, [{ lng: STOP.longitude, lat: STOP.latitude }])
  check('móvil · parada centrada en la ventana', centred(m) === true, String(centred(m)))

  // Rotation
  await page.setViewportSize({ width: 844, height: 390 })
  await page.waitForTimeout(400) // let MapLibre's resize observer run before measuring
  await settle(page)
  m = await measure(page, [{ lng: STOP.longitude, lat: STOP.latitude }])
  check('móvil · tras rotar a horizontal sigue centrada', centred(m) === true, String(centred(m)))
  await page.setViewportSize({ width: 390, height: 844 })
  await page.waitForTimeout(400)
  await settle(page)

  // Fullscreen panel
  await page.locator('button:has([class*="maximize-2"])').first().click()
  await page.waitForTimeout(900)
  await settle(page)
  m = await measure(page, [{ lng: STOP.longitude, lat: STOP.latitude }])
  check('móvil · al abrir pantalla completa, centrada en la pantalla', centred(m) === true, String(centred(m)))
  await page.screenshot({ path: `${OUT}/mobile-stop-fullscreen.png` })

  // Previous move with different padding (fullscreen = 10 px) → client-side nav to a line
  await page.locator('button:has([class*="minimize-2"])').first().click()
  await page.waitForTimeout(900)
  await settle(page)
  m = await measure(page, [{ lng: STOP.longitude, lat: STOP.latitude }])
  check('móvil · al cerrar pantalla completa, vuelve centrada a la ventana', centred(m) === true, String(centred(m)))

  await page.evaluate((id) => document.querySelector('#__nuxt').__vue_app__.config.globalProperties.$router.push(`/line/${id}`), LINE_ID)
  await page.waitForTimeout(500)
  await settle(page)
  m = await measure(page, LINE_STOPS)
  check(`móvil · línea ${LINE_ID}: todas las paradas dentro de la ventana`, inside(m), JSON.stringify(m.win))
  check(`móvil · línea ${LINE_ID}: encuadre ajustado (no se queda lejos)`, tight(m) === true, String(tight(m)))
  await page.screenshot({ path: `${OUT}/mobile-line.png` })

  // Tab return after the viewport changed while hidden
  await setVisibility(page, 'hidden')
  await page.setViewportSize({ width: 412, height: 915 })
  await page.waitForTimeout(300)
  await setVisibility(page, 'visible')
  await page.waitForTimeout(300)
  await settle(page)
  m = await measure(page, LINE_STOPS)
  check('móvil · al volver a la pestaña con otro tamaño, la línea sigue encuadrada', inside(m) && tight(m) === true, String(tight(m)))

  // Container 0 at first attempt
  await page.evaluate(() => { document.querySelector('.maplibregl-map').parentElement.parentElement.style.display = 'none' })
  await store(page, `s.focusOnStop(arg)`, { id: STOP.id, name: STOP.name, latitude: STOP.latitude, longitude: STOP.longitude, lines: STOP.lines })
  await page.waitForTimeout(600)
  await page.evaluate(() => { document.querySelector('.maplibregl-map').parentElement.parentElement.style.display = '' })
  await page.waitForTimeout(400)
  await settle(page)
  m = await measure(page, [{ lng: STOP.longitude, lat: STOP.latitude }])
  check('móvil · contenedor a 0 px en el primer intento: se encuadra al aparecer', centred(m) === true, String(centred(m)))
  await ctx.close()
}

// ---------- Desktop ----------
{
  const { ctx, page } = await newPage({ width: 1440, height: 900 })
  await page.goto(`${BASE}/line/${LINE_ID}`, { waitUntil: 'domcontentloaded' })
  await settle(page)
  let m = await measure(page, LINE_STOPS)
  check(`escritorio · línea ${LINE_ID}: todas las paradas dentro de la ventana`, inside(m), JSON.stringify(m.win))
  check(`escritorio · línea ${LINE_ID}: encuadre ajustado`, tight(m) === true, String(tight(m)))
  await page.screenshot({ path: `${OUT}/desktop-line.png` })

  await page.evaluate(() => document.querySelector('#__nuxt').__vue_app__.config.globalProperties.$router.push('/stop/41'))
  await page.waitForTimeout(500)
  await settle(page)
  m = await measure(page, [{ lng: STOP.longitude, lat: STOP.latitude }])
  check('escritorio · parada centrada en la ventana (panel lateral a la izquierda)', centred(m) === true, String(centred(m)))

  await page.setViewportSize({ width: 1024, height: 768 })
  await page.waitForTimeout(400)
  await settle(page)
  m = await measure(page, [{ lng: STOP.longitude, lat: STOP.latitude }])
  check('escritorio · tras cambiar el tamaño de la ventana sigue centrada', centred(m) === true, String(centred(m)))
  await ctx.close()
}

// ---------- Home: user + nearby stops ----------
{
  const { ctx, page } = await newPage({ width: 390, height: 844 }, {
    isMobile: true, hasTouch: true,
    geolocation: { latitude: STOP.latitude + 0.0012, longitude: STOP.longitude - 0.0008, accuracy: 20 },
    permissions: ['geolocation'],
  })
  await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(1500)
  await settle(page)
  const event = await store(page, `return s.positionEvent && { type: s.positionEvent.type, points: s.positionEvent.points }`)
  const ok = event && event.points.length >= 2
  check('home · encuadre de usuario + paradas cercanas', !!ok, event ? `${event.type}, ${event.points.length} puntos` : 'sin evento')
  if (ok) {
    // Bring the window into view, then check every framed point is inside it.
    await page.evaluate(() => document.getElementById('mapPreviewContainer').scrollIntoView({ block: 'center' }))
    await page.waitForTimeout(300)
    await settle(page)
    const m = await measure(page, event.points)
    check('home · usuario y paradas cercanas dentro de la ventana', inside(m), JSON.stringify(m.win))
    await page.screenshot({ path: `${OUT}/mobile-home.png` })
  }
  await ctx.close()
}

// ---------- Stops above buses ----------
{
  const { ctx, page } = await newPage({ width: 390, height: 844 }, { isMobile: true, hasTouch: true })
  // A bus parked exactly on stop 41, and one 25 m away.
  await page.route('**/api/bus/vehicles', route => route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify([
      { id: 'T1', lineId: '13', lineName: '13', latitude: STOP.latitude, longitude: STOP.longitude, timestamp: Date.now() },
      { id: 'T2', lineId: '4', lineName: '4', latitude: STOP.latitude + 0.0002, longitude: STOP.longitude + 0.0001, timestamp: Date.now() },
    ]),
  }))
  await page.goto(`${BASE}/stop/41`, { waitUntil: 'domcontentloaded' })
  await settle(page)
  await page.waitForTimeout(1500)
  const order = await page.evaluate(() => {
    const ids = window.__busMap.getStyle().layers.map(l => l.id)
    return { stops: ids.indexOf('bus-stops'), vehicles: ids.indexOf('bus-vehicles'), halo: ids.indexOf('bus-vehicle-halo'), last: ids.length - 1 }
  })
  check('orden de capas: paradas por encima de buses', order.stops > order.vehicles && order.vehicles > order.halo, JSON.stringify(order))
  const top = await page.evaluate(({ lng, lat }) => {
    const m = window.__busMap
    const p = m.project([lng, lat])
    return m.queryRenderedFeatures([p.x, p.y], { layers: ['bus-stops', 'bus-vehicles'] }).map(f => `${f.layer.id}:${f.properties.id}`)
  }, { lng: STOP.longitude, lat: STOP.latitude })
  check('en el punto de la parada, lo de arriba es la parada (no el bus)', top[0] === 'bus-stops:41' && top.some(t => t.startsWith('bus-vehicles')), top.join(' > '))
  const clip = await page.evaluate(({ lng, lat }) => {
    const m = window.__busMap; const p = m.project([lng, lat]); const c = m.getContainer().getBoundingClientRect()
    return { x: Math.max(0, c.left + p.x - 60), y: Math.max(0, c.top + p.y - 60), width: 120, height: 120 }
  }, { lng: STOP.longitude, lat: STOP.latitude })
  await page.screenshot({ path: `${OUT}/stop-over-bus.png`, clip })
  // Tap where both are: the stop wins.
  const tapped = await page.evaluate(({ lng, lat }) => {
    const m = window.__busMap; const p = m.project([lng, lat])
    m.fire('click', { point: p, lngLat: m.unproject(p), originalEvent: new MouseEvent('click') })
    const s = document.querySelector('#__nuxt').__vue_app__.config.globalProperties.$pinia._s.get('map')
    return { highlightStopId: s.highlightStopId, selectedVehicle: s.selectedVehicle?.id ?? null }
  }, { lng: STOP.longitude, lat: STOP.latitude })
  check('tocar donde coinciden selecciona la parada', tapped.highlightStopId === '41' && !tapped.selectedVehicle, JSON.stringify(tapped))
  await ctx.close()
}

await browser.close()
const failed = results.filter(r => !r.ok)
console.log(`\n${results.length - failed.length}/${results.length} OK`)
process.exit(failed.length ? 1 : 0)
