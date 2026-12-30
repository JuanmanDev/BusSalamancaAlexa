/**
 * Stops, buses, the user and route lines as MapLibre layers instead of DOM markers.
 *
 * Hundreds of Vue components positioned by MapLibre on every frame made the map drag when moved;
 * as layers they are drawn by the GPU with the map. It also settles which is on top: DOM markers
 * stack in mount order (buses, mounted after stops, covered them), layers stack in the order
 * below, which puts stops above buses always — a bus never hides a stop.
 *
 * Icons are drawn once per kind on a canvas (a stop's colours depend on its lines, a bus's on its
 * line) and registered on demand through `styleimagemissing`.
 */
import type * as GeoJSON from 'geojson'
import type { GeoJSONSource, Map as MlMap, MapGeoJSONFeature } from 'maplibre-gl'
import type { BusStop, BusVehicle, RoadClosureArea, RouteOption } from '~/types/bus'
import { getLineColorHex } from '~/utils/bus'

export const BUS_SOURCES = {
    routes: 'bus-routes',
    closures: 'bus-closures',
    vehicles: 'bus-vehicles',
    stops: 'bus-stops',
    user: 'bus-user',
} as const

export const BUS_LAYERS = {
    routeWalk: 'bus-route-walk',
    routeCasing: 'bus-route-casing',
    routeLine: 'bus-route-line',
    closureLine: 'bus-closure-line',
    closureStripes: 'bus-closure-stripes',
    closures: 'bus-closures',
    vehicleHalo: 'bus-vehicle-halo',
    vehicleArrow: 'bus-vehicle-arrow',
    vehicles: 'bus-vehicles',
    stops: 'bus-stops',
    userHalo: 'bus-user-halo',
    user: 'bus-user',
} as const

/** Bottom to top. Stops after (above) buses; the chosen bus is not a layer (utils/chosenBus.ts); the user's position on top of everything. */
export const BUS_LAYER_ORDER = [
    BUS_LAYERS.routeWalk,
    BUS_LAYERS.routeCasing,
    BUS_LAYERS.routeLine,
    BUS_LAYERS.closureLine,
    BUS_LAYERS.closureStripes,
    BUS_LAYERS.vehicleHalo,
    BUS_LAYERS.vehicleArrow,
    BUS_LAYERS.vehicles,
    BUS_LAYERS.stops,
    BUS_LAYERS.closures,
    BUS_LAYERS.userHalo,
    BUS_LAYERS.user,
] as const

/** `chosen`: a bus drawn apart (utils/chosenBus.ts), in its layer only to be found by a tap. */
export type MarkerState = 'highlighted' | 'dimmed' | 'normal' | 'chosen'

const STOP_ICON_PREFIX = 'bus-stop:'
const VEHICLE_ICON_PREFIX = 'bus-vehicle:'
const ESTIMATED_ICON_PREFIX = 'bus-estimated:'
const ARROW_ICON_PREFIX = 'bus-arrow:'
const CLOSURE_ICON = 'bus-closure'
const STOP_ICON_SIZE = 24
const EMPTY: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] }

export function stopIconId(lines: string[] | undefined): string {
    return STOP_ICON_PREFIX + (lines ?? []).join(',')
}

export function vehicleIconId(lineId: string, estimated = false): string {
    return (estimated ? ESTIMATED_ICON_PREFIX : VEHICLE_ICON_PREFIX) + lineId
}

function pixelRatio() {
    return Math.min(3, Math.max(2, Math.ceil(globalThis.devicePixelRatio || 1)))
}

function canvas(width: number, height: number, ratio: number) {
    const el = document.createElement('canvas')
    el.width = Math.ceil(width * ratio)
    el.height = Math.ceil(height * ratio)
    const ctx = el.getContext('2d')!
    ctx.scale(ratio, ratio)
    return { el, ctx }
}

function imageOf(el: HTMLCanvasElement) {
    const ctx = el.getContext('2d')!
    const data = ctx.getImageData(0, 0, el.width, el.height)
    return { width: el.width, height: el.height, data: new Uint8Array(data.data.buffer) }
}

