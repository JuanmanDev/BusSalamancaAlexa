// A line's page of buses: the banner that leads there, the buses in their place between stops,
// opening one and coming back. Buses are invented, on the line's real stops.
import { mkdirSync } from 'node:fs'
import { chromium } from 'playwright-core'
const BASE = process.env.BASE || 'http://localhost:3000'
const OUT = process.env.OUT || './e2e-shots'
const LINE = '5'
mkdirSync(OUT, { recursive: true })
let failed = 0
const check = (name, ok, detail = '') => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`) }

const [lines, stops] = await Promise.all(['lines', 'stops'].map(k => fetch(`${BASE}/api/bus/${k}`).then(r => r.json())))
const line = lines.find(l => l.id === LINE)
const place = new Map(stops.map(s => [s.id, s]))
const between = (id, direction, leg, done, more) => {
  const [a, b] = [direction.stops[leg], direction.stops[leg + 1]].map(s => place.get(s.id))
  const mid = k => a[k] + (b[k] - a[k]) * done
  return { id, lineId: LINE, lineName: line.name, longitude: mid('longitude'), latitude: mid('latitude'), bearing: 60, destination: 'Destino', delay: 0, isEstimate: false, timestamp: Date.now(), trip: { direction: direction.id, from: a.id, to: b.id, done }, ...more }
}
// Listed as the page does: the longest first.
const [out, back] = [...line.directions].sort((a, b) => b.stops.length - a.stops.length)
const buses = step => [
  between('201', out, 2, step ? 0.9 : 0.4),
  between('202', out, 5, 0.5, { isEstimate: true }),
  between('203', out, 5, 0.6),
  between('204', back, 3, 0.2),
  { ...between('205', back, 1, 0.5), trip: undefined },
  { ...between('301', back, 4, 0.5), lineId: '9' },
]

const MODES = {
  phone: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true },
  desktop: { viewport: { width: 1400, height: 900 } },
  nogl: { viewport: { width: 1200, height: 850 }, colorScheme: 'dark' },
  arabic: { viewport: { width: 390, height: 844 } },
}
async function run(mode, options) {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || undefined,
    args: mode === 'nogl' ? ['--disable-gpu', '--disable-3d-apis'] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  })
  const context = await browser.newContext({ locale: mode === 'arabic' ? 'ar' : 'es-ES', serviceWorkers: 'block', ...options })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  page.on('console', m => { if (/hydration|\[intlify\]/i.test(m.text())) errors.push(m.text()) })
  let step = 0, answer = () => buses(step)
  await page.route('**/api/bus/vehicles', route => route.fulfill({ json: answer() }))
  const shot = name => page.screenshot({ path: `${OUT}/p16-${mode}-${name}.png` })
  const prefix = mode === 'arabic' ? '/ar' : ''

  await page.goto(`${BASE}${prefix}/line/${LINE}`, { waitUntil: 'domcontentloaded' })
  const banner = page.locator('[data-line-buses]')
  await page.waitForFunction(() => /5/.test(document.querySelector('[data-line-buses]')?.textContent ?? ''), null, { timeout: 20000 }).catch(() => {})
  check(`${mode}: el banner cuenta los buses de la línea`, /5/.test(await banner.innerText()), (await banner.innerText()).replace(/\n/g, ' '))
  await page.waitForTimeout(1500)
  await shot('1-line')

  const transitions = page.evaluate(() => new Promise((done) => {
    const real = document.startViewTransition?.bind(document)
    if (!real) return done(['no'])
    window.__named = []
    document.startViewTransition = (update) => {
      const t = real(update)
      t.ready.then(() => window.__named.push([...new Set(document.getAnimations().map(a => /\((.*)\)/.exec(a.effect?.pseudoElement ?? '')?.[1]).filter(Boolean))]), e => window.__named.push([`failed: ${e.message}`]))
      return t
    }
    done([])
  }))
  await transitions
  await banner.click()
  await page.waitForURL(`**/line/${LINE}/buses`)
  await page.waitForSelector('[data-bus="201"]')
  // The first answer of a server just started takes a couple of seconds.
  await page.waitForSelector('[data-leg-time]', { timeout: 15000 }).catch(() => {})
  await page.waitForTimeout(1200)
  check(`${mode}: el número y el nombre viajan entre las dos páginas`, await page.evaluate(() => window.__named.at(-1)?.includes('vt-badge') && window.__named.at(-1)?.includes('vt-title')), JSON.stringify(await page.evaluate(() => window.__named.at(-1))))
  await shot('2-buses')
  check(`${mode}: solo sus buses, cada uno una vez`, (await page.locator('[data-bus]').evaluateAll(els => els.map(e => e.dataset.bus).sort().join())) === '201,202,203,204,205')
  const strip = await page.evaluate(() => {
    const strips = [...document.querySelectorAll('[data-line-strip]')]
    const mid = el => { const r = el.getBoundingClientRect(); return r.top + r.height / 2 }
    const at = i => mid(strips[0].querySelectorAll('li')[i])
    const bus = id => mid(document.querySelector(`[data-bus="${id}"]`))
    const heights = [...strips[0].querySelectorAll('li')].map(mid)
    return {
      strips: strips.length, share: (bus('201') - at(2)) / (at(3) - at(2)), apart: Math.abs(bus('202') - bus('203')),
      gaps: new Set(heights.slice(1).map((h, i) => Math.round(h - heights[i]))).size,
      times: strips[0].querySelectorAll('[data-leg-time]').length, stops: heights.length,
      wide: document.documentElement.scrollWidth > innerWidth,
    }
  })
  check(`${mode}: el bus va en su sitio entre dos paradas`, Math.abs(strip.share - 0.4) < 0.08, strip.share.toFixed(2))
  check(`${mode}: dos buses juntos no se tapan`, strip.apart >= 40, `${strip.apart}px`)
  check(`${mode}: distancias según el tiempo, con el tiempo escrito`, strip.gaps > 4 && strip.times === strip.stops - 1, `${strip.gaps} distancias, ${strip.times} tiempos, ${strip.stops} paradas`)
  check(`${mode}: nada se sale de ancho`, !strip.wide)
  if (mode === 'desktop' || mode === 'phone') {
    await page.waitForFunction(() => window.__busMap?.getLayer?.('bus-vehicles'), null, { timeout: 30000 })
    await page.waitForFunction(() => window.__busMap.queryRenderedFeatures({ layers: ['bus-vehicles'] }).length > 0, null, { timeout: 20000 }).catch(() => {})
    const drawn = await page.evaluate(() => {
      const of = layer => window.__busMap.queryRenderedFeatures({ layers: [layer] }).map(f => f.properties)
      const layers = window.__busMap.getStyle().layers.map(l => l.id).filter(id => /stop/.test(id))
      return { buses: [...new Set(of('bus-vehicles').map(p => p.id))].sort(), stops: [...new Set(layers.flatMap(of).map(p => p.state).filter(Boolean))] }
    })
    check(`${mode}: en el mapa solo buses de la línea y ninguna parada destaca`, drawn.buses.every(id => id.startsWith('2')) && drawn.buses.length > 0 && drawn.stops.every(s => s === 'dimmed'), JSON.stringify(drawn))
  }

  // Open one, and back to the list.
  const chip = page.locator('[data-bus="203"]')
  await chip.scrollIntoViewIfNeeded()
  const scrolled = await page.evaluate(() => scrollY)
  await chip.click()
  const card = page.locator('[data-vehicle-card]')
  await card.waitFor({ timeout: 5000 })
  await page.waitForTimeout(1500)
  check(`${mode}: tocar un bus lo abre en el mapa entero`, /203/.test(await card.innerText()))
  check(`${mode}: la ficha sale del propio bus`, await page.evaluate(() => window.__named.at(-1)?.includes('vt-card')), JSON.stringify(await page.evaluate(() => window.__named.at(-1))))
  check(`${mode}: el foco pasa a la ficha`, await page.evaluate(() => document.activeElement?.hasAttribute('data-close-vehicle')))
  await shot('3-card')
  await page.locator('[data-close-vehicle]').click()
  await page.waitForTimeout(1200)
  check(`${mode}: cerrar vuelve a la lista, donde estaba`, await card.count() === 0 && await chip.isVisible() && Math.abs(await page.evaluate(() => scrollY) - scrolled) < 4 && await page.evaluate(() => document.activeElement?.dataset.bus) === '203')

  const estimated = page.locator('[data-bus="202"]')
  await estimated.click()
  await page.waitForTimeout(1200)
  const note = page.locator('[data-estimated] button')
  check(`${mode}: posición estimada, en una línea pequeña`, (await note.boundingBox()).height <= 34 && await page.locator('[data-estimated] p').count() === 0, await note.innerText())
  await note.click()
  await page.waitForTimeout(700)
  check(`${mode}: y su botón explica el cálculo`, await page.locator('[data-estimated] p').isVisible() && await note.getAttribute('aria-expanded') === 'true')
  await shot('4-estimated')
  await page.locator('[data-close-vehicle]').click()
  await page.waitForTimeout(800)

  step = 1
  const moved = await page.waitForFunction(() => {
    const strip = document.querySelector('[data-line-strip]'), li = strip.querySelectorAll('li')
    const mid = el => { const r = el.getBoundingClientRect(); return r.top + r.height / 2 }
    return (mid(document.querySelector('[data-bus="201"]')) - mid(li[2])) / (mid(li[3]) - mid(li[2])) > 0.85
  }, null, { timeout: 25000 }).then(() => true, () => false)
  check(`${mode}: avanza con cada lectura`, moved)

  await page.goBack()
  await page.waitForURL(`**/line/${LINE}`)
  await page.waitForTimeout(1000)
  if (mode === 'desktop') {
    const stands = await page.waitForFunction(() => {
      const map = window.__busMap
      const layers = map.getStyle().layers.map(l => l.id).filter(id => /stop/.test(id))
      return map.queryRenderedFeatures({ layers }).some(f => f.properties.state === 'highlighted')
    }, null, { timeout: 15000 }).then(() => true, () => false)
    check(`${mode}: en la página de la línea sus paradas vuelven a destacar`, stands)
  }
  check(`${mode}: sin errores`, errors.length === 0, errors.slice(0, 3).join(' | ').slice(0, 400))
  if (mode === 'phone') {
    answer = () => buses(0).filter(b => b.lineId !== LINE)
    await page.goto(`${BASE}/line/${LINE}/buses`, { waitUntil: 'domcontentloaded' })
    const none = await page.waitForFunction(() => /no hay buses/i.test(document.querySelector('[data-bus-count]')?.textContent ?? ''), null, { timeout: 15000 }).then(() => true, () => false)
    check(`${mode}: sin buses, lo dice`, none)
    for (const [what, reply] of [['de noche', r => r.fulfill({ json: [] })], ['si el servidor falla', r => r.fulfill({ status: 503, body: '' })]]) {
      await page.unroute('**/api/bus/vehicles')
      await page.route('**/api/bus/vehicles', reply)
      await page.goto(`${BASE}/line/${LINE}/buses`, { waitUntil: 'domcontentloaded' })
      check(`${mode}: ${what}, dice que no llegan posiciones`, await page.waitForFunction(() => /no llega la posición/i.test(document.querySelector('[data-bus-count]')?.textContent ?? ''), null, { timeout: 15000 }).then(() => true, () => false))
    }
    await page.goto(`${BASE}/mcp`, { waitUntil: 'domcontentloaded' })
    await page.waitForTimeout(1500)
    check('la página de MCP cabe en un teléfono', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await page.screenshot({ path: `${OUT}/p16-mcp.png`, fullPage: true })
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await page.locator('pre + *, button:has-text("Copiar")').first().click()
    await page.waitForTimeout(300)
    check('copiar la dirección', await page.evaluate(() => navigator.clipboard.readText()) === 'https://mcp.bussalamanca.juanman.tech/mcp' && await page.getByText('Copiado').first().isVisible())
  }
  await browser.close()
}
const wanted = (process.env.ONLY ?? Object.keys(MODES).join()).split(',')
for (const mode of wanted) await run(mode, MODES[mode]).catch((e) => { check(`${mode}: termina`, false, e.message.split('\n')[0]) })
process.exit(failed ? 1 : 0)
