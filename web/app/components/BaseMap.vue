<script setup lang="ts">
import { MglMap, MglAttributionControl, useMap } from '@indoorequal/vue-maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import type { Map as MlMap, MapMouseEvent } from 'maplibre-gl'
import type { BusStop, BusVehicle, BusLine } from '~/types/bus'
import type { MapPositionEvent } from '~/stores/map'
import { getLineColor } from '~/utils/bus'
import { clampPadding, computeCamera, type Insets } from '~/utils/mapCamera'
import {
  handleMissingImage, installBusLayers, pickFeature, routesCollection, setRouteTheme, setSourceData,
  stopsCollection, userCollection, vehiclesCollection, BUS_LAYERS, BUS_SOURCES,
  type MarkerState, type PlacedVehicle,
} from '~/utils/mapLayers'

// ===== Map Configuration =====
const MAP_CONFIG = {
  maxZoom: 18,
  minZoom: 10, // Allow zooming out enough to frame the longest lines
  defaultCenter: [-5.6635, 40.9701] as [number, number],
}
const MAP_KEY = 'busMapKey'
/** Room between framed points and the edge of the page's map window (icons are ~30 px wide). */
const WINDOW_MARGIN = 28
const FULLSCREEN_MARGIN = 20
/** The window's zoom and fullscreen buttons sit along its bottom edge: keep points above them. */
const CONTROLS_BAND = 44

const props = withDefaults(defineProps<{
  center?: [number, number]
  zoom?: number
  interactive?: boolean
  showControls?: boolean
  stops?: BusStop[]
  vehicles?: BusVehicle[]
  highlightStopId?: string | null
  highlightLineId?: string | null
  highlightVehicleId?: string | null
  showUserLocation?: boolean
  padding?: { top: number; bottom: number; left: number; right: number }
}>(), {
  center: () => [-5.6635, 40.9701],
  zoom: 14,
  interactive: true,
  showControls: true,
  showUserLocation: true,
  padding: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
})

const emit = defineEmits<{
  stopClick: [stop: BusStop]
  vehicleClick: [vehicle: BusVehicle]
  mapReady: [map: MlMap]
}>()

const colorMode = useColorMode()
const geolocation = useGeolocation()
const mapStore = useMapStore()
const router = useRouter()
const localePath = useLocalePath()
const { locale } = useI18n()
const { trackClick } = useAnalytics()
const lifecycle = useAppLifecycle()

const LIGHT_STYLE = 'https://tiles.openfreemap.org/styles/bright'
const DARK_STYLE = 'https://tiles.openfreemap.org/styles/dark'
const isDark = computed(() => colorMode.value === 'dark')
const mapStyle = computed(() => isDark.value ? DARK_STYLE : LIGHT_STYLE)

// The camera is driven by position events; these only seed the first frame.
const initialCenter = props.center
const initialZoom = props.zoom

const mapInstance = useMap(MAP_KEY)

// Get lines to display names in the card
const { data: allLines } = await useBusLines() as { data: Ref<BusLine[]> }

// ===== Marker States =====
function getStopState(stop: BusStop): MarkerState {
  if (mapStore.selectedRoute && mapStore.selectedRoute.segments) {
    const isRouteStop = mapStore.selectedRoute.segments.some((s: any) => s.from?.id === stop.id || s.to?.id === stop.id)
    return isRouteStop ? 'highlighted' : 'dimmed'
  }
  if (mapStore.highlightStopId) {
    return stop.id === mapStore.highlightStopId ? 'highlighted' : 'dimmed'
  }
  if (mapStore.highlightLineId) {
    return stop.lines?.includes(mapStore.highlightLineId) ? 'highlighted' : 'dimmed'
  }
  if (mapStore.selectedVehicle?.lineId) {
    return stop.lines?.includes(mapStore.selectedVehicle.lineId) ? 'highlighted' : 'dimmed'
  }
  return 'normal'
}

function getVehicleState(vehicle: BusVehicle): MarkerState {
  if (mapStore.selectedRoute && mapStore.selectedRoute.segments) {
    const isRouteLine = mapStore.selectedRoute.segments.some((s: any) => s.lineId === vehicle.lineId)
    return isRouteLine ? 'highlighted' : 'dimmed'
  }
  if (mapStore.selectedVehicle) {
    return vehicle.id === mapStore.selectedVehicle.id ? 'highlighted' : 'dimmed'
  }
  if (mapStore.highlightLineId) {
    return vehicle.lineId === mapStore.highlightLineId ? 'highlighted' : 'dimmed'
  }
  return 'normal'
}

