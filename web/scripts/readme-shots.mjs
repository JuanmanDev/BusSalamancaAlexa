/**
 * The web pictures of the root README, taken from a running server with live data, so they can be
 * renewed after a redesign (in service hours, or there are no buses to show):
 *
 *   PORT=3100 node .output/server/index.mjs
 *   npm i --no-save playwright-core
 *   BASE=http://localhost:3100 node scripts/readme-shots.mjs [name…]
 *
 * The position is a made-up one in the centre, and nothing is sent to Umami.
 */
import { mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import sharp from 'sharp'

const BASE = process.env.BASE || 'http://localhost:3000'
const OUT = fileURLToPath(new URL('../../docs/screenshots/', import.meta.url))
const STOP = '28'
/** Far enough to go by bus. */
const TRIP = `/route/results?${new URLSearchParams({ origin: "loc:40.9650,-5.6641", originName: "Plaza Mayor", destination: "loc:40.9495,-5.6847", destinationName: "Vistahermosa" })}`
const only = process.argv.slice(2)
mkdirSync(OUT, { recursive: true })

const phone = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }
const desktop = { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 }

/** Follow the bus nearest to the centre, as a click on it does. */
const followOne = page => page.evaluate(() => {
  const map = document.querySelector('#__nuxt').__vue_app__.config.globalProperties.$pinia._s.get('map')
  const far = v => Math.hypot(v.latitude - 40.965, v.longitude + 5.664)
  // One whose destination is known, so that the picture shows it.
  map.vehicleClick([...map.vehicles].filter(v => v.lineId === '9').sort((a, b) => far(a) - far(b))[0])
})

const SHOTS = [
  { name: 'mobile-home', device: phone, path: '/' },
  { name: 'mobile-stop', device: phone, path: `/stop/${STOP}` },
  { name: 'mobile-line', device: phone, path: '/line/9' },
  { name: 'mobile-bus', device: phone, path: '/map', then: followOne },
  { name: 'mobile-route', device: phone, path: TRIP, then: page => page.locator('h1, h2').first().waitFor() },
  { name: 'mobile-stop-dark', device: phone, path: `/stop/${STOP}`, dark: true },
  { name: 'desktop-home', device: desktop, path: '/' },
  { name: 'desktop-stop', device: desktop, path: `/stop/${STOP}` },
  { name: 'desktop-line-dark', device: desktop, path: '/line/9', dark: true },
  { name: 'desktop-map', device: desktop, path: '/map', then: followOne },
].filter(s => !only.length || only.includes(s.name))

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || undefined,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
})

async function shoot({ name, device, path, dark, then }) {
  const ctx = await browser.newContext({
    ...device, locale: 'es-ES', timezoneId: 'Europe/Madrid', serviceWorkers: 'block', colorScheme: dark ? 'dark' : 'light',
    permissions: ['geolocation'], geolocation: { latitude: 40.9651, longitude: -5.6640 },
  })
  await ctx.route(/umami/, route => route.abort())
  if (dark) await ctx.addInitScript(() => localStorage.setItem('nuxt-color-mode', 'dark'))
  const page = await ctx.newPage()
  await page.goto(BASE + path, { waitUntil: 'load' })
  await page.waitForFunction(() => window.__busMap?.getLayer('bus-vehicles'), null, { timeout: 25000, polling: 200 })
  await page.waitForTimeout(3000)
  if (then) {
    await then(page)
    if (then === followOne) await page.getByText(/Hacia /).filter({ visible: true }).first().waitFor({ timeout: 8000 }).catch(() => console.warn(`${name}: destination not known, take it again`))
  }
  await page.waitForTimeout(1500)
  await page.waitForFunction(() => window.__busMap.areTilesLoaded(), null, { timeout: 15000, polling: 200 }).catch(() => console.warn(`${name}: map tiles still loading`))
  await page.waitForTimeout(500)
  await sharp(await page.screenshot()).webp({ quality: 82 }).toFile(`${OUT}${name}.webp`)
  await ctx.close()
  console.log(name)
}

// Three at a time: the maps are drawn by the processor here.
const queue = [...SHOTS]
let failed = 0
await Promise.all([1, 2, 3].map(async () => {
  for (let s; (s = queue.shift());) await shoot(s).catch((e) => { failed++; console.error(s.name, e.message) })
}))
await browser.close()
process.exit(failed ? 1 : 0)
