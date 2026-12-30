/**
 * The picture shown when a page is shared (Open Graph): the map of that stop or line with its name
 * and lines on a card. 1200×630, one for every language: names are the same in all of them.
 *
 * Text is drawn as outlines from the fonts in server/assets/fonts: the production image (Alpine)
 * has no fonts installed, so SVG text would come out empty there.
 *
 * Only stops and lines of the catalogue get a picture, never free coordinates: see `pictureUrl` in
 * alexaMap.ts for why the map renderer is not open to everyone.
 */
import opentype, { type Font } from 'opentype.js'
import { useStorage } from 'nitropack/runtime'
import sharp from 'sharp'
import { getLineColorHex } from '../../app/utils/bus'
import { buildScene, mapRoutes, mapStops } from './alexaMap'
import { loadLines } from './catalogues'
import { fitText } from './fitText'
import { fitFrame, growDown } from './mapFrame'
import { PICTURE_SCALE, renderPicture } from './mapRender'

const WIDTH = 1200
const HEIGHT = 630
/** The card covers the bottom of the map: what matters is framed above it. */
const CARD = 214
const GREEN = '#4ade80'
/** Dark: it stands out in a chat, light or dark, and a picture cannot adapt to who sees it. */
const PAPER = '#0f172a'
const INK = '#f8fafc'
const SOFT_INK = '#cbd5e1'

export interface SharePicture {
    jpeg: Buffer
    /** false: drawn without the routes, which were not ready. Not to be kept by anyone. */
    complete: boolean
}

const DAY_MS = 24 * 60 * 60 * 1000
const MAX_KEPT = 100
const kept = new Map<string, { at: number, picture: Promise<SharePicture> }>()

let fonts: Promise<{ bold: Font, medium: Font }> | undefined
function loadFonts() {
    return fonts ??= (async () => {
        const read = async (weight: number) => {
            const raw = await useStorage('assets:server').getItemRaw(`fonts/inter-latin-${weight}-normal.woff`)
            const bytes = new Uint8Array(raw as Uint8Array)
            return opentype.parse(bytes.buffer)
        }
        return { bold: await read(700), medium: await read(500) }
    })().catch((error) => { fonts = undefined; throw error })
}

function text(font: Font, value: string, x: number, y: number, size: number, fill: string): string {
    return `<path d="${font.getPath(value, x, y, size).toPathData(1)}" fill="${fill}"/>`
}

interface Card { title: string, subtitle: string, lines: string[] }

async function cardSvg({ title, subtitle, lines }: Card): Promise<Buffer> {
    const { bold, medium } = await loadFonts()
    const top = HEIGHT - CARD
    const parts = [`<rect x="0" y="${top}" width="${WIDTH}" height="${CARD}" fill="${PAPER}"/>`, `<rect x="0" y="${top}" width="${WIDTH}" height="8" fill="${GREEN}"/>`]

    const name = fitText((v, s) => bold.getAdvanceWidth(v, s), title, WIDTH - 96, 64, 38)
    parts.push(text(bold, name.value, 48, top + 88, name.size, INK))

    // Line badges, as many as fit beside the site's name.
    let x = 48
    const y = top + 122
    const brand = 'bussalamanca.juanman.tech'
    const limit = WIDTH - 48 - medium.getAdvanceWidth(brand, 28) - 40
    if (subtitle) {
        const sub = fitText((v, s) => medium.getAdvanceWidth(v, s), subtitle, limit - x - (lines.length ? 120 : 0), 32, 24)
        parts.push(text(medium, sub.value, x, y + 40, sub.size, SOFT_INK))
        x += medium.getAdvanceWidth(sub.value, sub.size) + 20
    }
    for (const line of lines) {
        const w = Math.max(58, bold.getAdvanceWidth(line, 32) + 28)
        if (x + w > limit) break
        parts.push(`<rect x="${x}" y="${y}" width="${w}" height="56" rx="12" fill="${getLineColorHex(line)}"/>`)
        parts.push(text(bold, line, x + (w - bold.getAdvanceWidth(line, 32)) / 2, y + 40, 32, '#ffffff'))
        x += w + 12
    }
    parts.push(text(medium, brand, WIDTH - 48 - medium.getAdvanceWidth(brand, 28), y + 40, 28, GREEN))

    const credit = '© OpenStreetMap contributors'
    const creditWidth = medium.getAdvanceWidth(credit, 16)
    parts.push(`<rect x="${WIDTH - creditWidth - 20}" y="${top - 28}" width="${creditWidth + 20}" height="28" fill="${PAPER}" fill-opacity="0.8"/>`)
    parts.push(text(medium, credit, WIDTH - creditWidth - 10, top - 9, 16, SOFT_INK))

    return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}">${parts.join('')}</svg>`)
}

interface Target { stop?: string, line?: string, page?: 'mcp' }

async function draw({ page, ...target }: Target): Promise<SharePicture> {
    const width = WIDTH / PICTURE_SCALE, height = HEIGHT / PICTURE_SCALE
    const scene = await buildScene({ ...target, width, height: Math.round((HEIGHT - CARD) / PICTURE_SCALE) })
    const mapHeight = scene.frame.height
    const [stops, ready, lines] = await Promise.all([mapStops(), mapRoutes().catch(() => null), loadLines()])
    const routes = ready ?? []

    const card: Card = scene.stop
        ? { title: scene.stop.name || `Parada ${scene.stop.id}`, subtitle: `Parada ${scene.stop.id}`, lines: scene.stop.lines }
        : target.line
            ? { title: String((lines as any[]).find(l => String(l.id) === target.line)?.name ?? `Línea ${target.line}`), subtitle: 'Línea', lines: [target.line] }
            : page === 'mcp'
                ? { title: 'MCP · WebMCP', subtitle: 'Bus Salamanca + IA', lines: [] }
                : { title: 'Bus Salamanca', subtitle: 'Autobuses urbanos en tiempo real', lines: [] }

    // A line closer up than on the Echo Show, which needs room for its own texts around it.
    const line = routes.find(r => r.lineId === target.line)
    const frame = line ? fitFrame(line.paths.flat(), width, mapHeight, 10) : scene.frame

    const map = await renderPicture({
        frame: growDown(frame, height),
        theme: 'dark',
        routes: scene.lines.length ? routes.filter(r => scene.lines.includes(r.lineId)) : routes,
        stops,
        highlightStop: scene.stop?.id,
        focusLines: scene.lines,
        // Kept in memory here; hundreds of them would fill the disk cache of the Echo Show maps.
        cacheable: false,
    })
    const jpeg = await sharp(map).composite([{ input: await cardSvg(card), left: 0, top: 0 }]).jpeg({ quality: 82, mozjpeg: true }).toBuffer()
    return { jpeg, complete: ready !== null }
}

/** The share picture of a stop, a line, or (neither) the whole network, for the site or one of its pages. Throws `UnknownTarget`. */
export function shareImage(target: Target): Promise<SharePicture> {
    const key = `${target.stop ?? ''}/${target.line ?? ''}/${target.page ?? ''}`
    const hit = kept.get(key)
    if (hit && Date.now() - hit.at < DAY_MS) return hit.picture
    kept.delete(key)
    const picture = draw(target)
    kept.set(key, { at: Date.now(), picture })
    picture.then(({ complete }) => { if (!complete) kept.delete(key) }, () => kept.delete(key))
    if (kept.size > MAX_KEPT) kept.delete(kept.keys().next().value!)
    return picture
}