// ===== Vehicle Staleness =====
// One app-wide clock (paused while the page is hidden) instead of a timer per map.
const nowMs = lifecycle.now
// Positions older than this are not drawn: a bus shown where it was a while ago is a lie.
const VEHICLES_STALE_MS = 30_000
const VEHICLE_MAX_AGE_MS = 2 * 60_000
const selectedVehicleAge = computed(() => mapStore.selectedVehicle?.timestamp ? nowMs.value - mapStore.selectedVehicle.timestamp : 0)
const isSelectedVehicleStale = computed(() => selectedVehicleAge.value > VEHICLES_STALE_MS)
const lastUpdateFormatted = computed(() => {
  if (!mapStore.selectedVehicle?.timestamp) return ''
  const date = new Date(mapStore.selectedVehicle.timestamp)
  return date.toLocaleTimeString(locale.value, { hour: '2-digit', minute: '2-digit', second: '2-digit' })
})

const vehiclesAreFresh = computed(() => {
  const receivedAt = mapStore.vehiclesReceivedAt
  return receivedAt !== null && nowMs.value - receivedAt < VEHICLES_STALE_MS
})

// Re-evaluated every second (the age check), but it keeps the same array while the set of buses
// is unchanged, so the map layer is rewritten only when positions or membership change.
let lastActiveVehicles: BusVehicle[] = []
const activeVehicles = computed(() => {
  let next: BusVehicle[] = []
  if (props.vehicles && vehiclesAreFresh.value) {
    const current = nowMs.value
    next = props.vehicles.filter(v => !v.timestamp || current - v.timestamp <= VEHICLE_MAX_AGE_MS)
  }
  const same = next.length === lastActiveVehicles.length && next.every((v, i) => v === lastActiveVehicles[i])
  if (!same) lastActiveVehicles = next
  return lastActiveVehicles
})

const formattedLineName = computed(() => {
  const name = mapStore.selectedVehicle?.lineName || (mapStore.selectedVehicle?.lineId ? `Línea ${mapStore.selectedVehicle.lineId}` : '')
  if (!name) return ''
  return name.replace(/ - /g, ' - <wbr>')
})

// ===== Selected Stop Card Data =====
const selectedStopData = computed(() => {
  if (!mapStore.highlightStopId || !props.stops) return null
  if (!mapStore.isFullscreen) return null
  return props.stops.find(s => s.id === mapStore.highlightStopId)
})

// Same live source as the stop page: refreshed while shown, never a one-off fetch left to age.
const { view: selectedStopArrivals } = useStopArrivals(() => selectedStopData.value?.id)

function getNextArrivalMinutes(lineId: string): number | null {
  const next = selectedStopArrivals.value.arrivals.find(a => a.lineId === lineId)
  return next && next.minutes <= 30 ? next.minutes : null
}

// ===== Layers =====
// Stops, buses, the user and route lines are MapLibre layers (see utils/mapLayers.ts): drawn by
// the GPU with the map, in a fixed order that keeps stops above buses.
let layersReady = false

function currentMap(): MlMap | null {
  return (mapInstance.map as MlMap | undefined) ?? null
}

const stopsData = computed(() => stopsCollection(props.stops ?? [], getStopState))
const userLocation = computed(() => props.showUserLocation ? geolocation.userLocation.value : null)
const userData = computed(() => userCollection(userLocation.value))
const routesData = computed(() => routesCollection(mapStore.selectedRoute, mapStore.linesToDraw))

watch(stopsData, data => { const m = currentMap(); if (m && layersReady) setSourceData(m, BUS_SOURCES.stops, data) })
watch(userData, data => { const m = currentMap(); if (m && layersReady) setSourceData(m, BUS_SOURCES.user, data) })
watch(routesData, data => { const m = currentMap(); if (m && layersReady) setSourceData(m, BUS_SOURCES.routes, data) })
watch(isDark, dark => { const m = currentMap(); if (m && layersReady) setRouteTheme(m, dark) })

// Buses glide to each new position instead of jumping (positions arrive every 3 s). One loop for
// all of them, and only while something visible is moving. Every write re-tiles the source in
// MapLibre's worker, so it is capped at ~12 writes a second (a bus moves a few pixels per
// update) and paused while the map itself moves; buses off screen or moving less than a pixel
// are placed directly.
const VEHICLE_GLIDE_MS = 2500
const GLIDE_MIN_PX = 1
/** Time between writes: about one per pixel the fastest bus on screen moves, 80–800 ms. */
let glideWriteMs = 80
const glides = new Map<string, { fromLng: number, fromLat: number, toLng: number, toLat: number, start: number }>()
let glideFrame: number | null = null
let lastGlideWrite = 0

function placedVehicles(at: number): PlacedVehicle[] {
  return activeVehicles.value.map((vehicle) => {
    const g = glides.get(vehicle.id)
    if (!g) return { vehicle, lng: vehicle.longitude, lat: vehicle.latitude }
    const t = Math.min(1, (at - g.start) / VEHICLE_GLIDE_MS)
    const ease = 1 - Math.pow(1 - t, 3)
    return { vehicle, lng: g.fromLng + (g.toLng - g.fromLng) * ease, lat: g.fromLat + (g.toLat - g.fromLat) * ease }
  })
}