/** Same drawing as the old SVG marker: one slice per line, white ring. */
export function drawStopIcon(lines: string[], ratio = pixelRatio()) {
    const size = STOP_ICON_SIZE
    const { el, ctx } = canvas(size, size, ratio)
    const stroke = 2
    const r = (size - stroke) / 2
    const c = size / 2
    if (!lines.length) {
        ctx.fillStyle = '#9CA3AF'
        ctx.beginPath(); ctx.arc(c, c, r, 0, Math.PI * 2); ctx.fill()
    } else {
        const step = Math.PI * 2 / lines.length
        lines.forEach((line, i) => {
            const start = i * step - Math.PI / 2
            ctx.fillStyle = getLineColorHex(line)
            ctx.beginPath()
            ctx.moveTo(c, c)
            ctx.arc(c, c, r, start, start + step)
            ctx.closePath()
            ctx.fill()
        })
    }
    ctx.strokeStyle = '#ffffff'
    ctx.lineWidth = stroke
    ctx.beginPath(); ctx.arc(c, c, r, 0, Math.PI * 2); ctx.stroke()
    return { image: imageOf(el), ratio }
}

// Lucide "bus" (24×24), the glyph the old DOM marker used.
const BUS_GLYPH = [
    'M8 6v6', 'M15 6v6', 'M2 12h19.6',
    'M18 18h3s.5-1.7.8-2.8c.1-.4.2-.8.2-1.2 0-.4-.1-.8-.2-1.2l-1.4-5C20.1 6.8 19.1 6 18 6H4a2 2 0 0 0-2 2v10h3',
    'M9 18h5', 'M5 18a2 2 0 1 0 4 0a2 2 0 1 0 -4 0', 'M14 18a2 2 0 1 0 4 0a2 2 0 1 0 -4 0',
]

// Lucide "clock": the bus is where its times say, not where its GPS does.
const CLOCK_GLYPH = ['M12 2a10 10 0 1 0 0 20a10 10 0 1 0 0 -20', 'M12 6v6l4 2']

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
    ctx.beginPath()
    ctx.moveTo(x + r, y)
    ctx.arcTo(x + w, y, x + w, y + h, r)
    ctx.arcTo(x + w, y + h, x, y + h, r)
    ctx.arcTo(x, y + h, x, y, r)
    ctx.arcTo(x, y, x + w, y, r)
    ctx.closePath()
}

/**
 * The old DOM pill: line colour, white border, bus glyph and the line number. A bus placed by its
 * times is the other way round, white with a dashed edge and a clock, to be told apart at a glance.
 */
export function drawVehicleIcon(lineId: string, estimated = false, ratio = pixelRatio()) {
    const font = `700 14px ${getComputedStyle(document.body).fontFamily || 'system-ui, sans-serif'}`
    const measure = document.createElement('canvas').getContext('2d')!
    measure.font = font
    const textWidth = Math.ceil(measure.measureText(lineId).width)
    const shadow = 4
    const height = 28
    const width = Math.max(48, 8 + 16 + 5 + textWidth + 9)
    const { el, ctx } = canvas(width + shadow * 2, height + shadow * 2, ratio)
    ctx.translate(shadow, shadow)

    ctx.save()
    ctx.shadowColor = 'rgba(0,0,0,0.28)'
    ctx.shadowBlur = 4
    ctx.shadowOffsetY = 1.5
    ctx.fillStyle = estimated ? '#ffffff' : getLineColorHex(lineId)
    roundRect(ctx, 1, 1, width - 2, height - 2, 12)
    ctx.fill()
    ctx.restore()
    ctx.save()
    ctx.strokeStyle = estimated ? getLineColorHex(lineId) : '#ffffff'
    ctx.lineWidth = estimated ? 3 : 2
    if (estimated) ctx.setLineDash([5, 3])
    const edge = estimated ? 2.5 : 1
    roundRect(ctx, edge, edge, width - edge * 2, height - edge * 2, 12 - edge + 1)
    ctx.stroke()
    ctx.restore()
    const ink = estimated ? '#111827' : '#ffffff'

    const glyphX = (width - (16 + 5 + textWidth)) / 2
    ctx.save()
    ctx.translate(glyphX, (height - 16) / 2)
    ctx.scale(16 / 24, 16 / 24)
    ctx.strokeStyle = ink
    ctx.lineWidth = 3
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    for (const d of estimated ? CLOCK_GLYPH : BUS_GLYPH) ctx.stroke(new Path2D(d))
    ctx.restore()

    ctx.fillStyle = ink
    ctx.font = font
    ctx.textBaseline = 'middle'
    ctx.fillText(lineId, glyphX + 16 + 5, height / 2 + 1)
    return { image: imageOf(el), ratio }
}

