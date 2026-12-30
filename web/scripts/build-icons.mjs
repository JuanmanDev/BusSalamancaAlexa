/** Writes the PNG icons of the site from public/favicon.svg: `node scripts/build-icons.mjs`. */
import { readFileSync } from 'node:fs'
import sharp from 'sharp'

const svg = readFileSync('public/favicon.svg', 'utf8')
// Phones cut these two to their own shape: no rounded corners, and the bus away from the edges.
const square = svg.replace(' rx="11"', '')
const maskable = square.replace('translate(7.2 6.4) scale(1.4)', 'translate(11.4 10.8) scale(1.05)')
// Alexa cuts its icons to a circle and asks for free space around the drawing (75 of 512 px).
// The "-2" matters: published skill versions keep pointing at the files without it.
const alexa = square.replace('translate(7.2 6.4) scale(1.4)', 'translate(5.4 5.4) scale(1.55)')

for (const [file, source, size] of [
    ['icon-192', svg, 192], ['icon-512', svg, 512], ['icon-maskable-512', maskable, 512], ['apple-touch-icon', square, 180],
    ['alexa-icon-108-2', alexa, 108], ['alexa-icon-512-2', alexa, 512], ['widget-icon-450-2', alexa, 450],
]) await sharp(Buffer.from(source), { density: 72 * size / 48 }).resize(size, size).png({ palette: true }).toFile(`public/${file}.png`)
