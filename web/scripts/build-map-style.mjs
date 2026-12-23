// The site's own light map: OpenFreeMap's Positron, whiter, with soft water and parks, so that the
// colours of the lines are what stands out. Run it again if OpenFreeMap changes its style:
//   node scripts/build-map-style.mjs
import { writeFile } from 'node:fs/promises'

const style = await (await fetch('https://tiles.openfreemap.org/styles/positron')).json()

const COLOURS = {
  background: { 'background-color': '#ffffff' },
  park: { 'fill-color': '#d9f0da' },
  landcover_wood: { 'fill-color': '#e2f3e2' },
  landuse_residential: { 'fill-color': '#fcfcfd' },
  water: { 'fill-color': '#b9dcf5' },
  waterway: { 'line-color': '#b9dcf5' },
  building: { 'fill-color': '#f5f6f8', 'fill-outline-color': '#e8eaee' },
  road_area_pier: { 'fill-color': '#ffffff' },
  road_pier: { 'line-color': '#ffffff' },
  highway_path: { 'line-color': '#e4e8ee' },
  highway_minor: { 'line-color': '#d6dce5' },
  highway_major_casing: { 'line-color': '#b7c0cd' },
  highway_major_inner: { 'line-color': '#eceff4' },
  highway_motorway_casing: { 'line-color': '#c5ccd6' },
  highway_motorway_bridge_casing: { 'line-color': '#c5ccd6' },
}
// Roads without a number have no `ref_length`, and MapLibre warns in the console for each comparison.
const orNumber = e => !Array.isArray(e) ? e
  : e[0] === 'get' && ['ref_length', 'rank'].includes(e[1]) ? ['coalesce', e, e[1] === 'rank' ? 0 : 99]
  : e.map(orNumber)
for (const layer of style.layers) {
  if (layer.filter) layer.filter = orNumber(layer.filter)
  if (COLOURS[layer.id]) layer.paint = { ...layer.paint, ...COLOURS[layer.id] }
  if (/^highway-name-(minor|major)$/.test(layer.id)) {
    layer.paint = { ...layer.paint, 'text-color': '#5b6472', 'text-halo-color': '#ffffff', 'text-halo-width': 1.5 }
  }
}
style.name = 'Bus Salamanca white'
// Shaded relief for zooms this map never shows.
delete style.sources.ne2_shaded

const file = new URL('../public/map-styles/white.json', import.meta.url)
await writeFile(file, JSON.stringify(style))
console.log('white.json', style.layers.length, 'layers')
