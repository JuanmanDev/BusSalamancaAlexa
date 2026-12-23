// "See where the bus is": from a stop's list, the home screen and the alerts, the map shows the
// awaited bus and the stop together, clear of the bus's card, and closing goes back to the list.
// Parts to run only some (first argument): phone,small,desktop,home,alerts,missing
import { chromium } from 'playwright-core'

const BASE = process.env.BASE || 'http://localhost:3000'
const OUT = process.env.OUT
const results = []
const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`) }
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] })
const STOP = '28'
const stop = (await (await fetch(`${BASE}/api/bus/stops`)).json()).find(s => s.id === STOP)
const BUTTON = 'Ver dónde está el bus'

/** Bus 162 comes to the stop from the south (where the card is), nearer on each answer. */
async function open(path, viewport, { located = true } = {}) {
  const context = await browser.newContext({ viewport, locale: 'es-ES', timezoneId: 'Europe/Madrid', serviceWorkers: 'block', hasTouch: viewport.width < 768 })
  const page = await context.newPage()
  page.setDefaultTimeout(15000)
  page.on('pageerror', e => check('sin errores en la página', false, e.stack?.slice(0, 500)))
  let step = 0
  const other = { id: '900', lineId: '4', lineName: 'Otra', latitude: 40.97, longitude: -5.66, bearing: 90, destination: '' }
  await page.route('**/api/bus/vehicles', (route) => {
    step++
    const bus = { id: '162', lineId: '5', lineName: 'Ciudad Jardín - Los Alcaldes', latitude: stop.latitude - 0.009 + step * 0.0003, longitude: stop.longitude + 0.002, bearing: 340, destination: '' }
    return route.fulfill({ json: [other, ...(located ? [bus] : [])].map(v => ({ ...v, timestamp: Date.now() })) })
  })
  const due = Date.now() + 7 * 60_000 + 20_000
  const arrival = (lineId, vehicleRef, at, destination) => ({ lineId, lineName: lineId, destination, expectedArrivalTime: new Date(at).toISOString(), vehicleRef })
  await page.route('**/api/bus/arrivals?*', (route) => {
    const now = new Date().toISOString()
    const ids = (new URL(route.request().url()).searchParams.get('stops') ?? '').split(',')
    return route.fulfill({ json: { serverTime: now, stops: Object.fromEntries(ids.map(id => [id, { observedAt: now, arrivals: [
      arrival('4', '900', Date.now() + 50_000, 'Otro destino'),
      arrival('5', '162', due, 'Los Alcaldes de prueba con nombre largo'),
      arrival('9', null, due + 300_000, 'Sin bus asignado'),
    ] }])) } })
  })
  // The alerts' worker asks for one stop at a time.
  await page.route('**/api/bus/stop/*/arrivals', route => route.fulfill({ json: [{ ...arrival('5', '162', due, 'Los Alcaldes de prueba con nombre largo'), status: 'ok' }] }))
  await page.goto(BASE + path, { waitUntil: 'load', timeout: 40000 })
  await page.waitForFunction(() => document.querySelector('#__nuxt')?.__vue_app__?.config.globalProperties.$pinia?._s.get('map'), null, { timeout: 30000 })
  return page
}
const store = (page, fn) => page.evaluate(f => new Function('m', `return (${f})(m)`)(document.querySelector('#__nuxt').__vue_app__.config.globalProperties.$pinia._s.get('map')), fn.toString())
const row = page => page.locator('li.flush-row', { hasText: 'Los Alcaldes de prueba' }).first()
const card = page => page.locator('.glass-card', { hasText: 'Bus 162' })
const shot = (page, name) => OUT ? page.screenshot({ path: `${OUT}/${name}.png` }) : undefined

/** Where the bus and the stop are drawn, and the free part of the map: above the card, off the column. */
async function framing(page) {
  await page.waitForFunction(() => window.__busMap?.style && window.__busMap.getContainer().isConnected && window.__busMap.getLayer('bus-vehicles') && window.__busMap.isStyleLoaded(), null, { timeout: 40000, polling: 300 })
  await page.waitForTimeout(1800)
  const top = (await card(page).boundingBox()).y
  return page.evaluate(([stop, top]) => {
    const app = document.querySelector('#__nuxt').__vue_app__.config.globalProperties.$pinia._s.get('map')
    const m = window.__busMap, box = m.getContainer().getBoundingClientRect()
    const column = app.isFullscreen ? null : document.querySelector('.page-column')?.getBoundingClientRect()
    const at = ([lng, lat]) => { const p = m.project([lng, lat]); return { x: Math.round(p.x + box.left), y: Math.round(p.y + box.top) } }
    const v = app.selectedVehicle
    const free = { right: Math.round(column && column.left > 0 ? column.left : innerWidth), bottom: Math.round(top) }
    const points = { bus: at([v.longitude, v.latitude]), stop: at([stop.longitude, stop.latitude]) }
    const ok = Object.values(points).every(p => p.x > 10 && p.y > 10 && p.x < free.right - 10 && p.y < free.bottom - 10)
    return { ok, ...points, free, zoom: +m.getZoom().toFixed(2) }
  }, [{ longitude: stop.longitude, latitude: stop.latitude }, top])
}

/** The biggest hop of the drawn bus from one frame to the next, while the map moves with it. */
const smoothness = page => page.evaluate(() => new Promise((done) => {
  const m = window.__busMap, from = performance.now(), hops = []
  let last = null, redraws = 0
  const see = () => {
    const r = document.querySelector('[data-chosen-bus="162"]')?.getBoundingClientRect()
    if (r) {
      const at = m.unproject([r.x, r.y])
      if (last) { hops.push(Math.hypot(r.x - last.x, r.y - last.y)); if (Math.abs(at.lat - last.lat) > 1e-8) redraws++ }
      last = { x: r.x, y: r.y, lat: at.lat }
    }
    if (performance.now() - from < 6500) requestAnimationFrame(see)
    else done({ hop: hops.length ? +Math.max(...hops).toFixed(1) : null, redraws })
  }
  see()
}))

async function phone(viewport, label) {
  const page = await open(`/stop/${STOP}`, viewport)
  await row(page).waitFor()
  await page.waitForTimeout(700)
  check(`${label}: solo tienen botón las filas con bus`, await page.locator('li.flush-row').getByRole('button', { name: BUTTON }).count() === 2)
  const times = await page.locator('li.flush-row').evaluateAll(rows => rows.map(r => [...r.children].map(c => Math.round(c.getBoundingClientRect().right))))
  check(`${label}: los minutos quedan en columna`, new Set(times.map(t => t.at(-1))).size === 1, JSON.stringify(times))
  const name = await row(page).locator('.flush-body').evaluate(e => Math.round(e.getBoundingClientRect().width))
  check(`${label}: queda sitio para el destino`, name >= 100, `${name}px`)
  await shot(page, `mybus-list-${label}`)
  await page.evaluate(() => window.scrollTo(0, 140))
  await page.waitForTimeout(300)
  const scrolled = await page.evaluate(() => scrollY)
  await row(page).getByRole('button', { name: BUTTON }).click()
  await card(page).waitFor()
  check(`${label}: se abre el mapa entero`, await store(page, m => m.isFullscreen && m.waitingStop?.id === '28'))
  const a = await framing(page)
  check(`${label}: bus y parada a la vista, sobre la tarjeta`, a.ok, JSON.stringify(a))
  check(`${label}: no pide recentrar sin haber movido el mapa`, !await store(page, m => m.canRecenter))
  const text = (await card(page).innerText()).replace(/\s+/g, ' ')
  check(`${label}: la tarjeta dice la parada y los minutos`, text.includes(stop.name) && /[67] min/.test(text), text)
  await shot(page, `mybus-map-${label}`)
  await page.waitForTimeout(2500)
  const glide = await smoothness(page)
  check(`${label}: el bus se desliza, no salta`, glide.hop !== null && glide.hop < 6 && glide.redraws > 30, JSON.stringify(glide))
  const b = await framing(page)
  check(`${label}: sigue encuadrando a los dos al acercarse`, b.ok && b.zoom > a.zoom, JSON.stringify(b))
  await page.evaluate(() => { const m = window.__busMap; m.fire('movestart', { originalEvent: new MouseEvent('mousedown') }); m.panBy([200, 0], { duration: 0 }) })
  await page.waitForTimeout(4000)
  check(`${label}: movido a mano, se queda y ofrece volver`, await store(page, m => m.canRecenter))
  await store(page, m => { m.recenter() })
  const c = await framing(page)
  check(`${label}: recentrar vuelve a los dos`, c.ok && !await store(page, m => m.canRecenter), JSON.stringify(c))
  await page.getByRole('button', { name: 'Seguir bus' }).click()
  await page.waitForTimeout(1500)
  check(`${label}: «Seguir bus» sigue solo al bus`, await store(page, m => m.followingVehicle))
  const follow = await smoothness(page)
  check(`${label}: y también se desliza`, follow.hop !== null && follow.hop < 6 && follow.redraws > 30, JSON.stringify(follow))
  await card(page).getByRole('button', { name: 'Cerrar' }).click()
  await card(page).waitFor({ state: 'detached' })
  await page.waitForTimeout(900)
  const end = await store(page, m => ({ full: m.isFullscreen, stop: m.highlightStopId, bus: m.selectedVehicle, y: scrollY }))
  check(`${label}: cerrar devuelve a la lista, donde estaba`, !end.full && end.stop === '28' && !end.bus && Math.abs(end.y - scrolled) < 3, JSON.stringify({ ...end, scrolled }))
  await page.context().close()
}

async function desktop() {
  const page = await open(`/stop/${STOP}`, { width: 1280, height: 800 })
  await row(page).getByRole('button', { name: BUTTON }).click()
  await card(page).waitFor()
  const a = await framing(page)
  check('escritorio: bus y parada en el mapa, junto a la lista', a.ok && !await store(page, m => m.isFullscreen) && await row(page).isVisible(), JSON.stringify(a))
  const box = await card(page).boundingBox()
  check('escritorio: la tarjeta no tapa la columna', box.x > 0 && box.x + box.width <= a.free.right, JSON.stringify(box))
  await shot(page, 'mybus-desktop')
  await card(page).getByRole('button', { name: 'Cerrar' }).click()
  await card(page).waitFor({ state: 'detached' })
  await page.waitForTimeout(1500)
  check('escritorio: cerrar vuelve a la parada', await store(page, m => m.highlightStopId === '28' && m.positionEvent.points.length === 1))
  await page.context().close()
}

async function home() {
  const page = await open('/', { width: 390, height: 844 })
  await page.evaluate(([id, name]) => {
    const app = document.querySelector('#__nuxt').__vue_app__
    void app.config.globalProperties.$router.push(`/stop/${id}`)
    return name
  }, [STOP, stop.name])
  await page.getByRole('button', { name: /favorit/i }).first().click()
  await page.waitForTimeout(500)
  await page.evaluate(() => { void document.querySelector('#__nuxt').__vue_app__.config.globalProperties.$router.push('/') })
  await page.waitForURL(u => u.pathname === '/')
  await row(page).waitFor()
  await page.waitForTimeout(800)
  await row(page).scrollIntoViewIfNeeded()
  await shot(page, 'mybus-home')
  await row(page).getByRole('button', { name: BUTTON }).click()
  await card(page).waitFor()
  const a = await framing(page)
  check('inicio: abre el bus sin entrar en la parada', a.ok && new URL(page.url()).pathname === '/', JSON.stringify(a))
  await card(page).getByRole('button', { name: 'Cerrar' }).click()
  await page.waitForTimeout(900)
  check('inicio: cerrar vuelve al inicio', !await store(page, m => m.isFullscreen || !!m.selectedVehicle))
  await page.context().close()
}

async function alerts() {
  const page = await open(`/stop/${STOP}`, { width: 390, height: 844 })
  await row(page).getByRole('button', { name: 'Avisar con notificaciones' }).click()
  await page.waitForTimeout(800)
  await page.evaluate(() => { void document.querySelector('#__nuxt').__vue_app__.config.globalProperties.$router.push('/notifications') })
  await page.waitForURL('**/notifications')
  const see = page.getByRole('button', { name: BUTTON })
  await see.waitFor()
  await page.waitForTimeout(800)
  await shot(page, 'mybus-alerts')
  await see.click()
  await page.waitForURL(`**/stop/${STOP}`)
  await card(page).waitFor()
  const a = await framing(page)
  check('avisos: lleva a la parada con el bus en el mapa', a.ok, JSON.stringify(a))
  await page.context().close()
}

async function missing() {
  const page = await open(`/stop/${STOP}`, { width: 390, height: 844 }, { located: false })
  await row(page).getByRole('button', { name: BUTTON }).click()
  await page.getByText('Ahora mismo no sabemos dónde está este bus').first().waitFor()
  check('sin posición: lo dice y no abre el mapa', !await store(page, m => m.isFullscreen))
  await page.context().close()
}

const parts = {
  phone: () => phone({ width: 390, height: 844 }, 'movil'),
  small: () => phone({ width: 360, height: 640 }, 'movil-pequeno'),
  desktop, home, alerts, missing,
}
for (const part of (process.argv[2] ?? Object.keys(parts).join()).split(',')) {
  await parts[part]().catch(e => check(part, false, e.message.split('\n').slice(0, 3).join(' ')))
}
await browser.close()
console.log(`${results.filter(Boolean).length}/${results.length}`)
process.exit(results.every(Boolean) ? 0 : 1)