function writeVehicles(at = performance.now()) {
  const m = currentMap()
  if (!m || !layersReady) return
  setSourceData(m, BUS_SOURCES.vehicles, vehiclesCollection(placedVehicles(at), getVehicleState))
}

/**
 * How many pixels a bus moves on screen, or 0 when it is not worth animating (off screen, or
 * less than a pixel).
 */
function glidePixels(fromLng: number, fromLat: number, toLng: number, toLat: number): number {
  const m = currentMap()
  if (!m) return 0
  const a = m.project([fromLng, fromLat])
  const b = m.project([toLng, toLat])
  const px = Math.hypot(b.x - a.x, b.y - a.y)
  if (px < GLIDE_MIN_PX) return 0
  const c = m.getContainer()
  const pad = 60
  const onScreen = (p: { x: number, y: number }) => p.x > -pad && p.y > -pad && p.x < c.clientWidth + pad && p.y < c.clientHeight + pad
  return onScreen(a) || onScreen(b) ? px : 0
}

function glideLoop(at: number) {
  glideFrame = null
  let moving = false
  for (const g of glides.values()) if (at - g.start < VEHICLE_GLIDE_MS) { moving = true; break }
  const m = currentMap()
  const mapMoving = !!m && m.isMoving()
  if ((at - lastGlideWrite >= glideWriteMs && !mapMoving) || !moving) {
    lastGlideWrite = at
    writeVehicles(at)
  }
  if (moving) glideFrame = requestAnimationFrame(glideLoop)
}

watch(activeVehicles, (list) => {
  const at = performance.now()
  const seen = new Set<string>()
  let fastestPx = 0
  for (const v of list) {
    seen.add(v.id)
    const g = glides.get(v.id)
    if (!g) {
      glides.set(v.id, { fromLng: v.longitude, fromLat: v.latitude, toLng: v.longitude, toLat: v.latitude, start: at - VEHICLE_GLIDE_MS })
      continue
    }
    if (g.toLng === v.longitude && g.toLat === v.latitude) continue
    // Start from wherever the bus is drawn right now, so a new position mid-glide does not jump.
    const t = Math.min(1, (at - g.start) / VEHICLE_GLIDE_MS)
    const ease = 1 - Math.pow(1 - t, 3)
    const fromLng = g.fromLng + (g.toLng - g.fromLng) * ease
    const fromLat = g.fromLat + (g.toLat - g.fromLat) * ease
    // A jump of more than ~1 km is a different trip or a GPS glitch: place it, do not slide it.
    const far = Math.abs(v.longitude - fromLng) > 0.012 || Math.abs(v.latitude - fromLat) > 0.009
    const px = far ? 0 : glidePixels(fromLng, fromLat, v.longitude, v.latitude)
    fastestPx = Math.max(fastestPx, px)
    glides.set(v.id, px === 0
      ? { fromLng: v.longitude, fromLat: v.latitude, toLng: v.longitude, toLat: v.latitude, start: at - VEHICLE_GLIDE_MS }
      : { fromLng, fromLat, toLng: v.longitude, toLat: v.latitude, start: at })
  }
  for (const id of glides.keys()) if (!seen.has(id)) glides.delete(id)
  glideWriteMs = fastestPx > 0 ? Math.min(800, Math.max(80, VEHICLE_GLIDE_MS / fastestPx)) : 80
  writeVehicles(at)
  lastGlideWrite = at
  const gliding = [...glides.values()].some(g => at - g.start < VEHICLE_GLIDE_MS)
  if (gliding && glideFrame === null) glideFrame = requestAnimationFrame(glideLoop)
})

// Highlight changes restyle the buses right away, without waiting for the next position.
watch(() => [mapStore.selectedVehicle?.id, mapStore.highlightLineId, mapStore.selectedRoute], () => writeVehicles())

function installLayers(m: MlMap) {
  installBusLayers(m, { dark: isDark.value })
  layersReady = true
  setSourceData(m, BUS_SOURCES.stops, stopsData.value)
  setSourceData(m, BUS_SOURCES.user, userData.value)
  setSourceData(m, BUS_SOURCES.routes, routesData.value)
  writeVehicles()
}

onBeforeUnmount(() => {
  if (glideFrame !== null) cancelAnimationFrame(glideFrame)
})

// ===== Camera =====
// A position event is an intention ("show this stop", "show this line"), kept after it has been
// applied: when the window it was framed for changes — rotation, a panel opening, coming back to
// the tab, a map that measured 0 px the first time — it is framed again, unless the person has
// moved the map themselves since. See utils/mapCamera.ts for why the camera is computed here.
let currentIntent: MapPositionEvent | null = null
let pendingIntent: MapPositionEvent | null = null
let userMoved = false
/** A camera animation this component started (fly/ease to an intention) is still running. */
let ownMotion = false
const lastCamera = shallowRef<{ center: [number, number], zoom: number, padding: Insets } | null>(null)