/** Points north, on the edge of a circle around the bus: the layer turns it to the bus's heading. */
export function drawArrowIcon(lineId: string, ratio = pixelRatio()) {
    const size = 84
    const { el, ctx } = canvas(size, size, ratio)
    const c = size / 2
    ctx.beginPath()
    ctx.moveTo(c, 3)
    ctx.lineTo(c + 11, 18)
    ctx.lineTo(c, 13.5)
    ctx.lineTo(c - 11, 18)
    ctx.closePath()
    ctx.lineJoin = 'round'
    ctx.strokeStyle = '#ffffff'
    ctx.lineWidth = 5
    ctx.stroke()
    ctx.fillStyle = getLineColorHex(lineId)
    ctx.fill()
    return { image: imageOf(el), ratio }
}

/** A warning triangle, for a street closed to traffic. */
export function drawClosureIcon(ratio = pixelRatio()) {
    const size = 34
    const { el, ctx } = canvas(size, size, ratio)
    const c = size / 2
    ctx.lineJoin = 'round'
    ctx.lineCap = 'round'
    ctx.beginPath()
    ctx.moveTo(c, 6)
    ctx.lineTo(size - 5, size - 7)
    ctx.lineTo(5, size - 7)
    ctx.closePath()
    ctx.strokeStyle = '#ffffff'
    ctx.lineWidth = 9
    ctx.stroke()
    ctx.strokeStyle = '#f59e0b'
    ctx.lineWidth = 5
    ctx.stroke()
    ctx.fillStyle = '#f59e0b'
    ctx.fill()
    ctx.strokeStyle = '#111827'
    ctx.lineWidth = 3
    ctx.beginPath()
    ctx.moveTo(c, 12.5)
    ctx.lineTo(c, 18.5)
    ctx.stroke()
    ctx.fillStyle = '#111827'
    ctx.beginPath(); ctx.arc(c, 24, 1.9, 0, Math.PI * 2); ctx.fill()
    return { image: imageOf(el), ratio }
}

/** What the chosen bus is and where it goes, under it: "162 → Los Alcaldes". */
export function drawLabelIcon(text: string, ratio = pixelRatio()) {
    const font = `700 13px ${getComputedStyle(document.body).fontFamily || 'system-ui, sans-serif'}`
    const measure = document.createElement('canvas').getContext('2d')!
    measure.font = font
    const width = Math.ceil(measure.measureText(text).width) + 20
    const height = 24
    const { el, ctx } = canvas(width, height, ratio)
    ctx.fillStyle = '#0f172a'
    roundRect(ctx, 1, 1, width - 2, height - 2, 11)
    ctx.fill()
    ctx.strokeStyle = '#ffffff'
    ctx.lineWidth = 1.5
    ctx.stroke()
    ctx.fillStyle = '#ffffff'
    ctx.font = font
    ctx.textBaseline = 'middle'
    ctx.fillText(text, 10, height / 2 + 1)
    return { image: imageOf(el), ratio }
}

/**
 * Registers our icons when MapLibre first needs them. Anything else the base style asks for and
 * does not ship gets an empty image, which silences a console warning per missing POI icon.
 */
