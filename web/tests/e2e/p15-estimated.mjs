// A bus placed by the time left to its stops looks different from one placed by its GPS.
import { mkdirSync } from 'node:fs'
import { chromium } from 'playwright-core'
const BASE = process.env.BASE || 'http://localhost:3000'
const OUT = process.env.OUT || './e2e-shots'
mkdirSync(OUT, { recursive: true })
let failed = 0
const check = (name, ok, detail = '') => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`) }

const bus = (id, lineId, longitude, latitude, more) => ({ id, lineId, lineName: 'Prueba', longitude, latitude, bearing: 60, destination: 'Destino', delay: 0, isEstimate: false, ...more })
const buses = () => [
  bus('901', '4', -5.6668, 40.9690, { timestamp: Date.now() }),
  bus('902', '4', -5.6602, 40.9690, { timestamp: Date.now(), isEstimate: true, bearing: 200 }),
  bus('903', '7', -5.6635, 40.9720, { timestamp: Date.now(), isEstimate: true, bearing: 0 }),
]

for (const mode of ['gl', 'nogl']) {
  if (process.env.ONLY && process.env.ONLY !== mode) continue
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || undefined,
    args: mode === 'gl' ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] : ['--disable-gpu', '--disable-3d-apis'],
  })
  const page = await browser.newPage({ viewport: { width: 1000, height: 800 }, locale: 'es-ES' })
  await page.route('**/api/bus/vehicles', route => route.fulfill({ json: buses() }))
  await page.goto(`${BASE}/map`, { waitUntil: 'domcontentloaded' })
  if (mode === 'gl') {
    await page.waitForFunction(() => window.__busMap?.getLayer?.('bus-vehicles'), null, { timeout: 30000 })
    await page.evaluate(() => window.__busMap.jumpTo({ center: [-5.6635, 40.9700], zoom: 15 }))
    await page.waitForFunction(() => window.__busMap.queryRenderedFeatures({ layers: ['bus-vehicles'] }).length >= 3, null, { timeout: 20000 })
    const drawn = await page.evaluate(() => {
      const of = layer => Object.fromEntries(window.__busMap.queryRenderedFeatures({ layers: [layer] }).map(f => [f.properties.id, f.properties]))
      return { icons: of('bus-vehicles'), arrows: of('bus-vehicle-arrow') }
    })
    check(`${mode}: icono propio para el estimado`, drawn.icons[902]?.icon === 'bus-estimated:4' && drawn.icons[901]?.icon === 'bus-vehicle:4', `${drawn.icons[901]?.icon} / ${drawn.icons[902]?.icon}`)
    check(`${mode}: flecha en los dos, no sin rumbo`, !!drawn.arrows[901] && !!drawn.arrows[902] && !drawn.arrows[903])
  } else {
    await page.waitForSelector('.flat-map-vehicle', { state: 'attached', timeout: 30000 })
    await page.waitForTimeout(1500)
    const arrows = await page.locator('.flat-map-vehicle .flat-map-arrow').count()
    check(`${mode}: flecha en los dos, no sin rumbo`, arrows === 2, `${arrows}`)
  }
  await page.waitForTimeout(1500)
  await page.screenshot({ path: `${OUT}/p15-${mode}.png` })
  if (mode === 'gl') {
    const at = await page.evaluate(() => { const p = window.__busMap.project([-5.6602, 40.9690]); const r = window.__busMap.getContainer().getBoundingClientRect(); return { x: p.x + r.left, y: p.y + r.top } })
    await page.mouse.click(at.x, at.y)
  } else await page.locator('.flat-map-vehicle').nth(1).dispatchEvent('click')
  await page.waitForTimeout(2500)
  check(`${mode}: la ficha dice que la posición es estimada`, await page.locator('[data-estimated]').count() === 1)
  await page.screenshot({ path: `${OUT}/p15-${mode}-card.png` })
  await browser.close()
}
process.exit(failed ? 1 : 0)