/** Whether the window stays put while the page scrolls (it, or an ancestor, is sticky or fixed). */
function isPinned(el: HTMLElement): boolean {
  for (let node: HTMLElement | null = el; node && node !== document.body; node = node.parentElement) {
    const position = getComputedStyle(node).position
    if (position === 'sticky' || position === 'fixed') return true
  }
  return false
}

/**
 * The page's window onto the map, as insets from the canvas edges. The map behind the page stays
 * fixed while the page scrolls: a window that scrolls with the page is measured where it sits
 * with the page scrolled to the top, so framing does not depend on how far the person scrolled
 * (the cards simply slide over the still map).
 */
function measureWindow(m: MlMap): { window: Insets, margin: number } | null {
  const container = m.getContainer().getBoundingClientRect()
  const exitRect = mapStore.isExitingFullscreen ? mapStore.fullscreenExitRect : null
  if (exitRect) {
    // Measured before entering fullscreen, with the page scrolled by `scrollY`; framed, like any
    // window, where it sits with the page at the top (unless it is pinned).
    const previewEl = mapStore.activeMapPreviewElement
    const top = exitRect.top + (previewEl && isPinned(previewEl) ? 0 : exitRect.scrollY)
    return {
      window: {
        top: top - container.top,
        left: exitRect.left - container.left,
        right: container.right - (exitRect.left + exitRect.width),
        bottom: container.bottom - (top + exitRect.height) + CONTROLS_BAND,
      },
      margin: WINDOW_MARGIN,
    }
  }
  if (mapStore.isFullscreen) return { window: { top: 0, right: 0, bottom: CONTROLS_BAND, left: 0 }, margin: FULLSCREEN_MARGIN }
  const el = mapStore.activeMapPreviewElement ?? document.getElementById('mapPreviewContainer')
  if (!el) return { window: { top: 0, right: 0, bottom: 0, left: 0 }, margin: WINDOW_MARGIN }
  const r = el.getBoundingClientRect()
  if (r.width < 2 || r.height < 2) return null
  const scrolled = isPinned(el) ? 0 : window.scrollY
  return {
    window: {
      top: r.top + scrolled - container.top,
      left: r.left - container.left,
      right: container.right - r.right,
      bottom: container.bottom - r.bottom - scrolled + CONTROLS_BAND,
    },
    margin: WINDOW_MARGIN,
  }
}

function extraMargin(padding: MapPositionEvent['padding'] | number | undefined): number {
  if (typeof padding === 'number') return padding
  if (!padding) return 0
  return Math.max(padding.top ?? 0, padding.bottom ?? 0, padding.left ?? 0, padding.right ?? 0)
}

function prefersReducedMotion() {
  return !mapStore.forceAnimations && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
}

function applyIntent(intent: MapPositionEvent, how: 'fly' | 'ease' | 'jump', reframe = false, duration = 350) {
  const m = currentMap()
  if (!m) { pendingIntent = intent; return }
  const container = m.getContainer()
  const width = container.clientWidth
  const height = container.clientHeight
  const measured = width > 0 && height > 0 ? measureWindow(m) : null
  if (!measured) { pendingIntent = intent; return }
  // MapLibre notices container size changes through its own observer, a frame later.
  const tr = (m as any).transform as { width: number, height: number }
  if (tr.width !== width || tr.height !== height) m.resize()

  const camera = computeCamera({
    points: intent.points,
    width,
    height,
    window: measured.window,
    margin: measured.margin + extraMargin(intent.padding as any),
    bearing: intent.bearing ?? m.getBearing(),
    zoom: intent.zoom,
    maxZoom: 17,
    minZoom: MAP_CONFIG.minZoom,
  })
  if (!camera) { pendingIntent = intent; return }

  // Re-framing the same intention for a window that did not really change: nothing to do (an
  // ease to the same camera still restarts the motion and reads as a hitch).
  const previous = lastCamera.value
  if (reframe && currentIntent === intent && previous && sameCamera(m, previous, camera)) {
    pendingIntent = null
    return
  }

  pendingIntent = null
  currentIntent = intent
  userMoved = false
  lastCamera.value = { center: camera.center, zoom: camera.zoom, padding: camera.padding }
  const options = {
    center: camera.center,
    zoom: camera.zoom,
    bearing: camera.bearing,
    pitch: intent.pitch ?? m.getPitch(),
    padding: camera.padding,
  }
  if (how === 'jump' || intent.animate === false || prefersReducedMotion()) {
    m.jumpTo(options)
    return
  }
  ownMotion = true
  if (how === 'ease') m.easeTo({ ...options, duration })
  else m.flyTo({ ...options, duration: 800, essential: mapStore.forceAnimations })
}