export function handleMissingImage(map: MlMap, id: string) {
    if (map.hasImage(id)) return
    try {
        if (id === CLOSURE_ICON) {
            const { image, ratio } = drawClosureIcon()
            map.addImage(id, image, { pixelRatio: ratio })
        } else if (id.startsWith(STOP_ICON_PREFIX)) {
            const lines = id.slice(STOP_ICON_PREFIX.length).split(',').filter(Boolean)
            const { image, ratio } = drawStopIcon(lines)
            map.addImage(id, image, { pixelRatio: ratio })
        } else if (id.startsWith(VEHICLE_ICON_PREFIX)) {
            const { image, ratio } = drawVehicleIcon(id.slice(VEHICLE_ICON_PREFIX.length))
            map.addImage(id, image, { pixelRatio: ratio })
        } else if (id.startsWith(ESTIMATED_ICON_PREFIX)) {
            const { image, ratio } = drawVehicleIcon(id.slice(ESTIMATED_ICON_PREFIX.length), true)
            map.addImage(id, image, { pixelRatio: ratio })
        } else if (id.startsWith(ARROW_ICON_PREFIX)) {
            const { image, ratio } = drawArrowIcon(id.slice(ARROW_ICON_PREFIX.length))
            map.addImage(id, image, { pixelRatio: ratio })
        } else {
            map.addImage(id, { width: 1, height: 1, data: new Uint8Array(4) })
        }
    } catch (e) {
        console.warn('[map] could not draw icon', id, e)
    }
}

const sizeByState = (zoomStops: [number, number, number][]) => [
    'interpolate', ['linear'], ['zoom'],
    ...zoomStops.flatMap(([zoom, normal, highlighted]) => [zoom, ['match', ['get', 'state'], 'highlighted', highlighted, normal]]),
] as any

export const VEHICLE_SIZE: [number, number, number][] = [[11, 0.5, 0.7], [13, 0.65, 0.85], [15, 0.85, 1.05], [17, 1, 1.15]]

const sortByState = ['match', ['get', 'state'], 'highlighted', 2, 'normal', 1, 0] as any

/** Pixels given for zoom 14, smaller when far and larger when close. */
const byZoom = (px: unknown) => ['interpolate', ['linear'], ['zoom'],
    10, ['*', px, 0.3], 14, px, 18, ['*', px, 1.5]] as any

const casingColor = (dark: boolean) => dark ? '#111827' : '#ffffff'

