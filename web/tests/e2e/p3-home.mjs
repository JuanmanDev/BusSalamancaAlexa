// Point 3 check: on a phone, the map is at the top, low enough for the closest stops to show under
// it with their arrivals (no tap), then the other favourites, search and the rest.
import { chromium } from 'playwright-core'
import { mkdirSync } from 'node:fs'

// Any Chromium: CHROMIUM_PATH, or the one `npx playwright install chromium` downloads.
const exe = process.env.CHROMIUM_PATH || undefined
const BASE = process.env.BASE || 'http://localhost:3000'
const OUT = process.env.OUT || 'e2e-shots'
mkdirSync(OUT, { recursive: true })
const results = []
const check = (name, ok, detail = '') => { results.push({ name, ok }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`) }

const stops = await (await fetch(`${BASE}/api/bus/stops`)).json()
const S41 = stops.find(s => s.id === '41')
const browser = await chromium.launch({ executablePath: exe, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] })

async function run({ favourites, geolocation, label, dark = false }) {
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2,
    locale: 'es-ES', timezoneId: 'Europe/Madrid', colorScheme: dark ? 'dark' : 'light',
    ...(geolocation ? { geolocation, permissions: ['geolocation'] } : {}),
  })
  await ctx.addInitScript((favs) => {
    localStorage.setItem('bus-salamanca-favorites', JSON.stringify(favs))
  }, favourites)
  const page = await ctx.newPage()
  const arrivalsRequests = []
  page.on('request', r => { if (r.url().includes('/api/bus/arrivals') || /\/stop\/\d+\/arrivals/.test(r.url())) arrivalsRequests.push(r.url().replace(BASE, '')) })
  page.on('pageerror', e => console.log('  pageerror:', e.message))
  const t0 = Date.now()
  await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' })
  return { ctx, page, arrivalsRequests, t0 }
}

// The storage key the app uses
const keySrc = await (await fetch(`${BASE}/`)).text()

// ---- Returning user: two favourite stops, a favourite line, location granted next to stop 41
{
  const favs = [
    { type: 'stop', id: '41', name: 'Fav 41', addedAt: Date.now() },
    { type: 'stop', id: '103', name: 'Fav 103', addedAt: Date.now() },
    { type: 'line', id: '4', name: 'Línea 4', addedAt: Date.now() },
  ]
  const { ctx, page, arrivalsRequests, t0 } = await run({
    label: 'returning', favourites: favs,
    geolocation: { latitude: S41.latitude + 0.0015, longitude: S41.longitude + 0.001, accuracy: 15 },
  })
  // Arrivals visible in the first favourite card without any tap
  await page.waitForFunction(() => {
    const card = document.querySelector('[aria-labelledby="home-nearby"] article')
    return card && (card.querySelector('ul li') || /No hay|no_arrivals|Sin llegadas|No se/.test(card.textContent))
  }, null, { timeout: 15000 })
  const tFirst = Date.now() - t0
  check('cercanas: llegadas visibles sin tocar nada', true, `${tFirst} ms desde la navegación`)

  await page.waitForFunction(() => document.querySelectorAll('[aria-labelledby="home-nearby"] article').length > 0 || document.getElementById('home-nearby'), null, { timeout: 15000 })
  await page.waitForTimeout(2500)
  const layout = await page.evaluate(() => {
    const top = (sel) => { const el = document.querySelector(sel); return el ? Math.round(el.getBoundingClientRect().top + scrollY) : null }
    return {
      favorites: top('[aria-labelledby="home-favorites"]'),
      nearby: top('[aria-labelledby="home-nearby"]'),
      search: top('button[data-track-click], button:has(.i-lucide-search)') ,
      map: top('#mapPreviewContainer'),
      quick: top('a.bg-gradient-to-br[href$="/lines"]'),
      nearbyIds: [...document.querySelectorAll('[aria-labelledby="home-nearby"] article a')].map(a => a.getAttribute('href').match(/stop\/(\d+)/)?.[1]).filter(Boolean),
      favIds: [...document.querySelectorAll('[aria-labelledby="home-favorites"] article a')].map(a => a.getAttribute('href').match(/stop\/(\d+)/)?.[1]).filter(Boolean),
      clocks: [...document.querySelectorAll('[aria-labelledby="home-nearby"] article ul li time')].map(t => t.textContent.trim()),
      favCards: document.querySelectorAll('[aria-labelledby="home-favorites"] article').length,
      favRows: [...document.querySelectorAll('[aria-labelledby="home-favorites"] article')].map(a => a.querySelectorAll('ul li').length),
      nearbyCards: [...document.querySelectorAll('[aria-labelledby="home-nearby"] article h3')].map(h => h.textContent.trim()),
      lineChips: document.querySelectorAll('[aria-labelledby="home-favorites"] a[href*="/line/"]').length,
      hint: !!document.querySelector('[aria-labelledby="home-nearby"] .i-lucide-star'),
      firstScreen: innerHeight,
    }
  })
  console.log('  ', JSON.stringify(layout))
  check('el mapa arriba del todo', layout.map < 70, `y=${layout.map}`)
  check('cercanas bajo el mapa, a media pantalla', layout.nearby > layout.map && layout.nearby < layout.firstScreen * 0.5, `y=${layout.nearby}`)
  check('favoritas y accesos después', layout.favorites > layout.nearby && layout.quick > layout.favorites, `favoritas y=${layout.favorites}, accesos y=${layout.quick}`)
  check('cada parada favorita sale una sola vez + chip de línea favorita', layout.lineChips >= 1 && ['41', '103'].every(id => [...new Set(layout.nearbyIds), ...new Set(layout.favIds)].filter(x => x === id).length === 1))
  check('cercanas con la hora de llegada', layout.clocks.length > 0 && layout.clocks.every(c => /^≈?\d{1,2}:\d{2}$/.test(c)), layout.clocks.join(' '))
  const single = arrivalsRequests.filter(u => !u.startsWith('/api/bus/arrivals'))
  check('llegadas de la home por lotes (sin una petición por parada)', single.length === 0 && arrivalsRequests.length <= 3, arrivalsRequests.join('  '))
  await page.screenshot({ path: `${OUT}/home-returning.png` })

  // Search still there
  await page.locator('button', { hasText: 'Parada, línea, calle, página' }).click()
  await page.waitForTimeout(400)
  const searchOpen = await page.evaluate(() => document.activeElement?.tagName === 'INPUT')
  check('la búsqueda se abre desde la home con el cursor puesto', searchOpen)
  await page.keyboard.press('Escape')

  // One tap on a card opens the stop
  await page.locator('[aria-labelledby="home-nearby"] article').first().click({ position: { x: 200, y: 75 } })
  await page.waitForURL(/\/stop\/\d+/, { timeout: 5000 }).then(() => check('un toque en la tarjeta abre la parada', true)).catch(() => check('un toque en la tarjeta abre la parada', false, page.url()))
  await ctx.close()
}

// ---- First visit: no favourites, no location yet
{
  const { ctx, page } = await run({ label: 'first', favourites: [] })
  await page.waitForTimeout(2500)
  const layout = await page.evaluate(() => ({
    favorites: !!document.querySelector('[aria-labelledby="home-favorites"]'),
    nearbyTop: Math.round(document.querySelector('[aria-labelledby="home-nearby"]')?.getBoundingClientRect().top ?? -1),
    h1: document.querySelector('h1')?.textContent,
  }))
  check('primera visita: arriba, ubicación/cercanas', !layout.favorites && layout.nearbyTop >= 0 && layout.nearbyTop < 422, JSON.stringify(layout))
  await page.screenshot({ path: `${OUT}/home-first.png` })
  await ctx.close()
}

// ---- Dark mode, returning user (identity check by eye)
{
  const { ctx, page } = await run({ label: 'dark', dark: true, favourites: [{ type: 'stop', id: '41', name: 'Fav 41', addedAt: Date.now() }], geolocation: { latitude: S41.latitude + 0.0015, longitude: S41.longitude + 0.001, accuracy: 15 } })
  await page.waitForTimeout(5000)
  await page.screenshot({ path: `${OUT}/home-dark.png` })
  await ctx.close()
}

await browser.close()
const failed = results.filter(r => !r.ok)
console.log(`\n${results.length - failed.length}/${results.length} OK`)
process.exit(failed.length ? 1 : 0)
