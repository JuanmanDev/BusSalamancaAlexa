// The map page's filter, the search box and the page of closed streets.
import { chromium } from 'playwright-core'

const BASE = process.env.BASE || 'http://localhost:3000'
const results = []
const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`) }
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] })
const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'es-ES', serviceWorkers: 'block' })).newPage()
page.setDefaultTimeout(10000)
page.on('pageerror', e => check('sin errores en la página', false, e.message))

const closures = await (await fetch(`${BASE}/api/bus/closures`)).json()
const shown = () => page.evaluate(() => {
  const m = document.querySelector('#__nuxt').__vue_app__.config.globalProperties.$pinia._s.get('map')
  return { stops: m.stops.map(s => s.id), buses: m.vehicles.map(v => v.id), lines: [...new Set(m.vehicles.map(v => v.lineId))], closures: m.drawnClosures.map(c => c.id), routes: m.linesToDraw.length, card: m.selectedClosure?.id }
})
const push = path => page.evaluate(p => document.querySelector('#__nuxt').__vue_app__.config.globalProperties.$router.push(p), path)

await page.goto(`${BASE}/map`, { waitUntil: 'load', timeout: 30000 })
await page.waitForFunction(() => document.querySelector('#__nuxt').__vue_app__?.config.globalProperties.$pinia._s.get('map')?.vehicles.length, null, { timeout: 30000, polling: 300 })
await page.waitForTimeout(1000)
const all = await shown()
const drawn = () => page.evaluate(() => new Set(document.querySelector('#__nuxt').__vue_app__.config.globalProperties.$pinia._s.get('map').linesToDraw.map(l => l.id)).size)
const lineCount = (await (await fetch(`${BASE}/api/bus/lines`)).json()).length
await page.waitForFunction(() => document.querySelector('#__nuxt').__vue_app__.config.globalProperties.$pinia._s.get('map').linesToDraw.length > 20, null, { timeout: 15000 }).catch(() => {})
const everyLine = await drawn()
check('de entrada, «Todas»: los recorridos dibujados y nada oculto', everyLine > 10 && all.closures.length === closures.length && all.stops.length > 300, `${everyLine} de ${lineCount} líneas, ${all.closures.length}/${closures.length} cortes`)
await page.evaluate(() => { const m = document.querySelector('#__nuxt').__vue_app__.config.globalProperties.$pinia._s.get('map'); m.focusOnStop(m.stops.find(s => s.id === '28')) })
await page.waitForTimeout(400)
const withStop = await drawn()
await page.evaluate(() => document.querySelector('#__nuxt').__vue_app__.config.globalProperties.$pinia._s.get('map').clearHighlight())
await page.waitForTimeout(400)
check('una parada elegida quita los recorridos y al cerrarla vuelven', withStop === 0 && await drawn() === everyLine, `${withStop} → ${await drawn()}`)
const filter = page.locator('.glass-card button[aria-haspopup=listbox]').first()
await filter.click()
const input = page.locator('[data-slot=content] input')
const pick = async (query, name) => {
  await input.fill(query)
  await page.getByRole('option', { name }).first().click()
  await page.waitForTimeout(700)
  return shown()
}

for (const [label, kind] of [['Paradas', 'stops'], ['Buses', 'buses'], ['Obras y cortes de tráfico', 'closures']]) {
  if (!all[kind].length) { console.log(`SKIP ${label}: none now`); continue }
  const off = await pick(label, new RegExp(`^${label}$`))
  const on = await pick(label, new RegExp(`^${label}$`))
  check(`${label}: se ocultan y vuelven`, off[kind].length === 0 && on[kind].length > 0, `${off[kind].length} → ${on[kind].length}`)
}
let now = await pick('parada 41', /^41 ·/)
check('una sola parada', now.stops.join() === '41' && now.buses.length > 1, `${now.stops.length} paradas, ${now.buses.length} buses`)
now = await pick('línea 9', /CAPUCHINOS/)
check('más una línea: su recorrido, sus paradas y sus buses', now.routes > 0 && now.stops.length > 5 && now.stops.includes('41') && now.lines.every(l => l === '9'), `${now.stops.length} paradas, líneas ${now.lines}`)
const other = closures.find(c => !c.lines.includes('9'))
if (other) {
  now = await pick(other.street, other.street)
  check('más un corte fuera de la línea', now.closures.includes(other.id), other.street)
}
await page.keyboard.press('Escape')
await push('/stop/28')
await page.waitForTimeout(3000)
now = await shown()
check('el filtro no quita nada en otras páginas', now.stops.length === all.stops.length, `${now.stops.length}/${all.stops.length}`)
await push('/map')
await page.waitForTimeout(1500)
await page.getByTitle('Deseleccionar todas').click()
await page.waitForTimeout(500)
now = await shown()
check('«Ninguna» vuelve a mostrarlo todo', now.stops.length === all.stops.length && now.closures.length === all.closures.length && now.routes === 0)
await push('/lines'); await page.waitForTimeout(1200)
await push('/map'); await page.waitForTimeout(1800)
check('al volver se respeta «Ninguna»', await drawn() === 0)

await push('/closures')
await page.waitForTimeout(2000)
check('/closures lista todos los cortes', await page.locator('main button.flush-row').count() === closures.length, `${closures.length}`)

const search = async (query) => {
  if (!await page.locator('.animate-in').count()) await page.getByRole('button', { name: 'Buscar', exact: true }).first().click()
  await page.locator('.animate-in input').fill(query)
  await page.waitForTimeout(500)
  return page.locator('.animate-in').innerText()
}
check('búsqueda vacía: todas las páginas', (await search('')).match(/Inicio|Líneas|Paradas|Mapa|Ruta|Obras|Notificaciones|Ajustes|Ayuda|calculan/g)?.length >= 10)
for (const [query, answer] of [['inicio', /Inicio/], ['rutas', /Ruta/], ['oscuro', /Ajustes/], ['línea 9', /CAPUCHINOS/], ['parada 41', /Mirat, 43/]]) {
  check(`búsqueda «${query}»`, answer.test(await search(query)))
}
if (closures.length > 1) {
  for (const c of closures.slice(0, 2)) {
    await search(c.street)
    await page.locator('.animate-in button.flush-row', { hasText: c.street }).first().click()
    await page.waitForTimeout(3000)
    now = await shown()
    check('elegir un corte lleva a él en el mapa', now.card === c.id && new URL(page.url()).pathname === '/map', c.street)
  }
}

// A row of a list opens its street on the map; closing it goes back to what was there.
const card = p => p.locator('.glass-card.fixed', { hasText: /Hasta el/ })
const first = closures.find(c => c.lines.length) ?? closures[0]
if (first) {
  const row = p => p.locator('main button.flush-row', { hasText: first.street }).first()
  await push('/closures')
  await page.waitForTimeout(2500)
  await row(page).click()
  await page.waitForTimeout(2500)
  check('escritorio · un corte de la lista se abre sin salir de la página', (await shown()).card === first.id && await card(page).isVisible() && new URL(page.url()).pathname === '/closures')
  await card(page).getByRole('button').last().click()
  await page.waitForTimeout(800)
  check('escritorio · × cierra su tarjeta', await card(page).count() === 0)

  const stops = await (await fetch(`${BASE}/api/bus/stops`)).json()
  const touches = s => closures.some(c => c.stopIds.includes(s.id) || c.lines.some(l => s.lines?.includes(l)))
  const affected = stops.find(s => s.lines?.some(l => first.lines.includes(l))), free = stops.find(s => s.lines?.length && !touches(s))
  if (affected) {
    await push(`/stop/${affected.id}`)
    await page.waitForTimeout(3000)
    const centre = () => page.evaluate(() => window.__busMap.getCenter().toArray().map(n => +n.toFixed(4)).join())
    const before = await centre()
    await page.locator('section[aria-labelledby="stop-closures"] button', { hasText: first.street }).click()
    await page.waitForTimeout(2500)
    const there = await centre()
    await card(page).getByRole('button').last().click()
    await page.waitForTimeout(2500)
    check('parada · su corte se abre, y al cerrarlo el mapa vuelve a la parada', there !== before && await centre() === before, `/stop/${affected.id}: ${before} → ${there} → ${await centre()}`)
  }
  if (free) {
    await push(`/stop/${free.id}`)
    await page.waitForTimeout(2500)
    check('parada sin cortes: sin sección', await page.locator('h1').count() > 0 && await page.locator('#stop-closures').count() === 0, `/stop/${free.id}`)
  }

  const phone = await (await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'es-ES', serviceWorkers: 'block' })).newPage()
  await phone.goto(`${BASE}/closures`, { waitUntil: 'load', timeout: 30000 })
  await phone.waitForTimeout(2500)
  await row(phone).click()
  await card(phone).waitFor({ timeout: 15000 }).catch(() => {})
  check('móvil · un corte de la lista abre el mapa con su tarjeta', phone.url().includes(`/map?closure=${first.id}`) && await card(phone).isVisible(), phone.url())
}

await browser.close()
const failed = results.filter(ok => !ok).length
console.log(`\n${results.length - failed}/${results.length} OK`)
process.exit(failed ? 1 : 0)