/** Adds whatever source or layer is missing (after load, and after a style switch wiped them). */
export function installBusLayers(map: MlMap, opts: { dark: boolean }) {
    for (const id of Object.values(BUS_SOURCES)) {
        if (!map.getSource(id)) map.addSource(id, { type: 'geojson', data: EMPTY })
    }

    const layers: Record<string, any> = {
        [BUS_LAYERS.routeWalk]: {
            type: 'line', source: BUS_SOURCES.routes, filter: ['==', ['get', 'kind'], 'walk'],
            layout: { 'line-join': 'round', 'line-cap': 'round' },
            paint: {
                'line-color': opts.dark ? '#d1d5db' : '#374151',
                'line-width': ['interpolate', ['linear'], ['zoom'], 10, 1, 14, 3, 18, 5],
                'line-dasharray': [0, 2],
                'line-opacity': 0.8,
            },
        },
        // A pale edge under the coloured line: it stands out from the streets of the base map.
        [BUS_LAYERS.routeCasing]: {
            type: 'line', source: BUS_SOURCES.routes, filter: ['==', ['get', 'kind'], 'bus'],
            layout: { 'line-join': 'round', 'line-cap': 'round' },
            paint: {
                'line-color': casingColor(opts.dark),
                'line-width': byZoom(['+', ['get', 'width'], 3]),
                'line-offset': byZoom(['get', 'offset']),
                'line-opacity': ['*', ['get', 'opacity'], 0.85],
            },
        },
        [BUS_LAYERS.routeLine]: {
            type: 'line', source: BUS_SOURCES.routes, filter: ['==', ['get', 'kind'], 'bus'],
            layout: { 'line-join': 'round', 'line-cap': 'round' },
            paint: {
                'line-color': ['get', 'color'],
                'line-width': byZoom(['get', 'width']),
                'line-offset': byZoom(['get', 'offset']),
                'line-opacity': ['get', 'opacity'],
            },
        },
        // A closed street: a red and white barrier along it, and a warning sign in the middle.
        [BUS_LAYERS.closureLine]: {
            type: 'line', source: BUS_SOURCES.closures, filter: ['==', ['geometry-type'], 'LineString'],
            layout: { 'line-join': 'round', 'line-cap': 'butt' },
            paint: { 'line-color': '#dc2626', 'line-width': byZoom(6) },
        },
        [BUS_LAYERS.closureStripes]: {
            type: 'line', source: BUS_SOURCES.closures, filter: ['==', ['geometry-type'], 'LineString'], minzoom: 13,
            layout: { 'line-join': 'round', 'line-cap': 'butt' },
            paint: { 'line-color': '#ffffff', 'line-width': byZoom(4), 'line-dasharray': [1, 1] },
        },
        [BUS_LAYERS.closures]: {
            type: 'symbol', source: BUS_SOURCES.closures, filter: ['==', ['geometry-type'], 'Point'],
            layout: {
                'icon-image': CLOSURE_ICON,
                'icon-size': sizeByState([[11, 0.5, 0.8], [13, 0.7, 1], [15, 0.9, 1.2], [17, 1, 1.35]]),
                'icon-allow-overlap': true,
                'icon-ignore-placement': true,
                'symbol-sort-key': sortByState,
            },
        },
        [BUS_LAYERS.vehicleHalo]: {
            type: 'circle', source: BUS_SOURCES.vehicles, filter: ['!', ['get', 'ghost']],
            paint: {
                'circle-color': ['get', 'color'],
                'circle-radius': ['interpolate', ['linear'], ['zoom'], 11, 10, 15, 22, 17, 26],
                'circle-opacity': ['match', ['get', 'state'], 'dimmed', 0.04, 'highlighted', 0.3, 'chosen', 0, 0.16],
                'circle-blur': 0.5,
            },
        },
        // Which way each bus is going. From afar only a highlighted one's, or arrows would be all there is.
        [BUS_LAYERS.vehicleArrow]: {
            type: 'symbol', source: BUS_SOURCES.vehicles, filter: ['has', 'bearing'],
            layout: {
                'icon-image': ['get', 'arrow'],
                'icon-size': sizeByState(VEHICLE_SIZE),
                'icon-rotate': ['get', 'bearing'],
                'icon-rotation-alignment': 'map',
                'icon-allow-overlap': true,
                'icon-ignore-placement': true,
                'symbol-sort-key': sortByState,
            },
            paint: {
                'icon-opacity': ['step', ['zoom'],
                    ['match', ['get', 'state'], 'highlighted', 1, 0], 14,
                    ['match', ['get', 'state'], 'dimmed', 0.25, 'chosen', 0, 1]],
            },
        },
        [BUS_LAYERS.vehicles]: {
            type: 'symbol', source: BUS_SOURCES.vehicles,
            layout: {
                'icon-image': ['get', 'icon'],
                'icon-size': sizeByState(VEHICLE_SIZE),
                'icon-allow-overlap': true,
                'icon-ignore-placement': true,
                'symbol-sort-key': sortByState,
            },
            paint: {
                'icon-opacity': ['case', ['==', ['get', 'state'], 'chosen'], 0, ['==', ['get', 'state'], 'dimmed'], 0.3, 1],
            },
        },
        [BUS_LAYERS.stops]: {
            type: 'symbol', source: BUS_SOURCES.stops,
            layout: {
                'icon-image': ['get', 'icon'],
                'icon-size': sizeByState([[11, 0.5, 0.8], [13, 0.7, 1.05], [15, 1, 1.3], [17, 1.15, 1.45]]),
                'icon-allow-overlap': true,
                'icon-ignore-placement': true,
                'symbol-sort-key': sortByState,
            },
            paint: {
                'icon-opacity': ['match', ['get', 'state'], 'dimmed', 0.2, 1],
            },
        },
        [BUS_LAYERS.userHalo]: {
            type: 'circle', source: BUS_SOURCES.user,
            paint: { 'circle-color': '#3B82F6', 'circle-radius': 16, 'circle-opacity': 0.18 },
        },
        [BUS_LAYERS.user]: {
            type: 'circle', source: BUS_SOURCES.user,
            paint: {
                'circle-color': '#3B82F6', 'circle-radius': 7,
                'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2.5,
            },
        },
    }

    for (const id of BUS_LAYER_ORDER) {
        if (!map.getLayer(id)) map.addLayer({ id, ...layers[id] })
    }
    // 3D buildings cost GPU time and add nothing to a bus map.
    for (const layer of map.getStyle()?.layers ?? []) {
        if (layer.type === 'fill-extrusion') map.setLayoutProperty(layer.id, 'visibility', 'none')
    }
    // Layers missing from a previous install may have been re-added out of order: enforce it.
    for (const id of BUS_LAYER_ORDER) map.moveLayer(id)
}

