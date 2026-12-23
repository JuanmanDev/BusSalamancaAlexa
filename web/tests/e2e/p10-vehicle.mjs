// Point 10 check: a chosen bus. The map moves with it (looked at while it glides, not only once it
// has stopped), it says its number, line, destination and heading, its details
// are a small card over the full map, and the base map can be changed.
import { mkdirSync } from 'node:fs'
import { chromium } from 'playwright-core'

const BASE = process.env.BASE || 'http://localhost:3000'
const OUT = process.env.OUT || 'e2e-shots'
mkdirSync(OUT, { recursive: true })
const results = []
const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`) }

// A bus running line 5 to its end, 45 m further on each answer, and another one standing still.
const shape = (await (await fetch(`${BASE}/api/bus/all-lines-geometry?v=3&lineId=5`)).json())['5'].find(s => s.id === '11')
const KY = 111320, KX = KY * Math.cos(40.96 * Math.PI / 180)
const track = []
for (let i = 0; i + 1 < shape.points.length; i++) {
  const a = shape.points[i], b = shape.points[i + 1]
  const dx = (b.lng - a.lng) * KX, dy = (b.lat - a.lat) * KY, d = Math.hypot(dx, dy)
  for (let m = 0; m < d; m += 5) track.push({ lng: a.lng + (b.lng - a.lng) * m / d, lat: a.lat + (b.lat - a.lat) * m / d, bearing: Math.round((Math.atan2(dx, dy) * 180 / Math.PI + 360) % 360) || 360 })
}

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] })
const STORE = `window.__store = k => document.querySelector('#__nuxt').__vue_app__?.config.globalProperties.$pinia._s.get('map')[k]`
async function open(path, viewport, extra = {}) {
  const ctx = await browser.newContext({ viewport, locale: 'es-ES', timezoneId: 'Europe/Madrid', serviceWorkers: 'block', ...extra })
  const page = await ctx.newPage()
  await page.addInitScript(STORE)
  page.on('pageerror', e => check('sin errores en la página', false, e.stack?.slice(0, 400)))
  let step = 160
  await page.route('**/api/bus/vehicles', (route) => {
    step += 9
    const p = track[step]
    return route.fulfill({ json: [
      { id: '162', lineId: '5', lineName: 'Ciudad Jardín - Los Alcaldes', latitude: p.lat, longitude: p.lng, bearing: p.bearing, timestamp: Date.now(), destination: '' },
      { id: '900', lineId: '4', lineName: 'Cementerio - Puente Ladrillo', latitude: 40.97, longitude: -5.66, bearing: 90, timestamp: Date.now(), destination: '' },
    ] })
  })
  await page.goto(BASE + path, { waitUntil: 'load' })
  await page.waitForFunction(() => window.__busMap?.getLayer('bus-vehicles') && window.__store?.('vehicles')?.length, null, { timeout: 20000, polling: 200 }).catch(() => {})
  return { ctx, page }
}
const store = (page, key) => page.evaluate(k => window.__store(k), key)
/** Taps the bus on the map, as a finger would (through the map's own click). */
const tapBus = page => page.evaluate(() => {
  const m = window.__busMap, v = window.__store('vehicles').find(v => v.id === '162')
  m.jumpTo({ center: [v.longitude, v.latitude], zoom: 16 })
  return new Promise(done => m.once('idle', () => {
    const f = m.queryRenderedFeatures({ layers: ['bus-vehicles'] }).find(f => f.properties.id === '162')
    const point = m.project(f.geometry.coordinates)
    m.fire('click', { point, lngLat: m.unproject(point), originalEvent: new MouseEvent('click') })
    done()
  }))
})
/** How far the drawn bus gets from the middle of the free part of the map, sampled while it moves. */
const drift = (page, ms) => page.evaluate(ms => new Promise((done) => {
  const m = window.__busMap, seen = [], from = performance.now()
  const places = new Set()
  const tick = () => {
    const r = document.querySelector('[data-chosen-bus="162"]')?.getBoundingClientRect()
    const p = m.getPadding(), c = m.getContainer(), box = c.getBoundingClientRect()
    const x = box.x + (p.left + c.clientWidth - p.right) / 2, y = box.y + (p.top + c.clientHeight - p.bottom) / 2
    if (r) { seen.push(Math.hypot(r.x - x, r.y - y)); places.add(Object.values(m.unproject([r.x - box.x, r.y - box.y])).map(v => v.toFixed(6)).join()) } else seen.push(999)
    if (performance.now() - from < ms) setTimeout(tick, 120)
    else done({ worst: Math.round(Math.max(...seen)), places: places.size, samples: seen.length })
  }
  tick()
}), ms)

async function desktop() {
  const { ctx, page } = await open('/map', { width: 1280, height: 800 })
  await tapBus(page)
  const panel = page.locator('.glass-card', { hasText: 'Bus 162' })
  await panel.waitFor({ timeout: 4000 }).catch(() => {})
  check('escritorio · tocar un bus abre su tarjeta sobre el mapa completo', await panel.isVisible() && await store(page, 'isFullscreen'))
  await page.waitForTimeout(100)
  const box = await panel.boundingBox()
  check('escritorio · la tarjeta es pequeña y va centrada', !!box && Math.abs(box.x + box.width / 2 - 640) < 5 && box.width < 420, JSON.stringify(box))
  await page.waitForFunction(() => /Hacia/.test([...document.querySelectorAll('.glass-card')].find(c => /Bus 162/.test(c.innerText))?.innerText ?? ''), null, { timeout: 5000 }).catch(() => {})
  const text = (await panel.innerText()).replace(/\s+/g, ' ')
  check('número, línea y destino', /Bus 162/.test(text) && /Línea 5/.test(text) && /Hacia .*Los Alcaldes/.test(text), text)
  await page.waitForTimeout(1500)
  const drawn = await page.evaluate(() => {
    const el = document.querySelector('[data-chosen-bus="162"]'), box = el?.getBoundingClientRect()
    return { label: el?.dataset.label, pictures: el?.querySelectorAll('canvas').length, twice: window.__busMap.queryRenderedFeatures({ layers: ['bus-vehicles'] }).some(f => f.properties.id === '162' && f.properties.state !== 'chosen'), x: box?.x }
  })
  check('el bus elegido va aparte, encima de las paradas, y una sola vez', !!drawn.label && !drawn.twice, JSON.stringify(drawn))
  check('flecha y etiqueta en el mapa', drawn.pictures === 3 && drawn.label?.includes('162'))
  const a = await drift(page, 6500)
  check('el mapa sigue al bus mientras se mueve', a.worst < 30 && a.places > 5, JSON.stringify(a))
  await page.screenshot({ path: `${OUT}/bus-desktop.png` })

  const zoom = await page.evaluate(() => window.__busMap.getZoom())
  await page.getByRole('button', { name: 'Alejar' }).or(page.locator('button:has([class*="lucide:minus"])')).first().click()
  await page.waitForTimeout(3600)
  const b = await drift(page, 3000)
  check('tras cambiar el zoom lo sigue siguiendo', b.worst < 40 && await page.evaluate(() => window.__busMap.getZoom()) < zoom - 0.5, JSON.stringify(b))

  await page.mouse.move(900, 500); await page.mouse.down(); await page.mouse.move(700, 380, { steps: 6 }); await page.mouse.up()
  await page.waitForTimeout(600)
  const before = await page.evaluate(() => window.__busMap.getCenter().toArray())
  await page.waitForTimeout(3500)
  const after = await page.evaluate(() => window.__busMap.getCenter().toArray())
  check('arrastrar el mapa lo suelta, sin cerrar los detalles', before.join() === after.join() && await panel.isVisible())
  await page.getByRole('button', { name: 'Seguir bus' }).click()
  await page.waitForTimeout(3500)
  const c = await drift(page, 3000)
  check('«Seguir bus» vuelve a seguirlo', c.worst < 30, JSON.stringify(c))

  await page.getByRole('button', { name: 'Salir' }).click()
  await page.waitForTimeout(1200)
  check('salir del mapa completo cierra la tarjeta', !await panel.isVisible() && !await store(page, 'isFullscreen') && !await store(page, 'selectedVehicle'))
  await ctx.close()
}

async function desktopStop() {
  const { ctx, page } = await open('/stop/41', { width: 1280, height: 800 })
  await page.waitForTimeout(1500)
  await tapBus(page)
  await page.locator('.glass-card', { hasText: 'Bus 162' }).waitFor({ timeout: 4000 })
  await page.waitForTimeout(3500)
  const a = await drift(page, 3500)
  check('en la página de una parada también lo sigue', a.worst < 30, JSON.stringify(a))
  await page.getByRole('button', { name: 'Salir' }).click()
  await page.waitForTimeout(1800)
  const off = await page.evaluate(async () => {
    const m = window.__busMap, s = window.__store('stops').find(s => s.id === '41'), p = m.getPadding(), c = m.getContainer(), at = m.project([s.longitude, s.latitude])
    return Math.round(Math.hypot(at.x - (p.left + c.clientWidth - p.right) / 2, at.y - (p.top + c.clientHeight - p.bottom) / 2))
  })
  check('al salir vuelve a la parada', await store(page, 'highlightStopId') === '41' && off < 5, `${off} px`)
  // Another stop, tapped on the map: its page, beside the map.
  await page.evaluate(() => {
    const m = window.__busMap, s = window.__store('stops').find(s => s.id === '103'), at = [s.longitude, s.latitude]
    m.jumpTo({ center: at })
    return new Promise(done => m.once('idle', () => { const point = m.project(at); m.fire('click', { point, lngLat: m.unproject(point), originalEvent: new MouseEvent('click') }); done() }))
  })
  await page.waitForURL('**/stop/*', { timeout: 4000 })
  await page.waitForTimeout(800)
  const h1 = await page.locator('h1').first().boundingBox()
  check('tocar una parada abre su página a la derecha, sin pantalla completa', /\/stop\/103$/.test(page.url()) && !await store(page, 'isFullscreen') && h1.x > 800, page.url())
  await page.screenshot({ path: `${OUT}/stop-desktop.png` })
  await ctx.close()
}

async function phone() {
  const { ctx, page } = await open('/map', { width: 390, height: 844 }, { isMobile: true, hasTouch: true })
  await tapBus(page)
  const card = page.locator('.glass-card', { hasText: 'Bus 162' })
  await card.waitFor({ timeout: 4000 })
  check('móvil · tarjeta sobre el mapa completo', await store(page, 'isFullscreen'))
  await page.waitForTimeout(3500)
  const a = await drift(page, 4000)
  check('móvil · el mapa sigue al bus', a.worst < 30 && a.places > 3, JSON.stringify(a))
  await page.screenshot({ path: `${OUT}/bus-phone.png` })
  await ctx.close()
}

async function styles() {
  const { ctx, page } = await open('/map', { width: 1280, height: 800 })
  const state = () => page.evaluate(() => {
    const s = window.__busMap.getStyle()
    return { ours: s.layers.filter(l => l.id.startsWith('bus-')).length, buildings: s.layers.filter(l => l.type === 'fill-extrusion' && l.layout?.visibility !== 'none').length, casing: window.__busMap.getPaintProperty('bus-route-casing', 'line-color'), sources: Object.keys(s.sources).filter(k => !k.startsWith('bus-')).join(), name: s.name ?? '' }
  })
  const first = await state()
  check('mapa claro propio por defecto', /white/.test(first.name), JSON.stringify(first))
  const go = path => page.evaluate(p => document.querySelector('#__nuxt').__vue_app__.config.globalProperties.$router.push(p), path)
  for (const [id, dark] of [['liberty', false], ['dark', true], ['osm', false], ['fiord', true], ['auto', false]]) {
    await go('/settings')
    await page.locator(`label:has(input[name="map-style"][value="${id}"])`).click()
    if (id === 'liberty') { await page.waitForTimeout(800); await page.screenshot({ path: `${OUT}/settings-map.png`, fullPage: true }) }
    await go('/map')
    await page.waitForFunction(() => window.__busMap?.style && window.__busMap.getLayer('bus-stops') && window.__busMap.isStyleLoaded(), null, { timeout: 15000, polling: 200 }).catch(() => {})
    await page.waitForTimeout(500)
    const s = await state()
    check(`estilo ${id}`, s.ours === first.ours && s.buildings === 0 && (s.casing === '#111827') === dark, JSON.stringify(s))
  }
  // Changed while the map is on screen: the theme button.
  await page.locator('button[aria-label="Cambiar tema"], button:has([class*="lucide:moon"])').first().click()
  await page.waitForTimeout(3000)
  const night = await state()
  check('en automático, el tema oscuro cambia el mapa con todo dibujado', night.ours === first.ours && night.casing === '#111827', JSON.stringify(night))
  await page.screenshot({ path: `${OUT}/map-dark.png` })
  await ctx.close()
}

const only = process.env.ONLY?.split(',')
const parts = { desktop, desktopStop, phone, styles }
for (const [name, run] of Object.entries(parts)) {
  if (only && !only.includes(name)) continue
  await run().catch(e => check(name, false, e.message.split('\n')[0]))
}
await browser.close()
const failed = results.filter(ok => !ok).length
console.log(`\n${results.length - failed}/${results.length} OK`)
process.exit(failed ? 1 : 0)