/** Same camera to the eye: centre within a pixel, zoom within a hair, same padding. */
function sameCamera(m: MlMap, a: { center: [number, number], zoom: number, padding: Insets }, b: { center: [number, number], zoom: number, padding: Insets }) {
  if (Math.abs(a.zoom - b.zoom) > 0.01) return false
  if (a.padding.top !== b.padding.top || a.padding.bottom !== b.padding.bottom
    || a.padding.left !== b.padding.left || a.padding.right !== b.padding.right) return false
  const pa = m.project(a.center)
  const pb = m.project(b.center)
  return Math.hypot(pa.x - pb.x, pa.y - pb.y) < 1
}

/** Keep the camera's centre in the window when it changed and the user has moved the map. */
function followWindow(animate = true) {
  const m = currentMap()
  if (!m || mapStore.isTransitioning || m.isMoving()) return
  const container = m.getContainer()
  // A hidden map (0 px) has no window to follow; MapLibre would get negative insets and throw.
  if (!container.clientWidth || !container.clientHeight) return
  const measured = measureWindow(m)
  if (!measured) return
  const padding = clampPadding(measured.window, measured.margin, container.clientWidth, container.clientHeight)
  const current = m.getPadding()
  if (padding.top === current.top && padding.bottom === current.bottom && padding.left === current.left && padding.right === current.right) return
  if (animate && !prefersReducedMotion()) m.easeTo({ padding, duration: 300 })
  else m.setPadding(padding)
}

let reframeTimer: ReturnType<typeof setTimeout> | null = null
let reframeHow: 'ease' | 'jump' | null = null
/**
 * Re-frame after the window changed. Requests coalesce, and a gentle one wins: a resize asking for
 * a jump must not turn a pending ease (fullscreen toggle, page layout settling) into a snap. A
 * re-frame never cuts into a flight this component started (tapping a stop flies there while the
 * page around the map is still changing): it waits for the flight to land, and then only moves
 * if the window really changed.
 */
function scheduleReframe(how: 'ease' | 'jump', delay = 120) {
  if (reframeTimer) clearTimeout(reframeTimer)
  reframeHow = reframeHow === 'ease' || how === 'ease' ? 'ease' : 'jump'
  reframeTimer = setTimeout(() => {
    reframeTimer = null
    if (mapStore.isTransitioning || settleTimer || performance.now() < settleUntil) return scheduleReframe(reframeHow ?? how, 200)
    const m = currentMap()
    if (m && ownMotion && m.isMoving()) return scheduleReframe(reframeHow ?? how, 200)
    const mode = reframeHow ?? how
    reframeHow = null
    if (pendingIntent) return applyIntent(pendingIntent, mode, true)
    if (currentIntent && !userMoved) return applyIntent(currentIntent, mode, true)
    followWindow()
  }, delay)
}

/**
 * Leaving fullscreen without the button's animation (a stop's "see arrivals" opens its page) lets
 * the layout animate the page back in for 500 ms (header, padding, fade): a window measured then
 * is still moving, and framing for it meant a second, correcting move once it settled. Until then
 * the intention waits; the camera already shows the stop, so the wait does not read as lag.
 */
const LAYOUT_SETTLE_MS = 520
let settleUntil = 0
let settleTimer: ReturnType<typeof setTimeout> | null = null
watch(() => mapStore.isFullscreen, (fullscreen, was) => {
  if (!fullscreen && was && !mapStore.isTransitioning) settleUntil = performance.now() + LAYOUT_SETTLE_MS
}, { flush: 'sync' }) // sync: the button's own exit clears isTransitioning right after