export function setRouteTheme(map: MlMap, dark: boolean) {
    if (map.getLayer(BUS_LAYERS.routeWalk)) {
        map.setPaintProperty(BUS_LAYERS.routeWalk, 'line-color', dark ? '#d1d5db' : '#374151')
    }
    if (map.getLayer(BUS_LAYERS.routeCasing)) {
        map.setPaintProperty(BUS_LAYERS.routeCasing, 'line-color', casingColor(dark))
    }
}

export function setSourceData(map: MlMap, id: string, data: GeoJSON.FeatureCollection) {
    const source = map.getSource(id) as GeoJSONSource | undefined
    source?.setData(data)
}

export function stopsCollection(stops: BusStop[], stateOf: (stop: BusStop) => MarkerState): GeoJSON.FeatureCollection {
    const features: GeoJSON.Feature[] = []
    for (const stop of stops) {
        if (!Number.isFinite(stop.longitude) || !Number.isFinite(stop.latitude)) continue
        features.push({
            type: 'Feature',
            geometry: { type: 'Point', coordinates: [stop.longitude!, stop.latitude!] },
            properties: { id: stop.id, icon: stopIconId(stop.lines), state: stateOf(stop) },
        })
    }
    return { type: 'FeatureCollection', features }
}

export function closuresCollection(closures: RoadClosureArea[], selectedId: string | null): GeoJSON.FeatureCollection {
    return {
        type: 'FeatureCollection',
        features: closures.flatMap((closure): GeoJSON.Feature[] => {
            const properties = { id: closure.id, state: closure.id === selectedId ? 'highlighted' : 'normal' }
            const longest = [...closure.parts].sort((a, b) => pathLength(b) - pathLength(a))[0]
            return [
                ...closure.parts.filter(part => part.length > 1).map(part => ({ type: 'Feature' as const, geometry: { type: 'LineString' as const, coordinates: part }, properties })),
                ...(longest ? [{ type: 'Feature' as const, geometry: { type: 'Point' as const, coordinates: middleOf(longest) }, properties }] : []),
            ]
        }),
    }
}

const span = (a: number[], b: number[]) => Math.hypot((a[0]! - b[0]!) * 0.755, a[1]! - b[1]!)
const pathLength = (path: number[][]) => path.slice(1).reduce((sum, p, i) => sum + span(path[i]!, p), 0)

/** The point half way along a path. */
export function middleOf(path: [number, number][]): [number, number] {
    let left = pathLength(path) / 2
    for (let i = 1; i < path.length; i++) {
        const [a, b] = [path[i - 1]!, path[i]!]
        const d = span(a, b)
        if (d > 0 && d >= left) return [a[0] + (b[0] - a[0]) * left / d, a[1] + (b[1] - a[1]) * left / d]
        left -= d
    }
    return path[0]!
}

export interface PlacedVehicle {
    vehicle: BusVehicle & { isEstimate?: boolean }
    lng: number
    lat: number
}

export function vehiclesCollection(
    vehicles: PlacedVehicle[],
    stateOf: (vehicle: BusVehicle) => MarkerState,
): GeoJSON.FeatureCollection {
    return {
        type: 'FeatureCollection',
        features: vehicles.map(({ vehicle, lng, lat }) => ({
            type: 'Feature',
            geometry: { type: 'Point', coordinates: [lng, lat] },
            properties: {
                id: vehicle.id,
                lineId: vehicle.lineId,
                icon: vehicleIconId(vehicle.lineId, vehicle.isEstimate),
                color: getLineColorHex(vehicle.lineId),
                state: stateOf(vehicle),
                ghost: !!vehicle.isEstimate,
                // The server sends 0 when it does not know (north is 360).
                ...(vehicle.bearing ? { bearing: vehicle.bearing, arrow: ARROW_ICON_PREFIX + vehicle.lineId } : {}),
            },
        })),
    }
}

