#!/usr/bin/env node
/**
 * Builds web/server/assets/places.json: the named streets, squares, neighbourhoods and a few
 * landmarks of Salamanca, from OpenStreetMap, so a search for a street with no bus stop of its own
 * ("calle Pico de Jálama") can answer with the stops nearest to it.
 *
 * Run by hand when the city changes (rarely): `node web/scripts/build-places.mjs`. The output is
 * committed; nothing calls Overpass at build or run time, so a search never depends on a third
 * party being up, and no address anyone searches for leaves the server.
 *
 * Data © OpenStreetMap contributors, ODbL 1.0.
 */
import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

/** The bus network's extent (stops span 40.935–40.984, −5.727–−5.632) plus about a kilometre. */
const BBOX = '40.925,-5.745,40.995,-5.615'

const ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
]

const QUERY = `[out:json][timeout:120];
(
  way["highway"]["name"]["highway"!~"^(motorway|motorway_link|trunk_link|proposed|construction|abandoned|platform|bus_stop|elevator|raceway|corridor)$"](${BBOX});
  way["place"="square"]["name"](${BBOX});
)->.ways;
.ways out tags geom;
(
  node["place"~"^(square|neighbourhood|suburb|quarter|locality|hamlet|village)$"]["name"](${BBOX});
  nwr["amenity"~"^(hospital|university|college|bus_station|townhall|marketplace)$"]["name"](${BBOX});
  nwr["railway"="station"]["name"](${BBOX});
  nwr["leisure"="stadium"]["name"](${BBOX});
  nwr["shop"="mall"]["name"](${BBOX});
);
out tags center;`

/** Points of one street further apart than this are two different streets with the same name. */
const SAME_STREET_METERS = 400
/** Simplification tolerance: a stop is "on" a street well within this. */
const SIMPLIFY_METERS = 8

async function overpass() {
  for (const url of ENDPOINTS) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const response = await fetch(url, {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'bus-salamanca-places/1.0' },
          body: new URLSearchParams({ data: QUERY }),
          signal: AbortSignal.timeout(180_000),
        })
        if (response.ok) return await response.json()
        console.warn(`${url} -> ${response.status}`)
      } catch (error) {
        console.warn(`${url} failed: ${error.message}`)
      }
      await new Promise(resolve => setTimeout(resolve, 5000))
    }
  }
  throw new Error('every Overpass endpoint failed')
}

const M_PER_DEG_LAT = 111_320
const M_PER_DEG_LNG = 111_320 * Math.cos(40.96 * Math.PI / 180)

function meters(a, b) {
  return Math.hypot((a[0] - b[0]) * M_PER_DEG_LAT, (a[1] - b[1]) * M_PER_DEG_LNG)
}

function segmentDistance(p, a, b) {
  const ax = a[1] * M_PER_DEG_LNG, ay = a[0] * M_PER_DEG_LAT
  const bx = b[1] * M_PER_DEG_LNG, by = b[0] * M_PER_DEG_LAT
  const px = p[1] * M_PER_DEG_LNG, py = p[0] * M_PER_DEG_LAT
  const dx = bx - ax, dy = by - ay
  const len = dx * dx + dy * dy
  const t = len ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len)) : 0
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy))
}

/** Douglas–Peucker. */
function simplify(points, tolerance) {
  if (points.length <= 2) return points
  let worst = 0, index = 0
  for (let i = 1; i < points.length - 1; i++) {
    const d = segmentDistance(points[i], points[0], points[points.length - 1])
    if (d > worst) { worst = d; index = i }
  }
  if (worst <= tolerance) return [points[0], points[points.length - 1]]
  return [...simplify(points.slice(0, index + 1), tolerance).slice(0, -1), ...simplify(points.slice(index), tolerance)]
}

function kindOf(tags) {
  if (tags.place === 'square') return 'square'
  if (tags.place) return 'area'
  if (tags.highway) return 'street'
  return 'landmark'
}

/** Integers at 1e-5° (about a metre): half the size of the JSON. */
const enc = ([lat, lng]) => [Math.round(lat * 1e5), Math.round(lng * 1e5)]

const data = await overpass()
const byName = new Map()
for (const element of data.elements) {
  const name = element.tags?.name?.trim()
  if (!name) continue
  let lines
  if (element.geometry) {
    lines = [simplify(element.geometry.map(g => [g.lat, g.lon]), SIMPLIFY_METERS)]
  } else if (element.center || element.lat !== undefined) {
    const c = element.center ?? { lat: element.lat, lon: element.lon }
    lines = [[[c.lat, c.lon]]]
  } else continue
  const kind = kindOf(element.tags)
  const key = `${kind}|${name}`
  if (!byName.has(key)) byName.set(key, { name, kind, lines: [] })
  byName.get(key).lines.push(...lines)
}

// Same name, far apart: "Calle Mayor" in Salamanca and in Santa Marta are two places.
const places = []
for (const { name, kind, lines } of byName.values()) {
  const clusters = []
  for (const line of lines) {
    const near = clusters.filter(c => c.some(other => other.some(p => line.some(q => meters(p, q) < SAME_STREET_METERS))))
    if (!near.length) { clusters.push([line]); continue }
    const merged = near.flat().concat([line])
    for (const c of near) clusters.splice(clusters.indexOf(c), 1)
    clusters.push(merged)
  }
  for (const cluster of clusters) places.push([name, kind, cluster.map(line => line.map(enc).flat())])
}
places.sort((a, b) => a[0].localeCompare(b[0], 'es'))

const out = fileURLToPath(new URL('../server/assets/places.json', import.meta.url))
writeFileSync(out, JSON.stringify({
  attribution: '© OpenStreetMap contributors (ODbL)',
  generated: new Date().toISOString().slice(0, 10),
  bbox: BBOX,
  /** [name, kind, lines]; each line is a flat list of lat·1e5, lng·1e5 pairs. */
  places,
}))
console.log(`${places.length} places -> ${out}`)
