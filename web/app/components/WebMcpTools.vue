<script setup lang="ts">
/**
 * What this site does, offered as tools to the browser's agent (WebMCP, `document.modelContext`).
 * Renders nothing. app.vue loads it only in browsers that have the API, which is an origin trial
 * in Chrome and Edge and still changing: https://developer.chrome.com/docs/ai/webmcp/imperative-api
 */
import type { BusLine, BusStop, RoadClosureArea, RouteOption } from '~/types/bus'
import type { ArrivalDTO } from '~/utils/liveArrivals'

type Input = Record<string, any>
interface Tool {
  name: string
  title: string
  description: string
  properties?: Record<string, object>
  required?: string[]
  readOnly?: boolean
  run: (input: Input, signal?: AbortSignal) => unknown
}

const bus = useBusService()
const storage = useStorage()
const geolocation = useGeolocation()
const mapStore = useMapStore()
const notification = useArrivalNotification()
const { findRoutes } = useRouting()
const localePath = useLocalePath()
const colorMode = useColorMode()
const { track } = useAnalytics()

const STOP_ID = { type: 'string', description: 'Stop number, for example "41"' }
const LINE_ID = { type: 'string', description: 'Line number, for example "9"' }
const PAGES = ['home', 'lines', 'stops', 'map', 'route', 'closures', 'notifications', 'settings', 'help', 'estimates', 'mcp'] as const

// ---- Input comes from a model: every id is checked against the catalogue before it is used.
async function stopOf(id: unknown): Promise<BusStop> {
  const stop = (await bus.fetchStops()).find(s => s.id === String(id ?? '').trim())
  if (!stop) throw new Error(`There is no stop "${id}". Use search_stops_and_lines to find its number.`)
  return stop
}
async function lineOf(id: unknown): Promise<BusLine> {
  const line = (await bus.fetchLines()).find(l => l.id === String(id ?? '').trim())
  if (!line) throw new Error(`There is no line "${id}". Use search_stops_and_lines to find it.`)
  return line
}

interface Places {
  stops: { id: string, name: string, lines: string[] }[]
  places: { name: string, stops: { id: string, name: string, lines: string[] }[] }[]
}
const findPlaces = (q: string, signal?: AbortSignal) => $fetch<Places>('/api/bus/places', { query: { q }, signal })

async function here() {
  if (!geolocation.userLocation.value) await geolocation.requestLocation({ timeout: 7000 })
  if (!geolocation.userLocation.value) throw new Error('The location is not available: the person has not allowed it, or is far from Salamanca.')
  return geolocation.userLocation.value
}

/** "here", a stop number, or the name of a stop, street or place. */
async function pointOf(where: unknown, signal?: AbortSignal) {
  const text = String(where ?? '').trim()
  if (text.toLowerCase() === 'here') return { ...(await here()), name: 'here' }
  const stops = await bus.fetchStops()
  let stop = stops.find(s => s.id === text)
  if (!stop && text.length >= 3) {
    const found = await findPlaces(text, signal)
    const id = found.stops[0]?.id ?? found.places[0]?.stops[0]?.id
    stop = stops.find(s => s.id === id)
  }
  if (!stop?.latitude || !stop.longitude) throw new Error(`Could not find "${text}" in Salamanca.`)
  return { lat: stop.latitude, lng: stop.longitude, name: `${stop.name} (${stop.id})` }
}

async function arrivalsAt(stopId: string, signal?: AbortSignal) {
  const answer = await $fetch<{ stops: Record<string, { arrivals?: ArrivalDTO[], error?: string }> }>('/api/bus/arrivals', { query: { stops: stopId }, signal })
  const result = answer.stops[stopId]
  if (!result?.arrivals) throw new Error('Live arrivals are not available right now.')
  return result.arrivals.map(parseLiveArrival).filter(a => a !== null)
}

const clock = (at: number | Date) => new Date(at).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Madrid' })
const minutesTo = (at: number) => Math.max(0, Math.round((at - Date.now()) / 60_000))
const describeRoute = (r: RouteOption) => ({
  minutes: r.totalDuration,
  arrives: clock(r.arrivalTime),
  walkingMeters: r.walkingDistance,
  transfers: r.transfers,
  steps: r.segments.map(s => s.type === 'bus'
    ? { ride: s.lines?.map(l => l.id) ?? [s.lineId], from: `${s.from.name} (${s.from.id})`, to: `${s.to.name} (${s.to.id})`, stops: s.lines?.[0]?.stops, waitMinutes: Math.round(s.wait ?? 0), minutes: Math.round(s.duration) }
    : { walkMeters: Math.round(s.distance), minutes: Math.round(s.duration) }),
})
const go = async (path: string) => {
  await navigateTo(localePath(path))
  return { opened: path }
}