export function userCollection(location: { lat: number, lng: number } | null): GeoJSON.FeatureCollection {
    if (!location || !Number.isFinite(location.lat) || !Number.isFinite(location.lng)) return EMPTY
    return {
        type: 'FeatureCollection',
        features: [{ type: 'Feature', geometry: { type: 'Point', coordinates: [location.lng, location.lat] }, properties: {} }],
    }
}

/** The same shape is drawn again each time the chosen lines change: convert it once. */
const coordinatesCache = new WeakMap<object, [number, number][]>()
function coordinatesOf(points: { lat: number, lng: number }[]): [number, number][] {
    let coordinates = coordinatesCache.get(points)
    if (!coordinates) coordinatesCache.set(points, coordinates = points.map(p => [p.lng, p.lat]))
    return coordinates
}

export function routesCollection(
    route: RouteOption | null,
    lines: { id: string, color: string, points: { lat: number, lng: number }[], width?: number, opacity?: number, offset?: number }[],
): GeoJSON.FeatureCollection {
    const features: GeoJSON.Feature[] = []
    for (const seg of route?.segments ?? []) {
        const coords = seg.geometry?.map(p => [p.lng, p.lat])
            ?? [[seg.from.location.lng, seg.from.location.lat], [seg.to.location.lng, seg.to.location.lat]]
        if (seg.type === 'walk') {
            features.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: coords }, properties: { kind: 'walk' } })
        } else if (seg.type === 'bus') {
            features.push({
                type: 'Feature', geometry: { type: 'LineString', coordinates: coords },
                properties: { kind: 'bus', color: getLineColorHex(seg.lineId || '0'), width: 6, opacity: 0.95, offset: 0 },
            })
        }
    }
    for (const line of lines) {
        if (line.points.length < 2) continue
        features.push({
            type: 'Feature',
            geometry: { type: 'LineString', coordinates: coordinatesOf(line.points) },
            properties: { kind: 'bus', color: line.color, width: line.width ?? 5, opacity: line.opacity ?? 0.95, offset: line.offset ?? 0 },
        })
    }
    return { type: 'FeatureCollection', features }
}

/**
 * What a tap at `point` hits: the nearest stop or bus within `radius` px (fingers are not
 * pixel-precise), stops winning near-ties because they are drawn on top.
 */
export function pickFeature(map: MlMap, point: { x: number, y: number }, radius = 16): { kind: 'stop' | 'vehicle' | 'closure', id: string } | null {
    let features: MapGeoJSONFeature[] = []
    try {
        features = map.queryRenderedFeatures(
            [[point.x - radius, point.y - radius], [point.x + radius, point.y + radius]],
            { layers: [BUS_LAYERS.stops, BUS_LAYERS.vehicles, BUS_LAYERS.closures] },
        )
    } catch {
        return null
    }
    let best: { kind: 'stop' | 'vehicle' | 'closure', id: string, distance: number } | null = null
    for (const f of features) {
        if (f.geometry.type !== 'Point') continue
        const [lng, lat] = f.geometry.coordinates as [number, number]
        const p = map.project([lng, lat])
        const kind = f.layer.id === BUS_LAYERS.stops ? 'stop' : f.layer.id === BUS_LAYERS.closures ? 'closure' : 'vehicle'
        // Stops are smaller than buses and drawn above them: give them a few pixels of advantage. One
        // in the background gives way to a bus that is not.
        const quiet = kind === 'stop' && f.properties?.state === 'dimmed'
        const distance = Math.hypot(p.x - point.x, p.y - point.y) + (quiet ? 12 : kind === 'stop' ? -4 : 0)
        if (!best || distance < best.distance) best = { kind, id: String(f.properties?.id), distance }
    }
    return best ? { kind: best.kind, id: best.id } : null
}