/** Calls `done` once the window has stopped moving for two frames in a row (or after `maxMs`). */
function whenWindowStill(done: () => void, maxMs = 700) {
  const started = performance.now()
  let last = ''
  let still = 0
  const tick = () => {
    const m = currentMap()
    const measured = m ? measureWindow(m) : null
    const key = measured ? Object.values(measured.window).map(v => Math.round(v)).join(',') : ''
    still = key && key === last ? still + 1 : 0
    last = key
    if (still >= 2 || performance.now() - started > maxMs) return done()
    requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
}

watch(() => mapStore.positionEvent, (event) => {
  if (!event) return
  const wait = settleUntil - performance.now()
  if (wait > 0) {
    pendingIntent = event
    if (settleTimer) clearTimeout(settleTimer)
    settleTimer = setTimeout(() => whenWindowStill(() => {
      settleTimer = null
      if (pendingIntent === event) applyIntent(event, 'fly')
    }), wait)
    return
  }
  applyIntent(event, 'fly')
})

// The page's window changed size or place (panel opened, page layout settled, rotation).
watch(() => mapStore.windowLayoutVersion, () => scheduleReframe('ease'))
watch(() => mapStore.isFullscreen, () => scheduleReframe('ease', 60))
/**
 * The fullscreen button animates the window for 500 ms; the camera moves with it, to the window it
 * is heading for, so nothing is left to move once the animation ends.
 */
const TRANSITION_MS = 500
watch(() => mapStore.isTransitioning, (transitioning) => {
  if (!transitioning) return
  const m = currentMap()
  if (!m || !m.getContainer().clientWidth || !m.getContainer().clientHeight) return
  if (currentIntent && !userMoved) return applyIntent(currentIntent, 'ease', false, TRANSITION_MS)
  const measured = measureWindow(m)
  if (!measured) return
  const container = m.getContainer()
  const padding = clampPadding(measured.window, measured.margin, container.clientWidth, container.clientHeight)
  ownMotion = true
  m.easeTo({ padding, duration: TRANSITION_MS })
}, { flush: 'post' })
watch(() => mapStore.userCameraVersion, () => { userMoved = true })
lifecycle.onResume(() => scheduleReframe('jump', 0))

// The page scrolling does not move the map: it stays fixed behind the page (see measureWindow).
onBeforeUnmount(() => {
  if (reframeTimer) clearTimeout(reframeTimer)
  if (settleTimer) clearTimeout(settleTimer)
})

// ===== Vehicle Following =====
watch(
  () => mapStore.selectedVehicle,
  (vehicle, oldVehicle) => {
    if (!vehicle) return
    const m = currentMap()
    if (!m) return
    if (oldVehicle && vehicle.id === oldVehicle.id
      && (vehicle.longitude !== oldVehicle.longitude || vehicle.latitude !== oldVehicle.latitude)) {
      // Same bus moved: follow it, and remember where it is for any later re-framing.
      if (currentIntent?.type === 'vehicle') currentIntent = { ...currentIntent, points: [{ lng: vehicle.longitude, lat: vehicle.latitude }] }
      if (!userMoved) m.easeTo({ center: [vehicle.longitude, vehicle.latitude], duration: 2500, essential: true })
    }
  },
)

// ===== Map Events =====
/**
 * Bound through the component, which attaches it as soon as the map exists: attached on `load`,
 * it came after the first tiles had already asked for the style's missing POI icons, and each one
 * logged a warning.
 */
function onStyleImageMissing(e: { map: MlMap, event: { id: string } }) {
  handleMissingImage(e.map, e.event.id)
}

function onMapLoad() {
  const m = currentMap()
  if (!m) return

  mapStore.mapInstance = markRaw(m)
  emit('mapReady', m)
  // Read by the headless checks in tests/e2e (framing, layer order). Harmless: the same map is
  // reachable from the devtools anyway.
  ;(window as any).__busMap = m

  // 3D buildings cost GPU time and add nothing to a bus map.
  for (const layer of m.getStyle()?.layers ?? []) {
    if (layer.type === 'fill-extrusion') m.setLayoutProperty(layer.id, 'visibility', 'none')
  }

  installLayers(m)
  // Switching light/dark replaces the style and with it every source and layer we added.
  m.on('styledata', () => {
    if (!m.getLayer(BUS_LAYERS.stops)) installLayers(m)
  })

  m.on('click', onMapClick)
  for (const layer of [BUS_LAYERS.stops, BUS_LAYERS.vehicles]) {
    m.on('mouseenter', layer, () => { m.getCanvas().style.cursor = 'pointer' })
    m.on('mouseleave', layer, () => { m.getCanvas().style.cursor = '' })
  }

  m.on('movestart', (e: { originalEvent?: Event }) => {
    // Only gestures carry the DOM event; camera moves started by code do not.
    if (e.originalEvent) userMoved = true
  })
  m.on('moveend', () => {
    const c = m.getCenter()
    mapStore.center = [c.lng, c.lat]
    mapStore.zoom = m.getZoom()
    mapStore.rotation = m.getBearing()
    mapStore.pitch = m.getPitch()
    ownMotion = false
  })
  m.on('rotate', () => { mapStore.rotation = m.getBearing() })
  m.on('pitch', () => { mapStore.pitch = m.getPitch() })
  m.on('dragstart', () => {
    if (mapStore.selectedVehicle) mapStore.clearHighlight()
  })
  // Rotation, window resize (the mobile address bar showing or hiding), a container that measured
  // 0 at first. Only that last one jumps: easing hides the address bar's small size changes.
  let lastSize = { width: m.getContainer().clientWidth, height: m.getContainer().clientHeight }
  m.on('resize', () => {
    const size = { width: m.getContainer().clientWidth, height: m.getContainer().clientHeight }
    const wasHidden = lastSize.width < 2 || lastSize.height < 2
    lastSize = size
    scheduleReframe(wasHidden ? 'jump' : 'ease')
  })

  if (pendingIntent) applyIntent(pendingIntent, 'jump')
  else if (mapStore.positionEvent) applyIntent(mapStore.positionEvent, 'jump')
  else followWindow(false)
}

function onMapClick(e: MapMouseEvent) {
  const m = currentMap()
  if (!m) return
  const hit = pickFeature(m, e.point)
  if (hit?.kind === 'stop') {
    const stop = props.stops?.find(s => s.id === hit.id)
    if (stop) {
      trackClick('map_click_stop_marker', { stopId: stop.id, stopName: stop.name, lines: stop.lines })
      handleStopClick(stop)
      return
    }
  }
  if (hit?.kind === 'vehicle') {
    const vehicle = activeVehicles.value.find(v => v.id === hit.id)
    if (vehicle) {
      trackClick('map_click_vehicle_marker', { vehicleId: vehicle.id, lineId: vehicle.lineId, destination: vehicle.destination })
      handleVehicleClick(vehicle)
      return
    }
  }
  if (mapStore.highlightStopId) mapStore.clearHighlight()
}

// ===== Stop/Vehicle Handlers =====
function handleStopClick(stop: BusStop) {
  if (mapStore.currentContext === 'route') {
    // In route mode, just set the highlight so the route page watcher catches it
    mapStore.highlightStopId = stop.id
    emit('stopClick', stop)
    return
  }

  if (!mapStore.isFullscreen) {
    mapStore.setFullscreen(true, true) // skip position update — focusOnStop handles it
  }
  // Clear any active line context so the stop takes full visual priority
  if (mapStore.highlightLineId) {
    mapStore.clearHighlight()
  }
  mapStore.focusOnStop(stop)
  emit('stopClick', stop)
}

function handleVehicleClick(vehicle: BusVehicle) {
  emit('vehicleClick', vehicle)
}

function goToStopDetails() {
  if (mapStore.highlightStopId) {
    mapStore.setFullscreen(false)
    router.push(localePath(`/stop/${mapStore.highlightStopId}`))
  }
}

function goToLineDetails(lineId: string) {
  mapStore.setFullscreen(false)
  mapStore.clearHighlight()
  router.push(localePath(`/line/${lineId}`))
}

function getLineInfo(lineId: string) {
  return allLines.value?.find(l => l.id === lineId)
}

defineExpose({
  mapInstance,
  lastCamera,
})
</script>

<template>
  <div class="h-dvh w-dvw">
    <MglMap
      :map-style="mapStyle"
      :center="initialCenter"
      :zoom="initialZoom"
      :max-zoom="MAP_CONFIG.maxZoom"
      :min-zoom="MAP_CONFIG.minZoom"
      :attribution-control="false"
      :render-world-copies="true"
      :map-key="MAP_KEY"
      width="100%"
      height="100%"
      @map:load="onMapLoad"
      @map:styleimagemissing="onStyleImageMissing"
    >
      <MglAttributionControl v-if="showControls && interactive" position="bottom-left" :compact="true" />
    </MglMap>

    <!-- Selected Stop Card Overlay -->
    <Teleport to="body">
      <Transition name="slide-up">
        <div
          v-if="selectedStopData"
          class="fixed bottom-4 left-4 right-4 z-[60] md:left-1/2 md:-translate-x-1/2 md:w-96 mb-10 md:mb-0"
        >
          <div class="glass-card py-4 px-4">
            <div class="flex items-start justify-between gap-3 mb-3">
              <div>
                <h3 class="font-bold text-lg text-gray-900 dark:text-white leading-tight">
                  {{ selectedStopData.name }}
                </h3>
                <p class="text-xs text-gray-500 mt-1">
                  {{ $t('map_card.stop_id', { id: selectedStopData.id }) }}
                </p>
              </div>
              <UButton
                color="neutral"
                variant="ghost"
                icon="i-lucide-x"
                size="xs"
                v-track-click="{ id: 'map_close_stop_card', data: { stopId: selectedStopData.id } }"
                @click="mapStore.clearHighlight()"
              />
            </div>

            <!-- Lines passing through -->
            <div v-if="selectedStopData.lines && selectedStopData.lines.length > 0" class="flex flex-wrap gap-2 mb-4">
              <div
                v-for="lineId in selectedStopData.lines"
                :key="lineId"
                class="flex items-center gap-1.5"
              >
                <div
                  class="w-5 h-5 rounded flex items-center justify-center text-xs font-bold text-white"
                  :class="getLineColor(lineId)"
                >
                  {{ lineId }}
                </div>
                <span
                  v-if="getNextArrivalMinutes(lineId) !== null"
                  class="text-[10px] text-gray-500 dark:text-gray-400 font-medium"
                >
                  {{ getNextArrivalMinutes(lineId) }} {{ $t('arrivals.minutes_short') }}
                </span>
              </div>
            </div>

            <!-- Actions Grid -->
            <div class="grid grid-cols-2 gap-2 mb-3" v-if="false">
              <UButton
                size="sm"
                color="primary"
                variant="soft"
                icon="i-lucide-map-pin"
                @click="() => {
                  mapStore.setRouteOrigin({ id: selectedStopData!.id, name: selectedStopData!.name, type: 'stop', lat: selectedStopData!.latitude!, lng: selectedStopData!.longitude! });
                  router.push('/route');
                  mapStore.setFullscreen(false);
                  mapStore.clearHighlight();
                }"
              >
                {{ $t('map_card.from_here') }}
              </UButton>
              <UButton
                size="sm"
                color="primary"
                variant="soft"
                icon="i-lucide-flag"
                @click="() => {
                    mapStore.setRouteDestination({ id: selectedStopData!.id, name: selectedStopData!.name, type: 'stop', lat: selectedStopData!.latitude!, lng: selectedStopData!.longitude! });
                    router.push('/route');
                    mapStore.setFullscreen(false);
                    mapStore.clearHighlight();
                }"
              >
                {{ $t('map_card.to_here') }}
              </UButton>
            </div>

            <UButton
              block
              color="neutral"
              variant="outline"
              icon="i-lucide-clock"
              v-track-click="{ id: 'map_go_to_stop_details', data: { stopId: selectedStopData.id, stopName: selectedStopData.name } }"
              @click="goToStopDetails"
            >
              {{ $t('map_card.view_arrival_times') }}
            </UButton>
          </div>
        </div>
      </Transition>
    </Teleport>

    <!-- Selected Vehicle Card Overlay -->
    <Teleport to="body">
      <Transition name="slide-up">
        <div
          v-if="mapStore.selectedVehicle && mapStore.isFullscreen"
          class="glass-card fixed bottom-6 left-4 right-4 z-[60] md:left-1/2 md:-translate-x-1/2 md:w-96  mb-10 md:mb-0 overflow-hidden"
        >
            <!-- Header colored strip with dynamic color -->
            <div class="h-2 w-full overflow-hidden" :class="getLineColor(mapStore.selectedVehicle.lineId)" />

            <div class="p-4">
              <div class="flex items-start justify-between gap-3 mb-3">
                <div class="flex items-center gap-3">
                  <div
                    class="w-12 h-12 rounded-xl flex items-center justify-center text-white shadow-md"
                    :class="getLineColor(mapStore.selectedVehicle.lineId)"
                  >
                    <span class="text-xl font-bold">{{ mapStore.selectedVehicle.lineId }}</span>
                  </div>
                  <div>
                    <h3 class="font-bold text-lg text-gray-900 dark:text-white leading-tight" v-html="formattedLineName">
                    </h3>
                    <p class="text-xs text-gray-500 mt-0.5 flex items-center gap-1">
                      <UIcon name="i-lucide-navigation" class="w-3 h-3" />
                      {{ mapStore.selectedVehicle.destination || $t('map_card.en_route') }}
                    </p>
                  </div>
                </div>
                <UButton
                  color="neutral"
                  variant="ghost"
                  icon="i-lucide-x"
                  size="xs"
                  v-track-click="{ id: 'map_close_vehicle_card', data: { vehicleId: mapStore.selectedVehicle.id } }"
                  @click="mapStore.clearHighlight()"
                />
              </div>

              <!-- Vehicle info -->
              <div class="flex items-center gap-2 mb-4 text-sm text-gray-500">
                <div class="flex items-center gap-1">
                  <UIcon name="i-lucide-bus" class="w-4 h-4 text-green-500" />
                  <span>{{ $t('map_card.following_vehicle') }}</span>
                </div>
                <span class="text-xs font-mono bg-gray-100 dark:bg-gray-800 px-2 py-0.5 rounded">
                  {{ mapStore.selectedVehicle.id }}
                </span>
                <div class="ml-auto flex items-center gap-1 text-xs" :class="isSelectedVehicleStale ? 'text-red-500 font-bold border border-red-500 px-1.5 py-0.5 rounded' : 'text-gray-400'">
                  <UIcon name="i-lucide-clock" class="w-3 h-3" />
                  <span>{{ lastUpdateFormatted }}</span>
                  
                <UIcon v-if="isSelectedVehicleStale" name="i-lucide-alert-triangle" class="w-3 h-3 ml-0.5" />
                </div>
              </div>

              <UButton
                block
                color="primary"
                icon="i-lucide-map"
                v-track-click="{ id: 'map_go_to_line_details', data: { lineId: mapStore.selectedVehicle.lineId, vehicleId: mapStore.selectedVehicle.id } }"
                @click="goToLineDetails(mapStore.selectedVehicle.lineId)"
              >
                {{ $t('map_card.view_line_route') }}
              </UButton>
            </div>
        </div>
      </Transition>
    </Teleport>
  </div>
</template>

<style>
.slide-up-enter-active,
.slide-up-leave-active {
  transition: all 0.3s cubic-bezier(0.16, 1, 0.3, 1);
}

.slide-up-enter-from,
.slide-up-leave-to {
  transform: translateY(100%) translateX(0px);
  opacity: 0;
}

@media (min-width: 768px) {
  .slide-up-enter-from,
  .slide-up-leave-to {
    transform: translateY(100%) translateX(-50%);
    opacity: 0;
  }
}

.maplibregl-ctrl-logo {
  display: none !important;
}
</style>
