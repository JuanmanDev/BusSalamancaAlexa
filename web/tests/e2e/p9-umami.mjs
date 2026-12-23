// Point 9 check: events really leave the browser for Umami. The module ignores localhost, so the
// site is opened under another name that points here; nothing reaches the real Umami server.
import { chromium } from 'playwright-core'

const { port } = new URL(process.env.BASE || 'http://localhost:3000')
const SITE = `http://umami-check.test:${port}`
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, args: ['--host-resolver-rules=MAP umami-check.test 127.0.0.1'] })
const page = await (await browser.newContext({ locale: 'es-ES', viewport: { width: 390, height: 844 }, serviceWorkers: 'block' })).newPage()
const sent = []
await page.route(/umami\.juanman\.tech/, (route) => {
  const body = route.request().postDataJSON()
  if (body?.payload) sent.push(body.payload)
  return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }, body: '{}' })
})
const results = []
const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`) }
const event = (name, element) => sent.find(p => p.name === name && (!element || p.data?.element === element))

await page.goto(`${SITE}/lines`, { waitUntil: 'load' })
await page.waitForTimeout(2500)
check('página vista', sent.some(p => !p.name && p.url.endsWith('/lines')), sent.filter(p => !p.name).map(p => p.url).join(' '))
check('elemento visto', !!event('view'), event('view')?.data?.element)
const star = page.locator('button[aria-pressed]').first()
await star.click()
await star.click()
await page.waitForTimeout(500)
const stars = sent.filter(p => p.data?.element === 'toggle_favorite_line').map(p => p.data.isFavorite)
check('clic en favorito, con su valor al día', stars.length === 2 && stars[0] !== stars[1], stars.join(' → '))
await page.locator('a[href="/line/9"]').click()
await page.waitForURL('**/line/9')
await page.waitForTimeout(2500)
check('clic en una línea', !!event('click', 'select_line'))
check('página vista al navegar', sent.some(p => !p.name && p.url.endsWith('/line/9')))
check('tiempo en la página anterior', !!event('time_spent'), JSON.stringify(event('time_spent')?.data))
await browser.close()

const failed = results.filter(ok => !ok).length
console.log(`\n${results.length - failed}/${results.length} OK`)
process.exit(failed ? 1 : 0)
