// Point 4: the same live map (stops + buses) on home, /map, stop and line pages, on a phone; and
// going back to a page reuses the map (no new map, quick re-frame).
import { chromium } from 'playwright-core'

// Any Chromium: CHROMIUM_PATH, or the one `npx playwright install chromium` downloads.
const exe = process.env.CHROMIUM_PATH || undefined
const BASE = process.env.BASE || 'http://localhost:3000'
const results = []
const check = (name, ok, detail = '') => { results.push({ name, ok }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`) }

const lines = await (await fetch(`${BASE}/api/bus/lines`)).json()
const vehicles = await (await fetch(`${BASE}/api/bus/vehicles`)).json()
// A line with buses running right now
const busyLine = Object.entries(vehicles.reduce((a, v) => (a[v.lineId] = (a[v.lineId] || 0) + 1, a), {})).sort((a, b) => b[1] - a[1])[0]?.[0] || '12'
const lineStopIds = new Set(lines.find(l => l.id === busyLine).directions.flatMap(d => d.stops.map(s => s.id)))

const browser = await chromium.launch({ executablePath: exe, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] })
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'es-ES',
  geolocation: { latitude: 40.9651, longitude: -5.6640, accuracy: 20 }, permissions: ['geolocation'] })
const page = await ctx.newPage()
page.on('pageerror', e => console.log('  pageerror:', e.message))

const settle = () => page.waitForFunction(() => {
  const m = window.__busMap
  return m && m.isStyleLoaded() && !m.isMoving() && m.getSource('bus-stops')
}, null, { timeout: 30000, polling: 100 }).then(() => page.waitForTimeout(1200))

const state = () => page.evaluate(() => {
  const m = window.__busMap
  const src = (id) => m.getSource(id)?._data?.features ?? m.getSource(id)?.serialize?.().data?.features ?? []
  const stops = src('bus-stops'); const buses = src('bus-vehicles')
  const el = document.getElementById('mapPreviewContainer')
  const r = el?.getBoundingClientRect()
  const inWindow = (layer) => r ? m.queryRenderedFeatures([[r.left, Math.max(r.top, 0)], [r.right, Math.min(r.bottom, innerHeight)]], { layers: [layer] }).length : 0
  return {
    stops: stops.length, buses: buses.length,
    stopsInWindow: inWindow('bus-stops'), busesInWindow: inWindow('bus-vehicles'),
    highlightedStops: stops.filter(f => f.properties.state === 'highlighted').map(f => f.properties.id),
    highlightedBuses: buses.filter(f => f.properties.state === 'highlighted').map(f => f.properties.lineId),
    tag: m.__probe ?? null, windowVisible: !!r && r.height > 0,
  }
})

const go = async (path) => {
  const t0 = Date.now()
  await page.evaluate((p) => document.querySelector('#__nuxt').__vue_app__.config.globalProperties.$router.push(p), path)
  await settle()
  return Date.now() - t0
}

await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' })
await settle()
await page.evaluate(() => { window.__busMap.__probe = 'first-map' })

for (const path of ['/', '/map', '/stop/41', `/line/${busyLine}`]) {
  const ms = await go(path)
  await page.waitForTimeout(3500) // a vehicles poll
  const s = await state()
  check(`${path}: el mismo mapa (no se crea otro)`, s.tag === 'first-map', `${ms} ms hasta encuadrar`)
  check(`${path}: paradas y buses en vivo`, s.stops > 300 && s.buses > 0, `paradas ${s.stops}, buses ${s.buses}; en la ventana ${s.stopsInWindow} paradas, ${s.busesInWindow} buses`)
  if (path.startsWith('/line/')) {
    const allLineStops = s.highlightedStops.every(id => lineStopIds.has(id)) && s.highlightedStops.length >= lineStopIds.size * 0.9
    check(`${path}: resalta sus paradas`, allLineStops, `${s.highlightedStops.length}/${lineStopIds.size}`)
    check(`${path}: resalta sus buses`, s.highlightedBuses.length > 0 && s.highlightedBuses.every(l => l === busyLine), s.highlightedBuses.join(','))
  }
}

// Back to a page already visited: client navigation back, re-framed fast, still the same map
const back = Date.now()
await page.goBack()
await settle()
const s = await state()
check('volver atrás reutiliza el mapa y encuadra rápido', s.tag === 'first-map', `${Date.now() - back} ms`)

await browser.close()
const failed = results.filter(r => !r.ok)
console.log(`\n${results.length - failed.length}/${results.length} OK`)
process.exit(failed.length ? 1 : 0)
