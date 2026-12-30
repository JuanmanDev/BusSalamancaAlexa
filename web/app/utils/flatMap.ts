/**
 * The map for browsers without WebGL (graphics acceleration off, a blocked or crashed GPU), where
 * MapLibre cannot start. Leaflet with OpenStreetMap's picture tiles, behind the few MapLibre
 * methods the site uses, so framing, following a bus and the zoom buttons work the same. Loaded
 * only when MapLibre fails.
 */
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import type * as GeoJSON from 'geojson'
import type { Map as MlMap } from 'maplibre-gl'
import type { Insets } from '~/utils/mapCamera'
import {
    BUS_SOURCES, drawArrowIcon, drawClosureIcon, drawLabelIcon, drawStopIcon, drawVehicleIcon, type MarkerState,
} from '~/utils/mapLayers'

/** Leaflet counts zoom in 256 px tiles, MapLibre in 512 px ones. */
const ZOOM_SHIFT = 1

type Hit = { kind: 'stop' | 'vehicle' | 'closure', id: string } | null
interface CameraOptions { center?: [number, number] | { lng: number, lat: number }, zoom?: number, padding?: Insets, duration?: number }

export interface FlatMap {
    /** Stands in for the MapLibre map. */
    map: MlMap
    setDark(dark: boolean): void
    setCredits(shown: boolean): void
    /** Written under the chosen bus. */
    setLabel(text: string | null): void
    remove(): void
}

const pictures = new Map<string, { url: string, width: number, height: number }>()
/** An icon of the WebGL map as a picture, drawn once. */
function pictureOf(key: string, draw: () => { image: { width: number, height: number, data: Uint8Array }, ratio: number }) {
    let picture = pictures.get(key)
    if (!picture) {
        const { image, ratio } = draw()
        const el = document.createElement('canvas')
        el.width = image.width
        el.height = image.height
        el.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(image.data), image.width, image.height), 0, 0)
        pictures.set(key, picture = { url: el.toDataURL(), width: image.width / ratio, height: image.height / ratio })
    }
    return picture
}

function imageElement(picture: { url: string, width: number, height: number }, top = -picture.height / 2, turn = 0) {
    const el = document.createElement('img')
    el.src = picture.url
    el.alt = ''
    el.draggable = false
    Object.assign(el.style, {
        position: 'absolute', maxWidth: 'none', width: `${picture.width}px`, height: `${picture.height}px`,
        left: `${-picture.width / 2}px`, top: `${top}px`, rotate: `${turn}deg`,
    })
    return el
}

/** Straight lines between [zoom, value] pairs. */
function interpolate(pairs: [number, number][], zoom: number) {
    if (zoom <= pairs[0]![0]) return pairs[0]![1]
    for (let i = 1; i < pairs.length; i++) {
        const [z0, v0] = pairs[i - 1]!
        const [z1, v1] = pairs[i]!
        if (zoom < z1) return v0 + (v1 - v0) * (zoom - z0) / (z1 - z0)
    }
    return pairs.at(-1)![1]
}

const OPACITY: Record<string, number> = { dimmed: 0.25 }