const tools: Tool[] = [
  {
    name: 'search_stops_and_lines', title: 'Search stops and lines', readOnly: true,
    description: 'Finds bus stops in Salamanca (Spain) by number, stop name, street or place, and lines by number or name. A street without a stop answers with the closest ones.',
    properties: { query: { type: 'string', description: 'Stop or line number, street or place' } }, required: ['query'],
    async run({ query }, signal) {
      const text = String(query ?? '').trim().slice(0, 80)
      if (!text) throw new Error('Say what to search for.')
      const plain = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      const [lines, stops] = await Promise.all([bus.fetchLines(), bus.fetchStops()])
      const byId = stops.filter(s => s.id === text).map(({ id, name, lines }) => ({ id, name, lines }))
      const found = text.length >= 3 && !byId.length ? await findPlaces(text, signal) : { stops: [], places: [] }
      return {
        stops: [...byId, ...found.stops.map(({ id, name, lines }) => ({ id, name, lines }))].slice(0, 10),
        places: found.places.slice(0, 3).map(p => ({ name: p.name, nearestStops: p.stops.map(({ id, name, lines }) => ({ id, name, lines })) })),
        lines: lines.filter(l => l.id === text || (text.length >= 3 && plain(l.name).includes(plain(text)))).map(({ id, name }) => ({ id, name })),
      }
    },
  },
  {
    name: 'get_arrivals', title: 'Next buses at a stop', readOnly: true,
    description: 'Live next buses at a stop, with minutes and clock time. "confirmed: false" means the time is only an estimate.',
    properties: { stopId: STOP_ID, lineId: { ...LINE_ID, description: 'Only this line (optional)' } }, required: ['stopId'],
    async run({ stopId, lineId }, signal) {
      const stop = await stopOf(stopId)
      const arrivals = (await arrivalsAt(stop.id, signal)).filter(a => !lineId || a.lineId === String(lineId))
      return {
        stop: { id: stop.id, name: stop.name },
        arrivals: arrivals.map(a => ({ line: a.lineId, destination: a.destination, minutes: minutesTo(a.at), time: clock(a.at), confirmed: a.status === 'ok' && !a.approximate, roadClosures: a.closures.map(c => c.street) })),
      }
    },
  },
  {
    name: 'get_nearby_stops', title: 'Stops near me', readOnly: true,
    description: 'Bus stops closest to the person, with walking distance and lines. The browser may ask them for permission to use their location.',
    async run() {
      await here()
      return geolocation.getNearbyStops(await bus.fetchStops(), 0.8).slice(0, 6).map(s => ({
        id: s.id, name: s.name, lines: s.lines, meters: Math.round((geolocation.getDistanceToStop(s) ?? 0) * 1000),
      }))
    },
  },
  {
    name: 'get_line', title: 'Line details', readOnly: true,
    description: 'Stops of a bus line in each direction, in order, and the street closures affecting it today.',
    properties: { lineId: LINE_ID }, required: ['lineId'],
    async run({ lineId }, signal) {
      const line = await lineOf(lineId)
      const names = new Map((await bus.fetchStops()).map(s => [s.id, s.name]))
      const closures = await $fetch<{ street: string, until: string }[]>(`/api/bus/line/${encodeURIComponent(line.id)}/closures`, { signal }).catch(() => [])
      return {
        id: line.id, name: line.name,
        directions: (line.directions ?? []).map(d => ({ name: d.name.replace(/&gt;/g, '>'), stops: d.stops.map(s => ({ id: s.id, name: names.get(s.id) ?? s.id })) })),
        roadClosures: closures.map(({ street, until }) => ({ street, until })),
      }
    },
  },
  {
    name: 'get_live_buses', title: 'Buses on the street', readOnly: true,
    description: 'Where the buses are now, for one line or for all of them: position, and the stops they are between.',
    properties: { lineId: { ...LINE_ID, description: 'Only this line (optional)' } },
    async run({ lineId }) {
      const [buses, stops] = await Promise.all([bus.fetchVehicles(), bus.fetchStops()])
      const stopName = (id?: string) => id ? `${stops.find(s => s.id === id)?.name ?? ''} (${id})`.trim() : undefined
      return buses.filter(v => !lineId || v.lineId === String(lineId)).map(v => ({ bus: v.id, line: v.lineId, destination: v.destination, lastStop: stopName(v.trip?.from), nextStop: stopName(v.trip?.to), latitude: v.latitude, longitude: v.longitude, estimated: !!v.isEstimate }))
    },
  },
  {
    name: 'plan_route', title: 'Plan a trip', readOnly: true,
    description: 'Ways to go by bus from one point of Salamanca to another, leaving now. Each ride lists every line that does it. Use open_route to show them on screen.',
    properties: {
      from: { type: 'string', description: 'Stop number, stop name, street or place; "here" for where the person is' },
      to: { type: 'string', description: 'Stop number, stop name, street or place' },
    }, required: ['from', 'to'],
    async run({ from, to }, signal) {
      const [a, b] = [await pointOf(from, signal), await pointOf(to, signal)]
      return { from: a.name, to: b.name, options: (await findRoutes(a, b)).map(describeRoute) }
    },
  },
  {
    name: 'open_route', title: 'Show a trip',
    description: 'Opens the trip planner with the ways to go from one point to another, drawn on the map.',
    properties: { from: { type: 'string', description: 'Stop, street or place; "here" for where the person is' }, to: { type: 'string', description: 'Stop, street or place' } }, required: ['from', 'to'],
    async run({ from, to }, signal) {
      const [a, b] = [await pointOf(from, signal), await pointOf(to, signal)]
      const query = {
        ...(a.name === 'here' ? { origin: 'user' } : { origin: `loc:${a.lat},${a.lng}`, originName: a.name }),
        destination: `loc:${b.lat},${b.lng}`, destinationName: b.name,
      }
      await navigateTo(localePath({ path: '/route/results', query }))
      return { opened: '/route/results', from: a.name, to: b.name }
    },
  },
  {
    name: 'open_page', title: 'Open a page',
    description: 'Opens a page of the site: a section, a stop with its live arrivals, a line, or where the buses of a line are now.',
    properties: { page: { type: 'string', enum: [...PAGES, 'stop', 'line', 'line_buses'] }, id: { type: 'string', description: 'Stop or line number, for "stop", "line" and "line_buses"' } }, required: ['page'],
    async run({ page, id }) {
      if (page === 'stop') return go(`/stop/${(await stopOf(id)).id}`)
      if (page === 'line') return go(`/line/${(await lineOf(id)).id}`)
      if (page === 'line_buses') return go(`/line/${(await lineOf(id)).id}/buses`)
      if (!PAGES.includes(page)) throw new Error(`Unknown page "${page}".`)
      return go(page === 'home' ? '/' : `/${page}`)
    },
  },
  {
    name: 'show_lines_on_map', title: 'Show lines on the map',
    description: 'Opens the map with the routes, stops and buses of the chosen lines only. An empty list shows everything.',
    properties: { lineIds: { type: 'array', items: { type: 'string' }, description: 'Line numbers' } }, required: ['lineIds'],
    async run({ lineIds }) {
      const lines = await Promise.all((Array.isArray(lineIds) ? lineIds : [lineIds]).map(lineOf))
      await navigateTo(localePath('/map'))
      mapStore.toggleShowRoutes(true)
      mapStore.setPicks({ lines: lines.map(l => l.id) })
      return { showing: lines.map(l => l.id) }
    },
  },
  {
    name: 'list_favorites', title: 'Favourites', readOnly: true,
    description: 'Stops and lines the person saved as favourites on this device.',
    run: () => storage.favorites.value.map(({ type, id, name }) => ({ type, id, name })),
  },
  {
    name: 'set_favorite', title: 'Save or remove a favourite',
    description: 'Saves a stop or line as a favourite on this device, or removes it.',
    properties: { type: { type: 'string', enum: ['stop', 'line'] }, id: { type: 'string', description: 'Stop or line number' }, favorite: { type: 'boolean', description: 'false to remove it' } }, required: ['type', 'id', 'favorite'],
    async run({ type, id, favorite }) {
      if (type !== 'stop' && type !== 'line') throw new Error('type is "stop" or "line".')
      const item = type === 'stop' ? await stopOf(id) : await lineOf(id)
      if (favorite) storage.addFavorite(type, item.id, item.name)
      else storage.removeFavorite(type, item.id)
      return { type, id: item.id, name: item.name, favorite: !!favorite }
    },
  },
  {
    name: 'set_arrival_alert', title: 'Alert for the next bus',
    description: 'Follows the next bus at a stop and tells the person when it is about to arrive, or stops the alerts of that stop.',
    properties: { stopId: STOP_ID, lineId: { ...LINE_ID, description: 'Line to follow (optional: the first bus due)' }, active: { type: 'boolean', description: 'false to stop the alerts of the stop' } }, required: ['stopId', 'active'],
    async run({ stopId, lineId, active }, signal) {
      const stop = await stopOf(stopId)
      const matches = notification.activeNotifications.value.filter(n => n.stopId === stop.id && (!lineId || n.lineId === String(lineId)))
      if (!active) {
        matches.forEach(n => notification.removeTracked(n.id))
        return { stop: stop.id, stopped: matches.length }
      }
      const next = (await arrivalsAt(stop.id, signal)).find(a => !lineId || a.lineId === String(lineId))
      if (!next) throw new Error('There is no such bus coming to that stop now.')
      if (!notification.isTracking(next.lineId, stop.id, next.siriAt, next.vehicleRef ?? undefined)) {
        await notification.toggleArrival(stop.id, { ...next, minutes: minutesTo(next.at), minutesLow: null, minutesHigh: null })
      }
      return { stop: stop.id, line: next.lineId, minutes: minutesTo(next.at) }
    },
  },
  {
    name: 'list_road_closures', title: 'Closed streets', readOnly: true,
    description: 'Streets of Salamanca closed to traffic today, until when, and the bus lines and stops affected. Optionally only those of one line.',
    properties: { lineId: LINE_ID },
    async run({ lineId }, signal) {
      const line = lineId ? await lineOf(lineId) : null
      const closures = await $fetch<RoadClosureArea[]>('/api/bus/closures', { signal })
      return closures.filter(c => !line || c.lines.includes(line.id)).map(({ street, until, lines, stopIds }) => ({ street, until, lines, stops: stopIds }))
    },
  },
  {
    name: 'get_service_status', title: 'Service status', readOnly: true,
    description: 'Whether the live bus data of Salamanca is working right now.',
    run: (_input, signal) => $fetch('/api/bus/status', { signal }),
  },
  {
    name: 'get_fares_and_top_up', title: 'Fares and card top-up', readOnly: true,
    description: 'Official links of the bus company for fares and for topping up the bus card.',
    run: () => ({ fares: 'https://salamancadetransportes.com/tarifas', topUp: 'https://recargas.salamancadetransportes.com/login' }),
  },
  {
    name: 'set_theme', title: 'Light or dark',
    description: 'Changes the site to light or dark colours, or to follow the device.',
    properties: { theme: { type: 'string', enum: ['light', 'dark', 'system'] } }, required: ['theme'],
    run({ theme }) {
      if (!['light', 'dark', 'system'].includes(theme)) throw new Error('theme is light, dark or system.')
      colorMode.preference = theme
      return { theme }
    },
  },
]

