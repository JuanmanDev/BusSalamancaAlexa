/**
 * The times between stops the app comes with, and how well they place the buses.
 *
 *   node scripts/segment-times.mjs <data dir>            measure: learns from the first half of the
 *                                                        history, then replays the second half
 *   node scripts/segment-times.mjs <data dir> --write    learn from all of it and write
 *                                                        server/assets/segment-times.json
 *
 * <data dir> is a copy of the server's NUXT_DATA_DIR: bus-lines.json, bus-stops.json and history/.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync, zstdDecompressSync } from 'node:zlib'
import { SegmentTimes } from '../server/utils/segmentTimes.ts'
import { createStreetRouter } from '../server/utils/streetRouter.ts'
import { metresBetween, neverBack, noteMissing, placeBus, placeSeen, tellsMissing, updateTrack } from '../server/utils/vehicleEstimate.ts'

const dir = process.argv[2]
if (!dir || !existsSync(join(dir, 'bus-lines.json'))) throw new Error('Say where the copy of the data directory is')
const asset = name => new URL(`../server/assets/${name}`, import.meta.url)
const json = path => JSON.parse(readFileSync(path, 'utf8'))

const stops = new Map(json(join(dir, 'bus-stops.json')).filter(s => s.latitude && s.longitude).map(s => [String(s.id), { lat: s.latitude, lng: s.longitude }]))
const route = createStreetRouter(json(asset('streets.json')))
const shapes = {}
for (const line of json(join(dir, 'bus-lines.json'))) {
  for (const [i, direction] of (line.directions ?? []).entries()) {
    const ids = direction.stops.map(s => String(s.id)).filter(id => stops.has(id))
    if (ids.length < 2) continue
    const { points, at } = route(ids.map(id => stops.get(id)))
    ;(shapes[line.id] ??= []).push({ id: String(direction.id || i), points, stops: ids, at })
  }
}

const reads = readdirSync(join(dir, 'history'), { recursive: true }).map(String).sort().flatMap((name) => {
  const unpack = name.endsWith('.ndjson.zst') ? zstdDecompressSync : name.endsWith('.part.gz') ? gunzipSync : null
  if (!unpack) return []
  return unpack(readFileSync(join(dir, 'history', name))).toString().split('\n').filter(line => line.startsWith('{"k":"read"')).map(line => JSON.parse(line))
}).sort((a, b) => a.t - b.t)

const tracks = new Map()
/** As vehicle_aggregator.ts does with each reading. */
function take(read, times) {
  const seen = new Set()
  for (const [line, id, expected, aimed, distance, latitude, longitude, bearing, directionId, destination, fix, speed] of read.a) {
    if (!id || !line) continue
    tracks.set(id, updateTrack(tracks.get(id), {
      id, lineId: line, lineName: line, destination, latitude: latitude ?? NaN, longitude: longitude ?? NaN,
      bearing: bearing || 0, seenAt: read.t, fixAt: fix ? fix * 1000 : null, speed,
    }, {
      stopId: read.s, directionId: directionId || null, distance: distance !== null && Math.abs(distance) <= 20_000 ? distance : null,
      expectedMs: expected * 1000, aimedMs: aimed ? aimed * 1000 : null, readAt: read.t,
    }))
    seen.add(id)
  }
  if (tellsMissing(read.a.map(a => a[4]))) {
    for (const [id, track] of tracks) if (!seen.has(id)) tracks.set(id, noteMissing(track, read.s, read.t))
  }
  for (const id of seen) {
    const track = tracks.get(id)
    const place = placeSeen(track, shapes[track.lineId] ?? [], stops)
    if (place) times.observe(track.lineId, id, place.shape, place.at, place.metres)
  }
  return seen
}

const times = new SegmentTimes()
if (process.argv[3] === '--write') {
  for (const read of reads) take(read, times)
  writeFileSync(asset('segment-times.json'), JSON.stringify(times))
  console.log(`${reads.length} readings`, times.stats())
  process.exit()
}

const half = reads[0].t + (reads.at(-1).t - reads[0].t) / 2
const test = reads.filter(read => read.t >= half)
for (const read of reads) if (read.t < half) take(read, times)
console.log('learned', times.stats(), 'until', new Date(half).toISOString())

/** Every position each bus gave, once: the truth to compare with. */
const fixes = new Map()
for (const read of test) {
  for (const [line, id, , , , lat, lng, , , , fix] of read.a) {
    if (!id || !fix || !lat) continue
    const list = fixes.get(id) ?? fixes.set(id, []).get(id)
    if (!(list.at(-1)?.at >= fix * 1000)) list.push({ at: fix * 1000, line, lat, lng })
  }
}

const AFTER = [10, 20, 30, 45, 60, 120, 180, 300]
const off = {}
const note = (what, after, metres) => ((off[what] ??= {})[after] ??= []).push(metres)
const evaluated = new Map()
// What people see: asked every 3 s, with the readings as they came.
const shown = new Map()
let clock = half, back = 0, steps = 0
const cursor = new Map()
function show(until) {
  for (; clock < until; clock += 3000) {
    for (const [id, track] of tracks) {
      const raw = placeBus(track, shapes[track.lineId], stops, clock, times)
      if (!raw) { shown.delete(id); continue }
      const before = shown.get(id)
      const placed = neverBack(raw, before)
      shown.set(id, placed)
      if (before?.trip && before.trip.direction === placed.trip?.direction) { steps++; if (before.metres - placed.metres > 10) back++ }
      const list = fixes.get(id) ?? []
      let i = cursor.get(id) ?? 0
      for (; i < list.length && list[i].at <= clock; i++) {
        if (clock - list[i].at >= 3000 || list[i].line !== track.lineId) continue
        const truth = list[i]
        note('on screen', 'any', metresBetween({ lat: placed.latitude, lng: placed.longitude }, truth))
        note('on screen, free to go back', 'any', metresBetween({ lat: raw.latitude, lng: raw.longitude }, truth))
        note('on screen, as read', 'any', metresBetween({ lat: track.latitude, lng: track.longitude }, truth))
      }
      cursor.set(id, i)
    }
  }
}
for (const read of test) {
  show(read.t)
  for (const id of take(read, times)) {
    const track = tracks.get(id)
    if (read.t - (evaluated.get(id) ?? 0) < 60_000 || !track.fixAt || read.t - track.fixAt > 90_000) continue
    evaluated.set(id, read.t)
    for (const after of AFTER) {
      const due = read.t + after * 1000
      const truth = fixes.get(id).filter(f => f.at > track.fixAt && Math.abs(f.at - due) <= Math.min(12_000, after * 500))
        .sort((a, b) => Math.abs(a.at - due) - Math.abs(b.at - due))[0]
      if (truth?.line !== track.lineId) continue
      const placed = placeBus(track, shapes[track.lineId], stops, truth.at, times)
      note('left as read', after, metresBetween({ lat: track.latitude, lng: track.longitude }, truth))
      if (placed) note('placed', after, metresBetween({ lat: placed.latitude, lng: placed.longitude }, truth))
      else note('not drawn', after, 0)
    }
  }
}
const quantile = (list, q) => Math.round([...list].sort((a, b) => a - b)[Math.floor((list.length - 1) * q)])
for (const [what, by] of Object.entries(off)) {
  console.log(what.padEnd(28), Object.entries(by).map(([after, list]) => what === 'not drawn' ? `${after}: ${list.length}` : `${after}: ${quantile(list, 0.5)}/${quantile(list, 0.9)} (${list.length})`).join('  '))
}
console.log(`moved back ${back} times of ${steps}`)
