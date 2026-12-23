// Page changes (the chosen name travels to the title), the line from a stop's title to the map,
// the button back to what is selected, the map's credits and the way to the closed streets.
import { chromium } from 'playwright-core'

const BASE = process.env.BASE || 'http://localhost:3000'
const OUT = process.env.OUT
const results = []
const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`) }
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] })

async function open(viewport, path, extra = {}) {
  const context = await browser.newContext({ viewport, locale: 'es-ES', serviceWorkers: 'block', ...extra })
  const page = await context.newPage()
  page.setDefaultTimeout(15000)
  page.on('pageerror', e => check('sin errores en la página', false, e.message))
  // A transition that fails looks like a plain change of page: record what each one did.
  await page.addInitScript(() => {
    window.__vt = []
    const start = document.startViewTransition?.bind(document)
    if (!start) return
    document.startViewTransition = (arg) => {
      const t = start(arg)
      const entry = { ready: null, groups: [] }
      const from = performance.now()
      window.__vt.push(entry)
      t.ready.then(() => {
        entry.ready = true
        entry.ms = Math.round(performance.now() - from)
        entry.groups = document.getAnimations().map(a => a.effect?.pseudoElement).filter(Boolean)
        entry.from = document.documentElement.dataset.pageFrom
      }, (e) => { entry.ready = String(e) })
      t.finished.finally(() => { entry.finished = true })
      return t
    }
  })
  await page.goto(BASE + path, { waitUntil: 'load', timeout: 40000 })
  await page.waitForFunction(() => document.querySelector('#__nuxt')?.__vue_app__?.config.globalProperties.$pinia?._s.get('map'), null, { timeout: 30000 })
  await page.waitForTimeout(800)
  return page
}
const store = (page, fn, arg) => page.evaluate(([f, a]) => new Function('m', 'a', `return (${f})(m, a)`)(document.querySelector('#__nuxt').__vue_app__.config.globalProperties.$pinia._s.get('map'), a), [fn.toString(), arg])
const push = (page, path) => page.evaluate(p => { void document.querySelector('#__nuxt').__vue_app__.config.globalProperties.$router.push(p) }, path)
const mapReady = page => page.waitForFunction(() => window.__busMap?.loaded(), null, { timeout: 40000, polling: 300 })

/** Runs `act`, waits for its transition and returns what it did. */
async function change(page, act) {
  await page.evaluate(() => { window.__vt.length = 0 })
  await act()
  await page.waitForFunction(() => window.__vt.some(t => t.finished), null, { timeout: 15000 }).catch(() => {})
  await page.waitForTimeout(700)
  return page.evaluate(() => window.__vt.map(t => ({ ...t, left: document.querySelectorAll('[style*=view-transition-name]').length })))
}
const moved = (list, name) => list.length === 1 && list[0].ready === true && ['old', 'new'].every(side => list[0].groups.includes(`::view-transition-${side}(${name})`))
const say = list => JSON.stringify(list.map(t => ({ ready: t.ready, vt: [...new Set(t.groups.filter(g => g.includes('vt-')))].join(' '), from: t.from })))

async function names(viewport, label) {
  const page = await open(viewport, '/lines')
  let t = await change(page, () => page.locator('main a[href$="/line/9"]').first().click())
  check(`${label}: línea de la lista → título`, moved(t, 'vt-title') && moved(t, 'vt-badge') && t[0].left === 0, say(t))
  t = await change(page, () => page.goBack())
  check(`${label}: atrás, una sola transición`, t.length === 1 && t[0].ready === true, say(t))
  // From a list that has been scrolled: the title starts above the screen.
  await page.evaluate(() => scrollTo(0, 400))
  await page.waitForTimeout(300)
  const scrolled = await page.evaluate(() => scrollY)
  t = await change(page, () => page.locator('main a[href$="/line/15"]').first().click())
  check(`${label}: igual con la lista bajada`, scrolled > 0 && moved(t, 'vt-title') && await page.evaluate(() => scrollY) === 0, `${scrolled} px ${say(t)}`)
  t = await change(page, () => page.goBack())
  const back = await page.evaluate(() => scrollY)
  check(`${label}: y al volver, en su sitio`, moved(t, 'vt-title') && Math.abs(back - scrolled) < 5, `${back} px ${say(t)}`)
  t = await change(page, () => push(page, '/stops'))
  check(`${label}: Líneas → Paradas entra desde el final`, t.length === 1 && t[0].ready === true && t[0].from === 'end', say(t))
  const row = page.locator('main .flush-row a[href*="/stop/"]').nth(2)
  t = await change(page, () => row.click())
  check(`${label}: parada de la lista → título`, moved(t, 'vt-title') && moved(t, 'vt-badge'), say(t))
  // An arrival's line number, with its square, to the line's heading, and back to its row.
  const arrival = page.locator('main ul a[data-vt-badge^="line:"]').first()
  if (await arrival.waitFor({ timeout: 8000 }).then(() => true, () => false)) {
    t = await change(page, () => arrival.click())
    check(`${label}: número de línea en las llegadas → su cabecera`, moved(t, 'vt-badge') && t[0].left === 0 && /\/line\//.test(page.url()), say(t))
    t = await change(page, () => page.goBack())
    check(`${label}: y al volver, a su fila`, moved(t, 'vt-badge-from'), say(t))
  } else console.log('SKIP llegadas: none now')
  t = await change(page, () => push(page, '/line/9'))
  t = await change(page, () => page.locator('main ol a[href*="/stop/"]').nth(1).click())
  check(`${label}: parada de una línea → su cabecera`, moved(t, 'vt-title') && moved(t, 'vt-badge'), say(t))
  t = await change(page, () => push(page, '/'))
  check(`${label}: Parada → Inicio, sin fallo`, t.length === 1 && t[0].ready === true, say(t))
  t = await change(page, () => page.locator('main a[href*="/stop/"]').first().click())
  check(`${label}: parada de Inicio → título`, moved(t, 'vt-title') && moved(t, 'vt-badge'), say(t))
  check(`${label}: sin desplazamiento lateral`, await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth))

  // The full map's card.
  await push(page, '/map')
  await mapReady(page)
  await page.waitForTimeout(2500)
  await store(page, (m) => { m.setFullscreen(true, true); m.focusOnStop(m.stops.find(s => s.id === '28')) })
  await page.waitForTimeout(2000)
  t = await change(page, () => page.getByRole('button', { name: /tiempos|llegada/i }).last().click())
  check(`${label}: tarjeta del mapa → cabecera`, ['vt-title', 'vt-badge', 'vt-card'].every(n => moved(t, n)) && new URL(page.url()).pathname === '/stop/28', say(t))
  check(`${label}: el mapa queda recogido`, await store(page, m => !m.isFullscreen))
  await page.context().close()
}

async function map(viewport, label) {
  const page = await open(viewport, '/stop/28')
  if (viewport.width < 768) {
    await mapReady(page)
    const seen = await page.waitForSelector('.stop-connector', { timeout: 6000, state: 'attached' }).catch(() => null)
    check(`${label}: sin línea del título a la parada`, !seen)
  } else {
    await page.waitForSelector('.stop-connector', { timeout: 45000, state: 'attached' })
    await page.waitForTimeout(900)
    const c = await page.evaluate(() => {
      const m = document.querySelector('#__nuxt').__vue_app__.config.globalProperties.$pinia._s.get('map')
      const s = m.stops.find(x => x.id === '28')
      const p = window.__busMap.project([s.longitude, s.latitude])
      const ring = document.querySelector('.stop-connector circle')
      const from = document.querySelector('.stop-connector path').getPointAtLength(0)
      const r = document.querySelector('main h1').parentElement.parentElement.getBoundingClientRect()
      return { off: Math.hypot(ring.cx.baseVal.value - p.x, ring.cy.baseVal.value - p.y), from: [from.x, from.y], title: [r.left, r.top, r.right, r.bottom] }
    })
    const [fx, fy] = c.from
    check(`${label}: la línea une el título con la parada`, c.off < 4 && fx > c.title[0] - 12 && fx < c.title[2] + 12 && fy > c.title[1] - 12 && fy < c.title[3] + 12, JSON.stringify(c))
    if (OUT) await page.screenshot({ path: `${OUT}/connector-${label}.png` })
    await page.waitForSelector('.stop-connector', { state: 'detached', timeout: 8000 })
    check(`${label}: y se quita sola`, true)
  }

  const button = page.getByRole('button', { name: 'Volver a centrar' })
  check(`${label}: centrada, sin botón`, await button.count() === 0)
  const centre = () => page.evaluate(() => window.__busMap.getCenter().toArray())
  const before = await centre()
  const box = await page.locator('#mapPreviewContainer').boundingBox()
  const x = box.x + box.width / 2, y = box.y + box.height / 2
  await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + 90, y + 40, { steps: 6 }); await page.mouse.up()
  await button.waitFor({ timeout: 5000 })
  check(`${label}: al mover el mapa sale el botón`, true)
  if (OUT) await page.screenshot({ path: `${OUT}/recenter-${label}.png` })
  await button.click()
  await button.waitFor({ state: 'detached', timeout: 5000 })
  await page.waitForTimeout(1300)
  const after = await centre()
  check(`${label}: vuelve a la parada y se oculta`, Math.hypot(after[0] - before[0], after[1] - before[1]) < 0.0002 && await button.count() === 0)

  await push(page, '/line/9')
  await page.waitForTimeout(3500)
  check(`${label}: línea centrada, sin botón`, await button.count() === 0)
  await page.getByRole('button', { name: 'Acercar' }).click()
  await button.waitFor({ timeout: 5000 })
  await button.click()
  await button.waitFor({ state: 'detached', timeout: 5000 })
  check(`${label}: la línea también vuelve`, true)

  await push(page, '/map')
  await page.waitForTimeout(3000)
  await page.mouse.move(viewport.width / 2, viewport.height / 2); await page.mouse.down(); await page.mouse.move(viewport.width / 2 + 90, viewport.height / 2, { steps: 6 }); await page.mouse.up()
  await page.waitForTimeout(1200)
  check(`${label}: nada elegido en el mapa, sin botón`, await button.count() === 0)
  await push(page, '/line/9')
  await page.waitForTimeout(2500)
  check(`${label}: del mapa a una línea, la encuadra`, await store(page, m => m.currentContextId === '9' && m.positionEvent?.type === 'line' && m.linesToDraw.length > 0))
  await push(page, '/map')
  await page.waitForTimeout(2500)
  // Following a bus: dragged away, the button follows it again.
  if (await store(page, (m) => { if (!m.vehicles.length) return false; m.vehicleClick(m.vehicles[0]); return true })) {
    await page.waitForTimeout(1800)
    const following = await button.count() === 0
    await page.mouse.move(viewport.width / 2, 250); await page.mouse.down(); await page.mouse.move(viewport.width / 2 + 90, 280, { steps: 6 }); await page.mouse.up()
    await button.waitFor({ timeout: 5000 })
    await button.click()
    await page.waitForTimeout(600)
    check(`${label}: el bus también`, following && await store(page, m => m.followingVehicle))
  } else console.log('SKIP bus: none now')
  await page.context().close()
}

/** Pages without a map have another layout, and the planner's results another address. */
async function layouts() {
  const page = await open(PHONE, '/')
  const steps = [['/settings', '/'], ['/help', '/stop/28'], ['/notifications', '/lines'], ['/estimates', '/route'],
    [`/route/results?${new URLSearchParams({ origin: 'loc:40.9650,-5.6641', originName: 'Plaza Mayor', destination: 'loc:40.9495,-5.6847', destinationName: 'Vistahermosa' })}`, '/map']]
  for (const path of steps.flat()) {
    const t = await change(page, () => push(page, path))
    check(`ir a ${path.split('?')[0]}`, t.length === 1 && t[0].ready === true && t[0].finished && t[0].ms < 1500, `${t[0]?.ms} ms`)
  }
  await page.waitForFunction(() => window.__busMap?.loaded() && document.contains(window.__busMap.getContainer()), null, { timeout: 30000, polling: 300 })
  check('el mapa vuelve después de Ajustes', true)
  await page.context().close()
}

/** The bus's card over the full map → its line's page. */
async function bus(viewport, label) {
  const page = await open(viewport, '/map')
  for (const start of ['/map', '/stop/28']) {
    await push(page, start)
    await mapReady(page)
    await page.waitForTimeout(2500)
    const line = await store(page, (m) => { const v = m.vehicles.find(v => v.lineId !== '9') ?? m.vehicles[0]; if (v) m.vehicleClick(v); return v?.lineId })
    if (!line) { console.log('SKIP bus: none now'); break }
    await page.waitForTimeout(2000)
    const t = await change(page, () => page.getByRole('button', { name: 'Ver recorrido de línea' }).click())
    check(`${label}: tarjeta del bus en ${start} → línea`, ['vt-title', 'vt-badge', 'vt-card'].every(n => moved(t, n)) && new URL(page.url()).pathname === `/line/${line}`, `${t[0]?.ms} ms ${say(t)}`)
    await page.waitForTimeout(3000)
    const end = await store(page, m => ({ full: m.isFullscreen, bus: m.selectedVehicle?.id, event: m.positionEvent?.type, points: m.positionEvent?.points.length, away: m.canRecenter }))
    // The whole line in the map's window, not the bus or the stop it came from.
    const inside = await store(page, (m, line) => {
      const w = m.activeMapPreviewElement.getBoundingClientRect(), c = window.__busMap.getContainer().getBoundingClientRect()
      const on = m.stops.filter(s => s.lines?.includes(line) && s.longitude)
      return on.filter((s) => { const p = window.__busMap.project([s.longitude, s.latitude]); return p.x + c.left > w.left && p.x + c.left < w.right && p.y + c.top > w.top && p.y + c.top < w.bottom }).length / on.length
    }, line)
    check(`${label}: y el mapa encuadra la línea`, !end.full && !end.bus && end.points > 1 && !end.away && inside > 0.95, JSON.stringify({ ...end, inside }))
  }
  await page.context().close()
}

async function rest() {
  const page = await open({ width: 390, height: 844 }, '/map')
  await mapReady(page)
  await page.waitForSelector('.maplibregl-ctrl-attrib', { state: 'attached' })
  await page.waitForFunction(() => !document.querySelector('.maplibregl-ctrl-attrib.maplibregl-compact-show'), null, { timeout: 12000 })
  check('los créditos se pliegan solos', await page.locator('.maplibregl-ctrl-attrib-button').count() === 1)
  await push(page, '/lines'); await page.waitForTimeout(1500)
  await push(page, '/map'); await page.waitForTimeout(2000)
  check('y siguen plegados al volver', await page.locator('.maplibregl-ctrl-attrib.maplibregl-compact-show').count() === 0)
  await page.locator('.maplibregl-ctrl-attrib-button').click({ timeout: 4000 })
  await page.waitForTimeout(300)
  check('se abren al pulsar la «i»', /OpenStreetMap/.test(await page.locator('.maplibregl-ctrl-attrib-inner').innerText()))
  await push(page, '/')
  await page.waitForTimeout(1500)
  check('Inicio: últimos cambios', await page.getByRole('link', { name: 'Últimos cambios' }).getAttribute('href') === 'https://github.com/JuanmanDev/BusSalamancaAlexa/releases')
  const link = page.locator('main a[href$="/closures"]')
  if ((await (await fetch(`${BASE}/api/bus/closures`)).json()).length) {
    const top = (await link.boundingBox()).y
    check('Inicio: enlace a los cortes, uno y sin bajar', await link.count() === 1 && top < 844 - 64, `y ${Math.round(top)}`)
    if (OUT) await page.screenshot({ path: `${OUT}/home.png` })
    await link.click()
    await page.waitForURL(/\/closures$/)
    const located = await open({ width: 390, height: 844 }, '/', { geolocation: { latitude: 40.965, longitude: -5.664 }, permissions: ['geolocation'] })
    const badge = located.locator('main section a[href$="/closures"]')
    await badge.waitFor({ timeout: 15000 })
    check('Inicio con ubicación: enlace a la vista', (await badge.boundingBox()).y < 844 - 64)
    if (OUT) await located.screenshot({ path: `${OUT}/home-located.png` })
    await located.context().close()
  }
  await page.context().close()
  const calm = await open({ width: 390, height: 844 }, '/lines', { reducedMotion: 'reduce' })
  await push(calm, '/stops'); await calm.waitForURL(/\/stops$/); await calm.waitForTimeout(500)
  check('movimiento reducido: sin transición', await calm.evaluate(() => window.__vt.length === 0 && !document.documentElement.dataset.pageFrom))
  await calm.context().close()
}

const PHONE = { width: 390, height: 844 }, DESKTOP = { width: 1280, height: 800 }
const PARTS = { names: () => names(PHONE, 'móvil'), namesWide: () => names(DESKTOP, 'escritorio'), map: () => map(PHONE, 'móvil'), mapWide: () => map(DESKTOP, 'escritorio'), layouts, bus: () => bus(PHONE, 'móvil'), busWide: () => bus(DESKTOP, 'escritorio'), rest }
for (const part of process.argv[2] ? process.argv[2].split(',') : Object.keys(PARTS)) {
  await PARTS[part]().catch(e => check(part, false, e.message.split('\n')[0]))
}
await browser.close()
console.log(`${results.filter(Boolean).length}/${results.length}`)
process.exit(results.every(Boolean) ? 0 : 1)