const registration = new AbortController()
onBeforeUnmount(() => registration.abort())

onMounted(() => {
  const context = (document as any).modelContext
  if (typeof context?.registerTool !== 'function') return
  const ready = Promise.allSettled(tools.map(async tool => context.registerTool({
    name: tool.name,
    title: tool.title,
    description: tool.description,
    ...(tool.properties ? { inputSchema: { type: 'object', properties: tool.properties, required: tool.required ?? [] } } : {}),
    annotations: { readOnlyHint: !!tool.readOnly },
    execute: async (input: Input | undefined, options?: { signal?: AbortSignal }) => {
      // Which tool and whether it worked; never what was asked.
      try {
        const result = await tool.run(input ?? {}, options?.signal)
        track('webmcp_tool', { tool: tool.name, ok: true })
        return result
      } catch (error) {
        track('webmcp_tool', { tool: tool.name, ok: false })
        throw error
      }
    },
  }, { signal: registration.signal })))
  // Newer browsers: agents wait for the list to be complete.
  context.waitForToolsUntil?.(ready)
  void ready.then((results) => {
    const failed = results.filter(r => r.status === 'rejected')
    if (import.meta.dev) console.info(`[webmcp] ${results.length - failed.length} tools registered. To list them: await document.modelContext.getTools()`)
    if (failed.length) console.warn(`[webmcp] ${failed.length} tools could not be registered`, failed)
  })
})
</script>

<template>
  <span hidden />
</template>
