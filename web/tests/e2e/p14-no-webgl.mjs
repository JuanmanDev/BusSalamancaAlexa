// Without WebGL (graphics acceleration off, a blocked GPU) the plain map takes over: tiles, stops,
// taps and zoom buttons work. With it, MapLibre is used and the plain map is never downloaded.
// In both, the drawing shown meanwhile comes with the HTML and goes away.
// BASE, CHROMIUM_PATH and OUT as in the other checks; ONLY=gl or ONLY=nogl runs one half.
import { mkdirSync } from 'node:fs'
import { chromium } from 'playwright-core'

const BASE = process.env.BASE || 'http://localhost:3000'
const OUT = process.env.OUT || 'e2e-shots'
mkdirSync(OUT, { recursive: true })
let failed = 0
const check = (name, ok, detail = '') => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`) }
const MODES = {
  gl: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  nogl: ['--disable-gpu', '--disable-software-rasterizer', '--disable-3d-apis'],
}
const VIEWS = { desktop: { width: 1280, height: 800 }, phone: { width: 390, height: 844 } }

const html = await (await fetch(`${BASE}/map`)).text()
check('the loader comes with the HTML', html.includes('map-loader'))

async function run(browser, mode, view, path) {
  const name = `${mode} ${view} ${path}`
  const context = await browser.newContext({ viewport: VIEWS[view], locale: 'es-ES', serviceWorkers: 'block' })
  try {
    const page = await context.newPage()
    const errors = []
    const flat = []
    let tiles = 0
    page.on('pageerror', e => errors.push(e.message))
    page.on('console', m => { if (m.type() === 'error' && /webgl|hydrat|plain map/i.test(m.text())) errors.push(m.text()) })
    page.on('request', r => { if (/leaflet|flatMap/i.test(r.url())) flat.push(r.url()) })
    page.on('response', r => { if (r.url().includes('tile.openstreetmap.org') && r.ok()) tiles++ })
    const started = Date.now()
    await page.goto(BASE + path, { waitUntil: 'commit' })
    await page.waitForSelector('.map-loader', { state: 'attached', timeout: 10_000 })
    const ready = await page.waitForFunction(() => window.__busMap, null, { timeout: 15_000, polling: 100 }).then(() => true, () => false)
    check(`${name}: the map starts`, ready, `${Date.now() - started} ms`)
    if (!ready) return
    check(`${name}: the loader goes`, await page.waitForSelector('.map-loader', { state: 'detached', timeout: 3000 }).then(() => true, () => false))
    await page.waitForTimeout(3000)
    const shot = `${OUT}/p14-${mode}-${view}-${path.replace(/\W+/g, '_')}.png`
    await page.screenshot({ path: shot })
    if (mode === 'gl') {
      check(`${name}: no plain map`, !(await page.$('.leaflet-container')) && !flat.length)
    } else {
      check(`${name}: tiles`, tiles > 0, `${tiles}`)
      const stops = await page.locator('.flat-map-stop').count()
      check(`${name}: stops`, stops > 0, `${stops}`)
      const zoom = () => page.evaluate(() => window.__busMap.getZoom())
      const before = await zoom()
      await page.getByLabel('Acercar').first().click()
      await page.waitForTimeout(1200)
      check(`${name}: zoom button`, Math.abs(await zoom() - before - 1) < 0.05, `${before} → ${await zoom()}`)
      if (path === '/map') {
        const at = await page.evaluate(() => {
          for (const el of document.querySelectorAll('.flat-map-stop img')) {
            const r = el.getBoundingClientRect()
            const x = r.x + r.width / 2
            const y = r.y + r.height / 2
            if (x > 60 && y > 200 && x < innerWidth - 60 && y < innerHeight - 200 && document.elementFromPoint(x, y) === el) return { x, y }
          }
        })
        if (at) await page.mouse.click(at.x, at.y)
        await page.waitForTimeout(1500)
        const opened = await page.evaluate(() => !!document.querySelector('[data-vt-card^="stop:"]') || /\/stop\//.test(location.pathname))
        check(`${name}: tapping a stop opens it`, !!at && opened)
        await page.screenshot({ path: shot.replace('.png', '-stop.png') })
      }
    }
    check(`${name}: no errors`, !errors.length, errors.join(' | ').slice(0, 300))
  } finally {
    await context.close()
  }
}

for (const mode of Object.keys(MODES).filter(m => !process.env.ONLY || process.env.ONLY === m)) {
  // One page at a time: several maps drawn by the CPU at once slow each other down.
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, args: MODES[mode] })
  for (const view of Object.keys(VIEWS)) for (const path of ['/', '/map', '/stop/41']) await run(browser, mode, view, path)
  await browser.close()
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