export function createFlatMap(container: HTMLElement, options: {
    center: [number, number], zoom: number, minZoom: number, maxZoom: number
    onHit: (hit: Hit) => void
}): FlatMap {
    const map = L.map(container, {
        zoomControl: false,
        attributionControl: false,
        zoomSnap: 0,
        minZoom: options.minZoom + ZOOM_SHIFT,
        maxZoom: options.maxZoom + ZOOM_SHIFT,
        renderer: L.canvas({ padding: 0.3 }),
    }).setView([options.center[1], options.center[0]], options.zoom + ZOOM_SHIFT)

    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: options.maxZoom + ZOOM_SHIFT,
        maxNativeZoom: 19,
        attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(map)
    const credits = L.control.attribution({ position: 'bottomleft', prefix: false })

    // Bottom to top, as in BUS_LAYER_ORDER: a bus never hides a stop. The chosen bus is over both.
    // Stops in the background go under the buses, which would lose their taps to them.
    ;['quiet', 'vehicles', 'stops', 'closures', 'chosen'].forEach((name, i) => { map.createPane(name).style.zIndex = String(600 + i * 10) })

    // ===== Camera =====
    let padding: Insets = { top: 0, right: 0, bottom: 0, left: 0 }
    let moving = false
    let zooming = false
    const listeners = new Map<string, Set<(e: any) => void>>()
    const emit = (type: string, event: object = {}) => listeners.get(type)?.forEach(listener => listener(event))

    const shift = () => L.point((padding.left - padding.right) / 2, (padding.top - padding.bottom) / 2)
    const zoomOf = () => map.getZoom() - ZOOM_SHIFT
    function centerOf() {
        const { lat, lng } = map.unproject(map.project(map.getCenter()).add(shift()))
        return { lng, lat }
    }

    function moveTo(to: CameraOptions, animate: boolean) {
        const center = to.center ? (Array.isArray(to.center) ? { lng: to.center[0], lat: to.center[1] } : to.center) : centerOf()
        if (to.padding) padding = { ...to.padding }
        const zoom = Math.min(options.maxZoom, Math.max(options.minZoom, to.zoom ?? zoomOf())) + ZOOM_SHIFT
        const target = map.unproject(map.project([center.lat, center.lng], zoom).subtract(shift()), zoom)
        const duration = (to.duration ?? 500) / 1000
        if (!animate || duration <= 0) map.setView(target, zoom, { animate: false })
        else if (Math.abs(zoom - map.getZoom()) < 0.001) map.panTo(target, { animate: true, duration, easeLinearity: 0.25 })
        else map.flyTo(target, zoom, { duration })
    }

    map.on('movestart', () => { moving = true; emit('movestart') })
    map.on('move', () => emit('move'))
    map.on('moveend', () => { moving = false; zooming = false; emit('moveend') })
    map.on('zoomstart', () => { zooming = true })
    map.on('zoomend', () => { zooming = false; restyle() })
    map.on('resize', () => emit('resize'))
    // MapLibre tells the person's own moves by their DOM event.
    const byHand = (originalEvent: unknown) => emit('movestart', { originalEvent })
    map.on('dragstart', e => { byHand(e); emit('dragstart') })
    const onWheel = (e: WheelEvent) => byHand(e)
    const onTouch = (e: TouchEvent) => { if (e.touches.length > 1) byHand(e) }
    container.addEventListener('wheel', onWheel, { passive: true })
    container.addEventListener('touchstart', onTouch, { passive: true })
    map.on('dblclick', byHand)
    map.on('click', () => options.onHit(null))
    const resizes = new ResizeObserver(() => map.invalidateSize({ pan: false }))
    resizes.observe(container)

    // ===== What is drawn =====
    let dark = false
    let label: string | null = null
    const routes = L.layerGroup().addTo(map)
    const closureLines = L.layerGroup().addTo(map)
    const user = L.layerGroup().addTo(map)
    /** Lines whose width goes with the zoom. */
    const widths = new Map<L.Polyline, number>()
    const widthAt = (width: number) => width * interpolate([[10, 0.3], [14, 1], [18, 1.5]], zoomOf())

    function line(group: L.LayerGroup, feature: GeoJSON.Feature, width: number, style: L.PolylineOptions) {
        const path = (feature.geometry as GeoJSON.LineString).coordinates.map(([lng, lat]) => [lat, lng] as [number, number])
        const drawn = L.polyline(path, { interactive: false, ...style, weight: widthAt(width) }).addTo(group)
        widths.set(drawn, width)
    }
    function clear(group: L.LayerGroup) {
        group.eachLayer(layer => widths.delete(layer as L.Polyline))
        group.clearLayers()
    }

    /** Size of the icons for the zoom, and of the lines. Icons read it from the container. */
    function restyle() {
        const zoom = zoomOf()
        container.style.setProperty('--stop-size', String(interpolate([[11, 0.5], [13, 0.7], [15, 1], [17, 1.15]], zoom)))
        container.style.setProperty('--vehicle-size', String(interpolate([[11, 0.5], [13, 0.65], [15, 0.85], [17, 1]], zoom)))
        container.classList.toggle('flat-map-far', zoom < 14)
        for (const [drawn, width] of widths) drawn.setStyle({ weight: widthAt(width) })
    }

    let lastRoutes: GeoJSON.FeatureCollection | null = null
    function drawRoutes(data: GeoJSON.FeatureCollection) {
        lastRoutes = data
        clear(routes)
        const buses = data.features.filter(f => f.properties?.kind === 'bus')
        for (const f of data.features) {
            if (f.properties?.kind === 'walk') line(routes, f, 3, { color: dark ? '#d1d5db' : '#374151', dashArray: '1 7', opacity: 0.8 })
        }
        for (const f of buses) line(routes, f, f.properties!.width + 3, { color: dark ? '#111827' : '#ffffff', opacity: f.properties!.opacity * 0.85 })
        for (const f of buses) line(routes, f, f.properties!.width, { color: f.properties!.color, opacity: f.properties!.opacity })
    }

    /** Icons by id: only those that changed are drawn again; the rest just move. */
    function iconLayer(kind: 'stop' | 'vehicle' | 'closure', pane: string, draw: (p: Record<string, any>) => HTMLElement[]) {
        const markers = new Map<string, { marker: L.Marker, key: string }>()
        return (features: GeoJSON.Feature[]) => {
            const seen = new Set<string>()
            for (const f of features) {
                const p = f.properties as Record<string, any> & { id: string, state: MarkerState }
                const [lng, lat] = (f.geometry as GeoJSON.Point).coordinates as [number, number]
                seen.add(p.id)
                const key = JSON.stringify(p) + (p.state === 'chosen' ? label : '')
                const known = markers.get(p.id)
                if (known?.key === key) {
                    known.marker.setLatLng([lat, lng])
                    continue
                }
                known?.marker.remove()
                const html = document.createElement('div')
                html.append(...draw(p))
                const marker = L.marker([lat, lng], {
                    icon: L.divIcon({ className: `flat-map-icon flat-map-${kind} is-${p.state}`, html, iconSize: [0, 0] }),
                    pane: p.state === 'chosen' ? 'chosen' : kind === 'stop' && p.state === 'dimmed' ? 'quiet' : pane,
                    opacity: OPACITY[p.state] ?? 1,
                    zIndexOffset: p.state === 'highlighted' ? 10_000 : 0,
                    // Hundreds of tab stops nobody could tell apart: the lists are the accessible way.
                    keyboard: false,
                }).addTo(map)
                marker.on('click', () => options.onHit({ kind, id: p.id }))
                markers.set(p.id, { marker, key })
            }
            for (const [id, { marker }] of markers) {
                if (seen.has(id)) continue
                marker.remove()
                markers.delete(id)
            }
        }
    }

    const drawStops = iconLayer('stop', 'stops', p => [imageElement(pictureOf(p.icon, () => drawStopIcon(p.icon.split(':')[1].split(',').filter(Boolean))))])
    const drawVehicles = iconLayer('vehicle', 'vehicles', (p) => {
        const parts = [imageElement(pictureOf(p.icon, () => drawVehicleIcon(p.lineId, p.ghost)))]
        if (p.bearing) {
            const arrow = imageElement(pictureOf(p.arrow, () => drawArrowIcon(p.lineId)), undefined, p.bearing)
            arrow.className = 'flat-map-arrow'
            parts.unshift(arrow)
        }
        if (p.state === 'chosen' && label) {
            const text = label
            parts.push(imageElement(pictureOf(`label:${text}`, () => drawLabelIcon(text)), 46))
        }
        return parts
    })
    const drawClosures = iconLayer('closure', 'closures', () => [imageElement(pictureOf('closure', () => drawClosureIcon()))])

    const draw: Record<string, (data: GeoJSON.FeatureCollection) => void> = {
        [BUS_SOURCES.routes]: drawRoutes,
        [BUS_SOURCES.stops]: data => drawStops(data.features),
        [BUS_SOURCES.vehicles]: data => drawVehicles(data.features),
        [BUS_SOURCES.closures]: (data) => {
            clear(closureLines)
            for (const f of data.features) {
                if (f.geometry.type !== 'LineString') continue
                line(closureLines, f, 6, { color: '#dc2626', lineCap: 'butt' })
                line(closureLines, f, 4, { color: '#ffffff', lineCap: 'butt', dashArray: '5 5' })
            }
            drawClosures(data.features.filter(f => f.geometry.type === 'Point'))
        },
        [BUS_SOURCES.user]: (data) => {
            user.clearLayers()
            for (const f of data.features) {
                const [lng, lat] = (f.geometry as GeoJSON.Point).coordinates as [number, number]
                L.circleMarker([lat, lng], { radius: 16, stroke: false, fillColor: '#3B82F6', fillOpacity: 0.18, interactive: false }).addTo(user)
                L.circleMarker([lat, lng], { radius: 7, color: '#ffffff', weight: 2.5, fillColor: '#3B82F6', fillOpacity: 1, interactive: false }).addTo(user)
            }
        },
    }
    restyle()

    const standIn = {
        getContainer: () => container,
        getCanvas: () => container,
        getZoom: zoomOf,
        getCenter: centerOf,
        getPadding: () => ({ ...padding }),
        getBearing: () => 0,
        getPitch: () => 0,
        isMoving: () => moving,
        isZooming: () => zooming,
        isRotating: () => false,
        project(at: [number, number] | { lng: number, lat: number }) {
            const { x, y } = map.latLngToContainerPoint(Array.isArray(at) ? [at[1], at[0]] : [at.lat, at.lng])
            return { x, y }
        },
        get transform() { return { width: container.clientWidth, height: container.clientHeight } },
        resize: () => map.invalidateSize({ pan: false }),
        jumpTo: (to: CameraOptions) => moveTo(to, false),
        easeTo: (to: CameraOptions) => moveTo(to, true),
        flyTo: (to: CameraOptions) => moveTo(to, true),
        setPadding: (to: Insets) => moveTo({ padding: to }, false),
        getSource: (id: string) => draw[id] && { setData: draw[id] },
        on(type: string, listener: (e: any) => void) {
            if (!listeners.has(type)) listeners.set(type, new Set())
            listeners.get(type)!.add(listener)
        },
        off: (type: string, listener: (e: any) => void) => { listeners.get(type)?.delete(listener) },
    }

    return {
        map: standIn as unknown as MlMap,
        setDark(value) {
            dark = value
            container.classList.toggle('flat-map-dark', dark)
            if (lastRoutes) drawRoutes(lastRoutes)
        },
        setCredits(shown) {
            if (shown) credits.addTo(map)
            else credits.remove()
        },
        setLabel(text) { label = text },
        remove() {
            resizes.disconnect()
            container.removeEventListener('wheel', onWheel)
            container.removeEventListener('touchstart', onTouch)
            listeners.clear()
            map.remove()
        },
    }
}
