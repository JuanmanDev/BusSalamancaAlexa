// Point 8 check: what search engines and shared links get. Plain HTTP plus one page in a browser.
import { chromium } from 'playwright-core'

const BASE = process.env.BASE || 'http://localhost:3000'
const results = []
const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`) }
const get = async (path) => {
  const r = await fetch(BASE + path, { headers: { accept: 'text/html', 'accept-language': 'es', 'accept-encoding': 'gzip, br' } })
  return { status: r.status, type: r.headers.get('content-type'), encoding: r.headers.get('content-encoding'), html: r.headers.get('content-type')?.startsWith('image/') ? '' : await r.text() }
}
const count = (html, re) => (html.match(re) ?? []).length
const og = html => /property="og:image" content="https?:\/\/[^/"]+([^"]+)"/.exec(html)?.[1]

const stops = await get('/stops')
check('la lista de paradas enlaza a sus páginas', count(stops.html, /href="\/stop\//g) > 100, `${count(stops.html, /href="\/stop\//g)} enlaces`)
check('las páginas van comprimidas', !!stops.encoding, stops.encoding)
check('la lista de líneas enlaza a sus páginas', count((await get('/lines')).html, /href="\/line\//g) > 10)
check('una línea enlaza a sus paradas', count((await get('/line/9')).html, /href="\/stop\//g) > 10)

const titles = new Set()
for (const path of ['/', '/stops', '/lines', '/map', '/route', '/help', '/estimates', '/mcp', '/stop/41', '/line/9', '/line/9/buses']) {
  const { html } = await get(path)
  titles.add(/<title>([^<]*)/.exec(html)?.[1])
  check(`${path}: un h1, canónica e imagen para compartir`, count(html, /<h1/g) === 1 && /rel="canonical"/.test(html) && !!og(html), og(html))
}
check('cada página tiene su propio título', titles.size === 11, `${titles.size}`)
for (const path of ['/og/home.jpg', '/og/mcp.jpg', og((await get('/stop/41')).html), og((await get('/line/9')).html)]) {
  const r = await get(path)
  check(`imagen ${path}`, r.status === 200 && r.type === 'image/jpeg')
}
for (const path of ['/stop/99999', '/line/zz', '/line/zz/buses', '/og/stop/99999.jpg']) check(`${path} responde 404`, (await get(path)).status === 404)
for (const path of ['/settings', '/notifications', '/route/results']) check(`${path} no se indexa`, /name="robots" content="noindex/.test((await get(path)).html))

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined })
const page = await (await browser.newContext({ locale: 'es-ES', viewport: { width: 390, height: 844 }, serviceWorkers: 'block' })).newPage()
await page.goto(`${BASE}/stop/99999`, { waitUntil: 'load', timeout: 15000 }).catch(() => {})
check('la página 404 se ve en el navegador', await page.locator('h1').innerText({ timeout: 3000 }).catch(() => '') === 'No encontramos esta página')
await page.locator('a[href="/lines"]').click({ timeout: 5000 }).catch(() => {})
check('y lleva a las líneas', await page.waitForURL('**/lines', { timeout: 8000 }).then(() => true, () => false))
await browser.close()

const failed = results.filter(ok => !ok).length
console.log(`\n${results.length - failed}/${results.length} OK`)
process.exit(failed ? 1 : 0)
