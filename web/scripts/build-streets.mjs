/**
 * Writes server/assets/streets.json: the streets of Salamanca a bus can use, from OpenStreetMap,
 * for the router that draws the lines (server/utils/streetRouter.ts). Run it when the street
 * network changes:
 *
 *     node scripts/build-streets.mjs
 *
 * Data © OpenStreetMap contributors, ODbL.
 */
import { writeFileSync } from 'node:fs'

const BBOX = '40.92,-5.74,41.00,-5.59'
const query = `[out:json][timeout:180];
way["highway"~"^(motorway|trunk|primary|secondary|tertiary|motorway_link|trunk_link|primary_link|secondary_link|tertiary_link|unclassified|residential|living_street|service|busway|pedestrian|road)$"](${BBOX});
out body geom;
relation["type"="restriction"](${BBOX}); out body;
relation["route"="bus"]["operator"~"Salamanca de transportes",i](${BBOX}); out body;`

const response = await fetch(process.env.OVERPASS_URL ?? 'https://overpass-api.de/api/interpreter', {
    method: 'POST',
    headers: { 'user-agent': 'street-data-script/1.0', 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ data: query }),
})
if (!response.ok) throw new Error(`Overpass answered ${response.status}`)
const { elements } = await response.json()

/** Metres of cost per metre of street: buses keep to the main ones. */
const CLASS_COST = {
    busway: 0.9, motorway: 1.1, trunk: 1, primary: 1, secondary: 1, tertiary: 1.05,
    unclassified: 1.15, road: 1.3, residential: 1.3, living_street: 1.7, pedestrian: 1.6, service: 2,
}
/** A street the operator's routes in OpenStreetMap use. Some of those routes are out of date, so it is only a hint. */
const BUS_ROUTE_DISCOUNT = 0.7

const busWays = new Set()
const relations = elements.filter(e => e.type === 'relation')
for (const r of relations) if (r.tags.route === 'bus') for (const m of r.members) if (m.type === 'way') busWays.add(m.ref)

/** [forward, backward]: may a bus drive the way in each direction? */
function directions(t, onRoute) {
    const bus = t['bus'] ?? t['psv']
    const allowed = v => v === 'yes' || v === 'designated' || v === 'official' || v === 'permissive'
    const access = bus ?? t.motor_vehicle ?? t.vehicle ?? t.access
    if (access && ['no', 'private', 'agricultural', 'forestry', 'delivery', 'customers'].includes(access) && !onRoute) return [false, false]
    if (t.highway === 'pedestrian' && !allowed(bus) && !onRoute) return [false, false]
    if (t.highway === 'service' && !allowed(bus) && !onRoute && t.service) return [false, false] // car parks, driveways
    const oneway = t['oneway:bus'] ?? t['oneway:psv'] ?? t.oneway ?? (t.junction === 'roundabout' || t.highway === 'motorway' ? 'yes' : 'no')
    if (oneway === '-1' || oneway === 'reverse') return [false, true]
    if (oneway !== 'yes' && oneway !== 'true' && oneway !== '1') return [true, true]
    const contraflow = ['busway', 'busway:left', 'busway:right', 'busway:both'].some(k => t[k]?.startsWith('opposite'))
        || t['busway:left:oneway'] === '-1' || Object.keys(t).some(k => /^(bus|psv):lanes:backward$|^lanes:(bus|psv):backward$/.test(k))
    return [true, contraflow]
}

const nodeIndex = new Map()
const nodes = []
const wayIndex = new Map()
const ways = []
for (const w of elements) {
    if (w.type !== 'way') continue
    const onRoute = busWays.has(w.id)
    const [forward, backward] = directions(w.tags, onRoute)
    if (!forward && !backward) continue
    const cost = (CLASS_COST[w.tags.highway.replace('_link', '')] ?? 1.3) * (onRoute ? BUS_ROUTE_DISCOUNT : 1)
    const path = w.nodes.map((id, i) => {
        if (!nodeIndex.has(id)) {
            nodeIndex.set(id, nodeIndex.size)
            nodes.push(Math.round(w.geometry[i].lat * 1e5), Math.round(w.geometry[i].lon * 1e5))
        }
        return nodeIndex.get(id)
    })
    wayIndex.set(w.id, ways.length)
    ways.push([Math.round(cost * 100), (forward ? 1 : 0) + (backward ? 2 : 0), ...path])
}

/** [from way, node, to way, only?] */
const turns = []
for (const r of relations) {
    const kind = r.tags['restriction:bus'] ?? r.tags.restriction
    if (r.tags.type !== 'restriction' || !kind || /bus|psv/.test(r.tags.except ?? '')) continue
    const member = role => r.members.filter(m => m.role === role)
    const via = member('via')[0]
    if (via?.type !== 'node') continue
    for (const from of member('from')) for (const to of member('to')) {
        const row = [wayIndex.get(from.ref), nodeIndex.get(via.ref), wayIndex.get(to.ref)]
        if (row.every(v => v !== undefined)) turns.push([...row, kind.startsWith('only_') ? 1 : 0])
    }
}

const out = { generated: new Date().toISOString().slice(0, 10), nodes, ways, turns }
const json = JSON.stringify(out)
writeFileSync(new URL('../server/assets/streets.json', import.meta.url), json + '\n')
console.log(`${nodes.length / 2} nodes, ${ways.length} ways, ${turns.length} turn rules, ${busWays.size} bus route ways, ${Math.round(json.length / 1024)} KB`)
