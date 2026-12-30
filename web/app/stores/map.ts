/**
 * Pinia store for global map state management
 * Controls the background map in the default layout
 * 
 * Context-based architecture: Pages call context setters (e.g., setContextToStopPage)
 * and the store manages all map logic, data fetching, and refresh intervals internally.
 */

import type { BusStop, BusVehicle, RouteOption, BusLine, RoadClosureArea } from '~/types/bus'
import { rideShape } from '~/utils/routeLines'
import { tripOf, type VehicleTrip } from '~/utils/vehicleTrip'

export interface MapState {
    // Map position
    center: [number, number] // [lng, lat]
    zoom: number
    rotation: number
    pitch: number

    // Data to display
    stops: BusStop[]
    vehicles: BusVehicle[]

    // Filtering & Visibility
    filterLineIds: string[]
    showStops: boolean
    showVehicles: boolean
    showRoutes: boolean

    // Highlighting
    highlightStopId: string | null
    highlightLineId: string | null
    highlightVehicleId: string | null

    // Interactivity
    isInteractive: boolean
    isFullscreen: boolean
    isExitingFullscreen: boolean
    showControls: boolean

    // Instance (optional/internal)
    mapInstance?: any

    forceAnimations: boolean

    routeOrigin: { id: string; name: string; type: 'user' | 'stop' | 'address' | 'map'; lat?: number; lng?: number } | null
    routeDestination: { id: string; name: string; type: 'user' | 'stop' | 'address' | 'map'; lat?: number; lng?: number } | null
}

export type PositionEventType = 'stop' | 'line' | 'multi-stop' | 'user' | 'manual' | 'vehicle' | 'route'

export interface MapPositionEvent {
    id: number
    type: PositionEventType
    points: { lat: number; lng: number }[]
    zoom?: number
    bearing?: number
    pitch?: number
    padding?: { top: number; bottom: number; left: number; right: number }
    animate?: boolean
}

// Context types
export type MapContext = 'home' | 'stop' | 'line' | 'map' | 'stops-list' | 'lines-list' | 'route'

/** A line drawn on the map; `offset` moves it sideways, so lines sharing a street are all seen. */
export interface DrawnLine {
    id: string
    color: string
    points: { lat: number; lng: number }[]
    width?: number
    opacity?: number
    offset?: number
}

/** One direction of a line, as /api/bus/all-lines-geometry gives it. */
export interface LineShape {
    id: string
    points: { lat: number; lng: number }[]
    /** Stops in order, and the index in `points` of each. */
    stops: string[]
    at: number[]
}

export const useMapStore = defineStore('map', () => {
    // Default center: Salamanca Plaza Mayor
    const center = ref<[number, number]>([-5.6635, 40.9701])
    const zoom = ref(14)
    const rotation = ref(0)
    const pitch = ref(0)

    // shallowRef: these lists are always replaced whole, never edited in place, and a deep ref
    // would wrap every stop, bus and point in a reactive proxy.
    const stops = shallowRef<BusStop[]>([])
    const allStops = shallowRef<BusStop[]>([]) // Preserve full stops list for restoration
    const rawVehicles = shallowRef<BusVehicle[]>([]) // Unfiltered list of all vehicles
    const vehicles = shallowRef<BusVehicle[]>([]) // Displayed vehicles (filtered by context)

    // Visibility State
    // What the person picked on the map page. Per kind: nothing picked shows everything; otherwise,
    // what was picked plus whatever belongs to the lines picked.
    const filterLineIds = ref<string[]>([])
    /** Every line there is, told by the map page. */
    const allLineIds = ref<string[]>([])
    /** All of them picked: their routes are drawn and nothing is hidden. */
    const allLinesPicked = computed(() => allLineIds.value.length > 0 && filterLineIds.value.length === allLineIds.value.length)
    let linesStarted = false
    const pickedStopIds = ref<string[]>([])
    const pickedVehicleIds = ref<string[]>([])
    const pickedClosureIds = ref<string[]>([])
    const showStops = ref(true)
    const showVehicles = ref(true)
    const showRoutes = ref(true)
    /** A line's page of buses: only its own are drawn, and no stop stands out. */
    const onlyBuses = ref(false)
    /** The lines and their stops, once a stop's page has asked for them. */
    const stopPageLines = shallowRef<Map<string, BusLine>>(new Map())
    /** On a stop's page, whether a bus is on its way there; null when unknown, or on another page. */
    function headingToStop(vehicle: BusVehicle): boolean | null {
        if (currentContext.value !== 'stop' || !highlightStopId.value || !stopPageLines.value.size) return null
        return isHeadingTo(highlightStopId.value, stopPageLines.value.get(vehicle.lineId), vehicle.trip ?? null)
    }
    /** The chosen bus was opened from a list of buses: closing its card goes back there. */
    let openedFromList = false
    const onThisPage = (list: BusVehicle[]) => onlyBuses.value ? list.filter(v => v.lineId === currentContextId.value) : list

    // Event triggered positioning
    const positionEvent = ref<MapPositionEvent | null>(null)

    const highlightStopId = ref<string | null>(null)
    const highlightLineId = ref<string | null>(null)
    const highlightVehicleId = ref<string | null>(null)

    // Geolocation logic
    const geolocation = useGeolocation()

    const showUserLocationButton = computed(() => {
        const userLoc = geolocation.userLocation.value
        if (!userLoc) return false

        // Calculate distance between user location and map center
        // mapStore.center is [lng, lat]
        const dist = geolocation.calculateDistance(
            userLoc.lat,
            userLoc.lng,
            center.value[1],
            center.value[0]
        )

        // Show only if distance is greater than 100 meters (0.1 km)
        return dist > 0.1
    })

    const isInteractive = ref(false)
    const isFullscreen = ref(false)
    const isExitingFullscreen = ref(false)
    const isTransitioning = ref(false) // True during MapPreview FLIP animation
    /**
     * Where the map window will sit (viewport px, with the page scrolled as it was) once the
     * fullscreen exit animation ends: BaseMap frames the camera for it while the window shrinks,
     * instead of waiting for the animation to end and then moving.
     */
    const fullscreenExitRect = ref<{ top: number, left: number, width: number, height: number, scrollY: number } | null>(null)
    const showControls = ref(false)
    const forceAnimations = useLocalStorage('app-force-animations', true)
    /** The look of the base map (utils/mapStyles.ts); 'auto' follows the light or dark theme. */
    const mapStyle = useLocalStorage<string>('app-map-style', 'auto')

    // Track whether the current page has its own MapPreview component
    const hasPageMapPreview = ref(false)

    // Selected vehicle for following (UI state)
    const selectedVehicle = shallowRef<BusVehicle | null>(null)
    /** The map moves with the chosen bus, until the person drags it away. */
    const followingVehicle = ref(true)
    /** The direction the chosen bus is running. */
    const selectedTrip = shallowRef<VehicleTrip | null>(null)
    /** What the page was showing before a bus or a closed street was chosen, to go back to it. */
    let viewBeforeDetails: MapPositionEvent | null = null
    function rememberView() {
        if (!selectedVehicle.value && !selectedClosureId.value) viewBeforeDetails ??= pendingPosition ?? positionEvent.value
    }
    function restoreView() {
        if (isFullscreen.value) return // once back on the page
        if (viewBeforeDetails && currentContext.value !== 'map') queuePosition({ ...viewBeforeDetails, id: ++positionSeq })
        viewBeforeDetails = null
    }

    // ===== The bus someone is waiting for =====
    const waitingFor = shallowRef<{ vehicleId: string, stop: BusStop } | null>(null)
    /** The stop where the chosen bus is awaited: the map shows the two together. */
    const waitingStop = computed(() => selectedVehicle.value && waitingFor.value?.vehicleId === selectedVehicle.value.id ? waitingFor.value.stop : null)
    /** Asked for on a page without a map; the stop's page takes it up. */
    let requestedBus: { vehicleId: string, stopId: string } | null = null
    function requestWaitedBus(vehicleId: string, stopId: string) {
        requestedBus = { vehicleId, stopId }
    }

    /** Where a bus is now, or nothing if its last known position is too old to show (as BaseMap does). */
    function locatedVehicle(id: string) {
        if (!vehiclesReceivedAt.value || Date.now() - vehiclesReceivedAt.value > 30_000) return undefined
        return rawVehicles.value.find(v => v.id === id && (!v.timestamp || Date.now() - v.timestamp <= 2 * 60_000))
    }

    function frameWaitedBus() {
        const vehicle = selectedVehicle.value
        const stop = waitingStop.value
        if (!vehicle || !stop) return
        followingVehicle.value = false
        updatePosition([
            { lng: vehicle.longitude, lat: vehicle.latitude },
            ...(stop.longitude && stop.latitude ? [{ lng: stop.longitude, lat: stop.latitude }] : []),
        ], { zoom: 16, type: 'multi-stop' })
    }

    /** Shows a bus and the stop where it is awaited. False when nobody knows where the bus is. */
    async function showWaitedBus(vehicleId: string, stopId: string): Promise<boolean> {
        const page = [currentContext.value, currentContextId.value].join()
        if (!locatedVehicle(vehicleId)) await updateVehiclesGlobal()
        const stop = (await useBusService().fetchStops()).find(s => s.id === stopId)
        if (page !== [currentContext.value, currentContextId.value].join()) return true // gone elsewhere meanwhile
        const vehicle = locatedVehicle(vehicleId)
        if (!vehicle || !stop) return false
        rememberView()
        selectedClosureId.value = null
        highlightStopId.value = null
        highlightVehicleId.value = vehicle.id
        waitingFor.value = { vehicleId: vehicle.id, stop }
        selectedVehicle.value = vehicle
        frameWaitedBus()
        // On a phone the map is a strip at the top of the page: open it whole.
        if (!isWide.value) setFullscreen(true)
        return true
    }

    // ===== Closed streets =====
    const CLOSURES_TTL_MS = 10 * 60_000
    const closures = shallowRef<RoadClosureArea[]>([])
    const showClosures = ref(true)
    const selectedClosureId = ref<string | null>(null)
    const selectedClosure = computed(() => closures.value.find(c => c.id === selectedClosureId.value) ?? null)
    /** On a line's page, only those on the line; on the map page, whatever its filters say. */
    const drawnClosures = computed(() => closures.value.filter((c) => {
        if (c.id === selectedClosureId.value) return true
        if (currentContext.value === 'line') return c.lines.includes(currentContextId.value ?? '')
        if (currentContext.value !== 'map') return true
        return showClosures.value && isPicked(pickedClosureIds.value, c.id, c.lines)
    }))
    let closuresAt = 0
    let closuresLoading: Promise<void> | null = null

    async function loadClosures() {
        if (Date.now() - closuresAt < CLOSURES_TTL_MS) return
        closuresLoading ??= $fetch<RoadClosureArea[]>('/api/bus/closures')
            .then((list) => {
                closures.value = list
                if (list.length) closuresAt = Date.now()
            })
            .catch((e) => { console.error('[map] could not load the closed streets:', e) })
            .finally(() => { closuresLoading = null })
        return closuresLoading
    }

    /** Takes the map to a closed street and opens its card. */
    async function focusClosure(id: string) {
        await loadClosures()
        const closure = closures.value.find(c => c.id === id)
        if (!closure) return
        rememberView()
        clearHighlight()
        selectedClosureId.value = id
        updatePosition(closure.parts.flat().map(([lng, lat]) => ({ lng, lat })), { zoom: 16, type: 'manual' })
        // On a phone the map is a strip at the top of the page: open it whole.
        if (!isWide.value) setFullscreen(true)
    }

    function closeClosure() {
        selectedClosureId.value = null
        clearHighlight()
        restoreView()
    }

    /** Off to another page from a card: nothing to go back to. */
    function leaveDetails() {
        viewBeforeDetails = null
        selectedClosureId.value = null
        clearHighlight()
        setFullscreen(false)
    }

    // The cards are for the full map: leaving it closes them, and the page shows its own again.
    watch(isFullscreen, (fullscreen) => {
        if (fullscreen || ((selectedClosureId.value || waitingStop.value) && isWide.value)) return
        if (selectedVehicle.value || selectedClosureId.value) {
            selectedClosureId.value = null
            clearHighlight()
        }
        restoreView()
    })

    /** Room for the page's side column: a stop's details go there, not on cards over the map. */
    const isWide = useMediaQuery('(min-width: 768px)')

    // Routing
    const routeOrigin = ref<{ id: string; name: string; type: 'user' | 'stop' | 'address' | 'map'; lat?: number; lng?: number } | null>(null)
    const routeDestination = ref<{ id: string; name: string; type: 'user' | 'stop' | 'address' | 'map'; lat?: number; lng?: number } | null>(null)

    // Selected Route (for visualization)
    const selectedRoute = shallowRef<RouteOption | null>(null)

    // Custom Line Paths (e.g. for Line Detail visualization)
    const linesToDraw = shallowRef<DrawnLine[]>([])

    // ===== Line shapes =====
    // Loaded once per visit and kept: every page that draws a line reads them from here. Between
    // visits the HTTP and service worker caches answer.
    const lineShapes = shallowRef<Record<string, LineShape[]>>({})
    // `v` changes with the format: browsers and proxies may still hold an older answer.
    const SHAPES_URL = '/api/bus/all-lines-geometry?v=3'
    const linesLoading = new Map<string, Promise<void>>()
    let allShapes: Promise<void> | null = null
    let allShapesLoaded = false

    /** Makes sure the shape of one line is in `lineShapes`. */
    async function fetchLineGeometry(lineId: string) {
        if (lineShapes.value[lineId]) return
        if (allShapes) return allShapes
        let loading = linesLoading.get(lineId)
        if (!loading) {
            loading = $fetch<Record<string, LineShape[]>>(SHAPES_URL, { query: { lineId } })
                .then((data) => { lineShapes.value = { ...lineShapes.value, ...data } })
                .catch((e) => { console.error(`[map] could not load the shape of line ${lineId}:`, e) })
                .finally(() => { linesLoading.delete(lineId) })
            linesLoading.set(lineId, loading)
        }
        return loading
    }

    /** Makes sure the shapes of all the lines are in `lineShapes`. */
    async function preloadAllLineGeometries() {
        if (allShapesLoaded) return
        allShapes ??= $fetch<Record<string, LineShape[]>>(SHAPES_URL)
            .then((data) => {
                lineShapes.value = data
                allShapesLoaded = true
            })
            .catch((e) => { console.error('[map] could not load the line shapes:', e) })
            .finally(() => { allShapes = null })
        return allShapes
    }

    /** Draws the lines chosen on the map page. Choosing others only picks among loaded shapes. */
    async function drawChosenLines() {
        const wanted = () => {
            if (!showRoutes.value || currentContext.value !== 'map' || highlightStopId.value) return []
            // The way of the chosen bus would be lost among all the others.
            if (selectedVehicle.value && allLinesPicked.value) return []
            return filterLineIds.value
        }
        const ids = wanted()
        if (ids.length === 1) await fetchLineGeometry(ids[0]!)
        else if (ids.length) await preloadAllLineGeometries()
        if (currentContext.value !== 'map') return
        const now = wanted()
        if (!now.length && !linesToDraw.value.length) return
        const many = now.length > 5
        const width = now.length >= 20 ? 2 : many ? 3 : now.length > 1 ? 3.5 : 5
        const opacity = now.length >= 20 ? 0.6 : many ? 0.75 : 0.95
        linesToDraw.value = now.flatMap((id, i) => (lineShapes.value[id] ?? []).map(shape => ({
            id,
            color: getLineColorHex(id),
            points: shape.points,
            width,
            opacity,
            // Side by side while there are few enough to tell apart.
            offset: many ? 0 : i * width,
        })))
    }

    // Map instance
    const mapInstance = shallowRef<any | null>(null)

    // ===== Context Management =====
    const currentContext = ref<MapContext | null>(null)
    const currentContextId = ref<string | null>(null)

    // Track whether the general-view map animation has already played.
    // Prevents repeating the fly-to animation on every navigation between home/lines/stops.
    let generalViewPositioned = false

    // ===== Internal Helpers =====

    function clearContext(keepVehicles = true) {
        stopVehicleUpdates()
        // Reset state
        if (!keepVehicles) {
            vehicles.value = []
            rawVehicles.value = [] // Also clear raw if we really want to clear
        }
        highlightStopId.value = null
        highlightLineId.value = null
        highlightVehicleId.value = null
        selectedVehicle.value = null
        selectedClosureId.value = null
        viewBeforeDetails = null
        onlyBuses.value = false
        openedFromList = false
        linesToDraw.value = [] // Clear lines

        // Reset Visibility Defaults (optional, or keep persistence?)
        // For now, let's keep them persistent across contexts or reset if context changes?
        // User wants global map management. Let's keep them as is, or maybe reset on clear?
        // Usually, context switches imply reset.
        // But if I go from Map to Home, I might want to keep settings?
        // Let's reset filterLineIds only on full clear?
        // Actually, let's NOT reset visibility toggles here to persist them.

        // Clear Route Data
        selectedRoute.value = null
        routeOrigin.value = null
        routeDestination.value = null

        currentContext.value = null
        currentContextId.value = null
        // Do NOT clear routeOrigin/Destination here so they persist (Wait, user said "borra la información de la ruta que se vaya a realziar")
        // So I should clear them.

        isFullscreen.value = false
    }

    // ===== Position Actions =====
    // A position event is an intention ("frame this stop", "frame this line"); BaseMap computes
    // the camera for the page's map window and re-applies it when that window changes. Events
    // issued in the same moment (a context setter, then a focus) collapse into the last one.
    let positionUpdateTimeout: ReturnType<typeof setTimeout> | null = null
    let pendingPosition: MapPositionEvent | null = null
    let positionSeq = 0

    function queuePosition(payload: MapPositionEvent) {
        pendingPosition = payload
        if (positionUpdateTimeout) return
        positionUpdateTimeout = setTimeout(() => {
            positionUpdateTimeout = null
            if (pendingPosition) positionEvent.value = pendingPosition
            pendingPosition = null
        }, 30)
    }

    /** Kept for callers that used to reset the old 800 ms debounce. */
    function resetPositionDebounce() {}

    function updatePosition(points: { lat: number; lng: number }[], options: { zoom?: number, bearing?: number, pitch?: number, padding?: any, type?: PositionEventType, animate?: boolean } = {}) {
        queuePosition({
            id: ++positionSeq,
            type: options.type || 'manual',
            points,
            zoom: options.zoom,
            bearing: options.bearing,
            pitch: options.pitch,
            padding: options.padding,
            animate: options.animate,
        })
    }

    /** Same as updatePosition: the window is measured by BaseMap when the camera is applied. */
    async function updatePositionWithMapPreviewContainer(points: { lat: number; lng: number }[], options: { zoom?: number, padding?: any, type?: PositionEventType, animate?: boolean } = {}) {
        updatePosition(points, options)
    }

    // The page's map window moved or resized (BaseMap re-frames), or the person moved the map
    // themselves (BaseMap stops re-framing until the next intention).
    const windowLayoutVersion = ref(0)
    const userCameraVersion = ref(0)
    function markUserMovedMap() {
        userCameraVersion.value++
    }

    /** The camera is away from what it was last asked to frame, because the person moved it. */
    const cameraAway = ref(false)
    const recenterVersion = ref(0)
    /** The map credits have been shown in full once (BaseMap); here because the map comes and goes. */
    const creditsRead = ref(false)
    /** The stop, line, street or bus being looked at is no longer where the map had put it. */
    const canRecenter = computed(() => selectedVehicle.value
        ? !followingVehicle.value && (!waitingStop.value || cameraAway.value || positionEvent.value?.type === 'vehicle')
        : cameraAway.value && !!(highlightStopId.value || highlightLineId.value || selectedClosureId.value))
    function recenter() {
        if (waitingStop.value) frameWaitedBus()
        else if (selectedVehicle.value) followVehicle()
        else recenterVersion.value++
    }

    function setMapState(state: Partial<MapState>) {
        if (state.stops) stops.value = state.stops
        if (state.vehicles) vehicles.value = state.vehicles
        if (state.highlightStopId !== undefined) highlightStopId.value = state.highlightStopId
        if (state.highlightLineId !== undefined) highlightLineId.value = state.highlightLineId
        if (state.highlightVehicleId !== undefined) highlightVehicleId.value = state.highlightVehicleId
        if (state.isInteractive !== undefined) isInteractive.value = state.isInteractive
        if (state.isFullscreen !== undefined) isFullscreen.value = state.isFullscreen
        if (state.showControls !== undefined) showControls.value = state.showControls
        if (state.rotation !== undefined) rotation.value = state.rotation
        if (state.pitch !== undefined) pitch.value = state.pitch

        // Legacy compatibility - try to map to event
        if (state.center) {
            updatePosition([{ lng: state.center[0], lat: state.center[1] }], {
                zoom: state.zoom,
                type: 'manual'
            })
        }
    }

    function focusOnStop(stop: BusStop) {
        if (stop.longitude && stop.latitude) {
            highlightStopId.value = stop.id
            highlightVehicleId.value = null
            selectedVehicle.value = null
            selectedClosureId.value = null
            viewBeforeDetails = null

            // Always clear line highlight when focusing on a single stop.
            // The stop takes full visual priority (SRP).
            highlightLineId.value = null
            linesToDraw.value = []

            // Don't replace stops - just highlight the selected one
            // Stops array should remain as-is so other stops stay visible
            updatePositionWithMapPreviewContainer([{ lng: stop.longitude, lat: stop.latitude }], {
                zoom: 16, // Slightly closer
                type: 'stop',
            })
        }
    }

    function clearHighlight() {
        // On a stop's own page, that stop is always marked.
        highlightStopId.value = currentContext.value === 'stop' && !isFullscreen.value ? currentContextId.value : null
        highlightVehicleId.value = null
        selectedVehicle.value = null

        // If we are in line context, restore line highlight
        if (currentContext.value === 'line' && currentContextId.value) {
            highlightLineId.value = currentContextId.value
        } else {
            highlightLineId.value = null
        }
    }

    function setLines(lines: DrawnLine[]) {
        linesToDraw.value = lines
    }

    function vehicleClick(vehicle: BusVehicle, fromList = false) {
        rememberView()
        openedFromList = fromList
        waitingFor.value = null
        selectedClosureId.value = null
        highlightVehicleId.value = vehicle.id
        highlightStopId.value = null
        selectedVehicle.value = vehicle
        followingVehicle.value = true

        updatePosition([{ lng: vehicle.longitude, lat: vehicle.latitude }], { zoom: 16, type: 'vehicle' })
        if (currentContext.value !== 'route') setFullscreen(true)
    }

    /** Follow the chosen bus again, after the map was dragged away from it. */
    function followVehicle() {
        const vehicle = selectedVehicle.value
        if (!vehicle) return
        followingVehicle.value = true
        updatePosition([{ lng: vehicle.longitude, lat: vehicle.latitude }], { zoom: Math.max(zoom.value, 15), type: 'vehicle' })
    }

    /** Close the bus's details; the map goes back to what the page is about. */
    function closeVehicle() {
        // Opened from a list: back to the list (leaving the full map clears the bus).
        if (isFullscreen.value && (openedFromList || (waitingStop.value && !isWide.value))) {
            openedFromList = false
            return setFullscreen(false)
        }
        clearHighlight()
        restoreView()
    }

    watch(selectedVehicle, async (vehicle, before) => {
        if (!vehicle || vehicle.id !== before?.id) selectedTrip.value = null
        if (!vehicle) return
        const [lines] = await Promise.all([
            useBusService().fetchLines().catch(() => [] as BusLine[]),
            fetchLineGeometry(vehicle.lineId),
        ])
        const current = selectedVehicle.value
        if (current?.id !== vehicle.id) return
        const trip = tripOf(lineShapes.value[current.lineId], lines.find(l => l.id === current.lineId)?.directions,
            { lat: current.latitude, lng: current.longitude, bearing: current.bearing })
        // Where trips part ways nothing new is known: what was worked out before still holds.
        if (trip && (trip.destination || !selectedTrip.value)) selectedTrip.value = trip
    })

    // Update vehicle position when following
    function updateFollowedVehicle(vehiclesList: BusVehicle[]) {
        if (!selectedVehicle.value) return

        const updated = vehiclesList.find(v => v.id === selectedVehicle.value?.id)
        if (updated) {
            // Update the reference
            selectedVehicle.value = updated
        }
    }

    function selectRoute(route: RouteOption) {
        selectedRoute.value = route
        highlightLineId.value = null
        highlightStopId.value = null
        selectedVehicle.value = null

        // Collect all points to fit bounds
        const points: { lat: number; lng: number }[] = []
        route.segments.forEach(seg => {
            if (seg.geometry) {
                points.push(...seg.geometry)
            } else {
                points.push(seg.from.location, seg.to.location)
            }
        })

        updatePositionWithMapPreviewContainer(
            points.map(p => ({ lng: p.lng, lat: p.lat })),
            { type: 'line' }
        )
        void drawRouteOnStreets(route)
    }

    /** Swaps the straight stop-to-stop legs of the route for the streets its buses run along. */
    async function drawRouteOnStreets(route: RouteOption) {
        await Promise.all(route.segments.map(s => s.type === 'bus' && s.lineId ? fetchLineGeometry(s.lineId) : undefined))
        if (selectedRoute.value !== route) return
        selectedRoute.value = {
            ...route,
            segments: route.segments.map(segment => segment.type === 'bus'
                ? { ...segment, geometry: rideShape(lineShapes.value[segment.lineId ?? ''], segment.from.id, segment.to.id) ?? segment.geometry }
                : segment),
        }
    }

    function focusOnLine(lineId: string, lineStops: BusStop[]) {
        const stopsWithCoords = lineStops.filter(s => s.latitude && s.longitude)
        highlightLineId.value = lineId
        highlightStopId.value = null
        // Do NOT filter stops.value here to allow translucency (stops.value is already set to allStops)

        if (stopsWithCoords.length > 0) {
            updatePositionWithMapPreviewContainer(
                stopsWithCoords.map(s => ({ lng: s.longitude!, lat: s.latitude! })),
                { type: 'line' }
            )
        }
    }

    function showAllStops(allStopsData: BusStop[]) {
        stops.value = allStopsData
        allStops.value = allStopsData
        highlightStopId.value = null
        highlightLineId.value = null
        linesToDraw.value = []

        // Reset view to Salamanca default
        setTimeout(() => {
            updatePosition([{ lng: -5.6635, lat: 40.9701 }], { zoom: 14, type: 'manual' })
        }, 500)
    }

    function setFullscreen(value: boolean, skipPositionUpdate = false) {
        isFullscreen.value = value
        isInteractive.value = value
        showControls.value = value

        // BaseMap re-frames the current intention for the new window once the transition ends
        // (unless the person moved the map). `skipPositionUpdate` is kept for callers' clarity.
        void skipPositionUpdate
    }

    function reset() {
        updatePosition([{ lng: -5.6635, lat: 40.9701 }], { zoom: 14, type: 'manual' })
        stops.value = []
        allStops.value = []
        vehicles.value = []
        rotation.value = 0
        pitch.value = 0
        rawVehicles.value = []
        highlightStopId.value = null
        highlightLineId.value = null
        highlightVehicleId.value = null
        isInteractive.value = false
        isFullscreen.value = false
        showControls.value = false
        linesToDraw.value = []
        positionEvent.value = null

        // Reset visibility
        filterLineIds.value = []
        pickedStopIds.value = []
        pickedVehicleIds.value = []
        pickedClosureIds.value = []
        showStops.value = true
        showVehicles.value = true
        showRoutes.value = true
        showClosures.value = true

        stopVehicleUpdates()
    }

    // ===== Context Handlers =====

    /**
     * Home page context: Show all stops, handle user location + nearby stops
     */
    async function setContextToHomePage() {
        clearContext()
        currentContext.value = 'home'


        const busService = useBusService()
        const geolocation = useGeolocation()

        // Load all stops
        const allStopsData = await busService.fetchStops()
        stops.value = allStopsData
        allStops.value = allStopsData

        // Home always frames the person with their closest stops (or the whole network when
        // the location is unknown): it is what the page is for. The browser is asked for the
        // location once per visit to the app, not on every return to home.
        let locationFound = !!geolocation.userLocation.value
        if (!locationFound && !geolocation.permissionDenied.value && !generalViewPositioned) {
            locationFound = await geolocation.requestLocationIfAllowed()
            if (!locationFound && geolocation.isTooFar.value) {
                const t = useNuxtApp().$i18n.t
                useToast().add({
                    title: t('map_preview.location_far'),
                    description: t('map_preview.location_far_desc'),
                    icon: 'i-lucide-map-pin-off',
                    color: 'warning'
                })
            }
        }
        generalViewPositioned = true
        if (currentContext.value !== 'home') return

        if (locationFound) {
            await updateMapToUserLocation(allStopsData, geolocation)
        } else {
            showAllStops(allStopsData)
        }

        startGlobalVehicleUpdates()
    }

    /** Frame the user together with the closest stops, so "where is my stop" is one glance. */
    async function updateMapToUserLocation(allStopsData: BusStop[], geolocation: ReturnType<typeof useGeolocation>) {
        const here = geolocation.userLocation.value
        if (!here) return
        const nearby = geolocation.getNearbyStops(allStopsData, 0.6).slice(0, 4)
        const points = [
            { lng: here.lng, lat: here.lat },
            ...nearby.map(s => ({ lng: s.longitude!, lat: s.latitude! })),
        ]
        updatePosition(points, { zoom: 16, type: nearby.length ? 'multi-stop' : 'user' })
    }

    async function setContextToStopPage(stopId: string) {
        const requested = requestedBus
        requestedBus = null

        // Reset debounce so focusOnStop position always fires immediately
        resetPositionDebounce()

        // Check if we are already highlighting this stop to prevent flicker
        const preservingHighlight = highlightStopId.value === stopId

        if (currentContext.value !== 'stop' || currentContextId.value !== stopId) {
            clearContext()

            // Restore highlight immediately if we were preserving it
            if (preservingHighlight) {
                highlightStopId.value = stopId
            }

            currentContext.value = 'stop'
            currentContextId.value = stopId
        }

        await nextTick() // Wait for DOM to settle (matching setContextToLinePage)

        const busService = useBusService()

        // Which buses are on their way here; without it they all look the same.
        busService.fetchLines().then((all) => { stopPageLines.value = new Map(all.map(l => [l.id, l])) }).catch(() => {})

        // Load stop info
        const allStopsData = await busService.fetchStops()
        stops.value = allStopsData // Keep ALL stops

        const stopInfo = allStopsData.find(s => s.id === stopId)

        if (stopInfo) {
            highlightStopId.value = stopInfo.id
            focusOnStop(stopInfo)
        }

        // Arrivals are the page's own business (useStopArrivals); the map shows live vehicles.
        // Use global updates for VEHICLES (3s)
        startGlobalVehicleUpdates()

        // Last, because framing the stop lets go of any chosen bus.
        if (requested?.stopId === stopId && currentContextId.value === stopId) await showWaitedBus(requested.vehicleId, stopId)
    }

    /**
     * Line detail page context: Show all stops on line, fetch vehicles, and draw route.
     * `buses`: for its page of buses, where the stops stay in the background.
     */
    async function setContextToLinePage(lineId: string, { buses = false } = {}) {
        // Between the two pages of one line the map stays: only what stands out on it changes.
        if (currentContext.value === 'line' && currentContextId.value === lineId && linesToDraw.value.length) {
            onlyBuses.value = buses
            openedFromList = false
            vehicles.value = onThisPage(rawVehicles.value)
            selectedVehicle.value = null
            highlightVehicleId.value = null
            selectedClosureId.value = null
            viewBeforeDetails = null
            setFullscreen(false)
            focusOnLine(lineId, stops.value.filter(s => s.lines?.includes(lineId)))
            startGlobalVehicleUpdates()
            return
        }

        // Reset debounce so focusOnLine position always fires immediately
        resetPositionDebounce()

        // Prevent re-entry if already on this line (unless foreced?)
        // If we are already on this line, we might still want to refresh vehicles but not everything else.
        // For simplicity and robustness, currently we reset context to ensure clean state.

        clearContext()
        currentContext.value = 'line'
        currentContextId.value = lineId
        onlyBuses.value = buses
        vehicles.value = onThisPage(rawVehicles.value)
        // setFullscreen(false) // Force disable fullscreen to ensure zoom/pads are correct
        isFullscreen.value = false
        isInteractive.value = false
        showControls.value = false

        await nextTick();

        const busService = useBusService()

        // 1. Load all stops
        const allStopsData = await busService.fetchStops()

        // Abort if context changed during await
        if (currentContextId.value !== lineId) return

        stops.value = allStopsData

        // Filter for bounds calculation only
        const lineStops = allStopsData
            .filter(s => s.lines?.includes(lineId))
            .sort((a, b) => parseInt(a.id) - parseInt(b.id))

        if (lineStops.length > 0) {
            focusOnLine(lineId, lineStops)
        }

        // 2. Fetch Line Info & Draw Geometry (Centralized Logic)
        drawLineGeometry(lineId, lineStops, busService)

        // 3. Fetch vehicles
        updateVehiclesInternal(busService, lineId, lineStops)

        // Use global updates (3s)
        startGlobalVehicleUpdates()
    }

    async function drawLineGeometry(lineId: string, lineStops: BusStop[], busService: any) {
        // Clear existing lines first
        linesToDraw.value = []

        try {
            if (currentContextId.value !== lineId) return
            const hex = getLineColorHex(lineId)

            await fetchLineGeometry(lineId)

            if (currentContextId.value !== lineId) return

            const shapes = lineShapes.value[lineId]
            if (shapes?.length) {
                setLines(shapes.map(shape => ({ id: shape.id, color: hex, points: shape.points })))
                return
            }

            console.warn(`[MapStore] No geometry cached for line ${lineId}, falling back to straight lines`)
            const allLines = await busService.fetchLines()
            if (currentContextId.value !== lineId) return

            const lineInfo = allLines.find((l: BusLine) => l.id === lineId)
            const straightLines: { id: string, color: string, points: { lat: number, lng: number }[], opacity?: number }[] = []

            if (lineInfo?.directions && lineInfo.directions.length > 0) {
                lineInfo.directions.forEach((dir: any, idx: number) => {
                    const points: { lat: number; lng: number }[] = []

                    dir.stops.forEach((stopRef: any) => {
                        const stop = stops.value.find(s => s.id === stopRef.id)
                        if (stop && stop.latitude && stop.longitude) {
                            points.push({ lat: stop.latitude, lng: stop.longitude })
                        }
                    })

                    if (points.length > 1) {
                        const lineIdPart = `${lineId}-${dir.id || idx}`
                        straightLines.push({ id: lineIdPart, color: hex, points })
                    }
                })
            }

            if (straightLines.length === 0 && lineStops.length > 1) {
                const points: { lat: number; lng: number }[] = []
                const validStops = lineStops.filter(s => s.latitude && s.longitude)
                validStops.forEach(s => points.push({ lat: s.latitude!, lng: s.longitude! }))

                if (points.length > 1) {
                    straightLines.push({ id: lineId, color: hex, points })
                }
            }

            if (straightLines.length > 0) {
                setLines(straightLines)
            }

        } catch (e) {
            console.error('Error drawing line geometry:', e)
        }
    }

    // ===== Live vehicles =====
    // Positions are polled every VEHICLE_POLL_MS while the page is visible, and not at all while
    // it is hidden. `vehiclesReceivedAt` is when the last good answer arrived: the map stops
    // drawing buses once that is older than VEHICLES_STALE_MS, so a phone coming back from the
    // background never shows where the buses were ten minutes ago as if they were there now.
    const VEHICLE_POLL_MS = 3000
    const vehiclesReceivedAt = ref<number | null>(null)
    /** Whether a first request has ended, with buses or without. */
    const vehiclesAsked = ref(false)
    const vehiclesLoading = ref(false)
    let vehiclePollTimer: ReturnType<typeof setTimeout> | null = null
    let vehiclePolling = false
    let vehicleRequestSeq = 0
    let vehicleAppliedSeq = 0
    let vehicleLifecycleBound = false

    async function updateVehiclesGlobal() {
        const busService = useBusService()
        const mySeq = ++vehicleRequestSeq
        vehiclesLoading.value = true
        try {
            const globalData = await busService.fetchVehicles()
            // A slow answer from an earlier poll must not overwrite a newer one.
            if (mySeq < vehicleAppliedSeq) return
            vehicleAppliedSeq = mySeq

            if (globalData.length > 0) {
                rawVehicles.value = globalData
                vehiclesReceivedAt.value = Date.now()
            }

            if (currentContext.value === 'map') {
                updateDisplay()
                updateFollowedVehicle(globalData)
                return
            }

            if (globalData.length > 0) {
                vehicles.value = onThisPage(globalData)
                if (selectedVehicle.value) {
                    updateFollowedVehicle(globalData)
                }
            }
            // An empty answer keeps the previous positions on screen only until they go stale.
        } catch (e) {
            console.error('Error updating vehicles:', e)
        } finally {
            if (mySeq === vehicleRequestSeq) vehiclesLoading.value = false
            vehiclesAsked.value = true
        }
    }

    function scheduleVehiclePoll(delay = VEHICLE_POLL_MS) {
        if (vehiclePollTimer) clearTimeout(vehiclePollTimer)
        vehiclePollTimer = null
        if (!vehiclePolling || !import.meta.client) return
        vehiclePollTimer = setTimeout(async () => {
            vehiclePollTimer = null
            if (document.visibilityState === 'hidden') return // resumed by the lifecycle handler
            await updateVehiclesGlobal()
            scheduleVehiclePoll()
        }, delay)
    }

    function bindVehicleLifecycle() {
        if (vehicleLifecycleBound || !import.meta.client) return
        vehicleLifecycleBound = true
        useAppLifecycle().onResume(async () => {
            if (!vehiclePolling) return
            await updateVehiclesGlobal()
            scheduleVehiclePoll()
        })
    }

    function startGlobalVehicleUpdates() {
        if (!import.meta.client) return
        bindVehicleLifecycle()
        vehiclePolling = true
        // Moving between pages restarts the poller; it only fetches at once if the last answer is old.
        const age = vehiclesReceivedAt.value ? Date.now() - vehiclesReceivedAt.value : Infinity
        if (age > VEHICLE_POLL_MS) {
            updateVehiclesGlobal().finally(() => scheduleVehiclePoll())
        } else {
            scheduleVehiclePoll(VEHICLE_POLL_MS - age)
        }
    }

    function stopVehicleUpdates() {
        vehiclePolling = false
        if (vehiclePollTimer) clearTimeout(vehiclePollTimer)
        vehiclePollTimer = null
    }

    // Deprecated / Reused logic
    async function updateVehiclesInternal(_busService: unknown, _lineId?: string, _lineStops?: BusStop[]) {
        await updateVehiclesGlobal()
    }

    // Fallback: If we are in a specific line context, ENABLE FALLBACK via arrivals if the line is missing
    // Fallback logic and duplicates removed




    /**
     * Full map page context: Interactive map with all stops and live vehicles
     */
    async function setContextToMapPage() {
        // Do NOT clear vehicles to prevent flicker (keepVehicles = true)
        clearContext(true)
        currentContext.value = 'map'

        const busService = useBusService()
        const geolocation = useGeolocation()

        // Set to full interactive mode
        setMapState({
            isInteractive: true,
            // isFullscreen: true,
            showControls: true,
        })

        // Load all stops
        allStops.value = await busService.fetchStops()
        if (currentContext.value !== 'map') return
        updateDisplay()
        void drawChosenLines()
        void loadClosures()

        // Request location
        geolocation.requestLocationIfAllowed()

        // Fetch vehicles (using global logic which fills rawVehicles)
        await updateVehiclesGlobal()

        // Start auto-refresh
        startGlobalVehicleUpdates()
    }


    /**
     * Stops list page context: Simple list, no map interaction
     */
    async function setContextToStopsListPage() {
        clearContext()
        currentContext.value = 'stops-list'
        setFullscreen(false)


        const busService = useBusService()

        // Load all stops
        const allStopsData = await busService.fetchStops()
        stops.value = allStopsData
        allStops.value = allStopsData

        // Only animate on first visit to a general-view page
        if (!generalViewPositioned) {
            const geolocation = useGeolocation()
            let locationFound = !!geolocation.userLocation.value
            if (!locationFound && !geolocation.permissionDenied.value) {
                locationFound = await geolocation.requestLocationIfAllowed()
                if (!locationFound && geolocation.isTooFar.value) {
                    useToast().add({
                        title: 'Ubicación lejana',
                        description: 'Estás a más de 15km de Salamanca. Mostrando vista general.',
                        icon: 'i-lucide-map-pin-off',
                        color: 'warning'
                    })
                }
            }

            if (locationFound) {
                await updateMapToUserLocation(allStopsData, geolocation)
            } else {
                showAllStops(allStopsData)
            }
            generalViewPositioned = true
        }

        startGlobalVehicleUpdates()
    }

    /**
     * Lines list page context: Simple list, no map interaction
     */
    async function setContextToLinesListPage() {
        clearContext()
        currentContext.value = 'lines-list'
        setFullscreen(false)


        const busService = useBusService()

        // Load all stops
        const allStopsData = await busService.fetchStops()
        stops.value = allStopsData
        allStops.value = allStopsData

        // Only animate on first visit to a general-view page
        if (!generalViewPositioned) {
            const geolocation = useGeolocation()
            let locationFound = !!geolocation.userLocation.value
            if (!locationFound && !geolocation.permissionDenied.value) {
                locationFound = await geolocation.requestLocationIfAllowed()
                if (!locationFound && geolocation.isTooFar.value) {
                    useToast().add({
                        title: 'Ubicación lejana',
                        description: 'Estás a más de 15km de Salamanca. Mostrando vista general.',
                        icon: 'i-lucide-map-pin-off',
                        color: 'warning'
                    })
                }
            }

            if (locationFound) {
                await updateMapToUserLocation(allStopsData, geolocation)
            } else {
                showAllStops(allStopsData)
            }
            generalViewPositioned = true
        }

        startGlobalVehicleUpdates()
    }


    async function setContextToRoutePage() {
        const previousContext = currentContext.value
        clearContext()
        currentContext.value = 'route'

        // We do NOT want fullscreen for the route planning page itself
        // It should look like the home page (map background + overlay)
        setFullscreen(false)
        isInteractive.value = false

        // Ensure stops are loaded (for map display)
        const busService = useBusService()
        if (stops.value.length === 0) {
            const allStopsData = await busService.fetchStops()
            stops.value = allStopsData
        }

        // Only reset camera if coming from a non-map page to avoid jarring jumps
        // But since we want to show the map background, maybe we should Ensure we have a valid view?
        // Only reset camera if coming from a non-map page to avoid jarring jumps
        if (previousContext !== 'home' && previousContext !== 'map') {
            updatePosition([{ lng: -5.6635, lat: 40.9701 }], { zoom: 14, type: 'manual' })
        }

        startGlobalVehicleUpdates()
    }

    function setRouteOrigin(location: typeof routeOrigin.value) {
        routeOrigin.value = location
    }

    function setRouteDestination(location: typeof routeDestination.value) {
        routeDestination.value = location
    }

    function swapRoutePoints() {
        const temp = routeOrigin.value
        routeOrigin.value = routeDestination.value
        routeDestination.value = temp
    }

    // ===== Visibility Actions =====

    function toggleShowStops(value?: boolean) {
        showStops.value = value !== undefined ? value : !showStops.value
        updateDisplay()
    }

    function toggleShowVehicles(value?: boolean) {
        showVehicles.value = value !== undefined ? value : !showVehicles.value
        updateDisplay()
    }

    function toggleShowRoutes(value?: boolean) {
        showRoutes.value = value !== undefined ? value : !showRoutes.value
        void drawChosenLines()
    }

    /** The map page starts with every line on it; after that, whatever the person leaves picked. */
    function startWithAllLines(ids: string[]) {
        if (!ids.length) return // none known at night
        const hadAll = allLinesPicked.value
        allLineIds.value = ids
        const untouched = !linesStarted && ![filterLineIds, pickedStopIds, pickedVehicleIds, pickedClosureIds].some(picks => picks.value.length)
        linesStarted = true
        if (untouched || hadAll) setFilterLineIds(ids)
    }

    // A stop or a bus chosen on the map takes the routes away; closing it brings them back.
    watch(() => [highlightStopId.value, selectedVehicle.value?.id], () => {
        if (currentContext.value === 'map') void drawChosenLines()
    })

    function setFilterLineIds(ids: string[]) {
        filterLineIds.value = ids
        updateDisplay()
        void drawChosenLines()
    }

    function isPicked(picked: string[], id: string, lines: string[] = []) {
        if (allLinesPicked.value || (!picked.length && !filterLineIds.value.length)) return true
        return picked.includes(id) || lines.some(line => filterLineIds.value.includes(line))
    }

    /**
     * Replaces everything picked on the map page. A kind that gains something is switched on, and
     * the map goes to the stops, buses and closed streets picked, which may be out of sight.
     */
    function setPicks({ lines = [], stops: stopIds = [], vehicles: vehicleIds = [], closures: closureIds = [] }: { lines?: string[], stops?: string[], vehicles?: string[], closures?: string[] }) {
        const gains = (now: string[], before: string[]) => now.some(id => !before.includes(id))
        const newStop = gains(stopIds, pickedStopIds.value)
        const newVehicle = gains(vehicleIds, pickedVehicleIds.value)
        const newClosure = gains(closureIds, pickedClosureIds.value)
        if (newStop) showStops.value = true
        if (newVehicle) showVehicles.value = true
        if (newClosure) showClosures.value = true
        pickedStopIds.value = stopIds
        pickedVehicleIds.value = vehicleIds
        pickedClosureIds.value = closureIds
        setFilterLineIds(lines)
        if (!newStop && !newVehicle && !newClosure) return
        const points = [
            ...allStops.value.filter(s => stopIds.includes(s.id) && s.latitude && s.longitude).map(s => ({ lat: s.latitude!, lng: s.longitude! })),
            ...rawVehicles.value.filter(v => vehicleIds.includes(v.id)).map(v => ({ lat: v.latitude, lng: v.longitude })),
            ...closures.value.filter(c => closureIds.includes(c.id)).flatMap(c => c.parts.flat().map(([lng, lat]) => ({ lng, lat }))),
        ]
        if (points.length) updatePosition(points, { zoom: 16, type: 'manual' })
    }

    function updateDisplay() {
        // The filters are the map page's: every other page shows the whole network.
        const onMap = currentContext.value === 'map'
        const showsVehicle = (v: BusVehicle) => !onMap || (showVehicles.value && isPicked(pickedVehicleIds.value, v.id, [v.lineId]))
        vehicles.value = onMap ? rawVehicles.value.filter(showsVehicle) : onThisPage(rawVehicles.value)

        // Forget the chosen bus when the filters hide it (not when one answer misses it)
        if (selectedVehicle.value && !showsVehicle(selectedVehicle.value)) {
            selectedVehicle.value = null
            highlightVehicleId.value = null
        }

        if (onMap) stops.value = showStops.value ? allStops.value.filter(s => isPicked(pickedStopIds.value, s.id, s.lines)) : []
        else if (allStops.value.length) stops.value = allStops.value
    }

    // ===== MapPreview Registration =====
    const activeMapPreviewElement = ref<HTMLElement | null>(null)

    let ro: ResizeObserver | null = null;
    if (typeof window !== 'undefined' && window.ResizeObserver) {
        ro = new ResizeObserver(() => {
            if (hasPageMapPreview.value && !isFullscreen.value) {
                windowLayoutVersion.value++
            }
        });
    }

    function registerMapPreview(el?: HTMLElement) {
        hasPageMapPreview.value = true
        if (el) {
            activeMapPreviewElement.value = el
            if (ro) {
                ro.disconnect()
                ro.observe(el)
            }
        }
    }

    function unregisterMapPreview(el?: HTMLElement) {
        if (el && activeMapPreviewElement.value === el) {
            activeMapPreviewElement.value = null
            if (ro) ro.disconnect()
            // Don't set hasPageMapPreview to false here, because another MapPreview might have just mounted
            // We'll let the mounting MapPreview handle the state, or we could check if active is null
            hasPageMapPreview.value = false
        } else if (!el) {
            hasPageMapPreview.value = false
            if (ro) ro.disconnect()
        }
    }

    return {
        // State
        center,
        zoom,
        rotation,
        pitch,
        stops,
        allStops,
        rawVehicles,
        vehicles,
        vehiclesReceivedAt,
        vehiclesAsked,
        vehiclesLoading,
        highlightStopId,
        highlightLineId,
        highlightVehicleId,
        routeOrigin,
        routeDestination,
        isInteractive,
        isFullscreen,
        isExitingFullscreen,
        isTransitioning,
        fullscreenExitRect,
        showControls,
        hasPageMapPreview,
        mapInstance,
        positionEvent,
        currentContext,
        currentContextId,
        forceAnimations,
        mapStyle,

        filterLineIds,
        allLinesPicked,
        startWithAllLines,
        pickedStopIds,
        pickedVehicleIds,
        pickedClosureIds,
        showStops,
        showVehicles,
        showRoutes,
        onlyBuses,
        stopPageLines,
        headingToStop,
        showUserLocationButton,

        // Actions
        setMapState,
        updatePosition,
        updatePositionWithMapPreviewContainer,
        focusOnStop,
        focusOnLine,
        showAllStops,
        setFullscreen,
        reset,
        clearHighlight,
        vehicleClick,
        updateFollowedVehicle,
        updateVehiclesGlobal,
        selectedVehicle,
        selectedTrip,
        followingVehicle,
        followVehicle,
        closeVehicle,
        waitingStop,
        showWaitedBus,
        requestWaitedBus,
        closures,
        drawnClosures,
        showClosures,
        selectedClosureId,
        selectedClosure,
        loadClosures,
        focusClosure,
        closeClosure,
        leaveDetails,
        isWide,
        selectedRoute,
        selectRoute,
        linesToDraw,
        setLines,
        lineShapes,

        // Context Handlers
        fetchLineGeometry,
        preloadAllLineGeometries,
        setContextToHomePage,
        setContextToStopPage,
        setContextToLinePage,
        setContextToMapPage,
        setContextToStopsListPage,
        setContextToLinesListPage,
        setContextToRoutePage,
        setRouteOrigin,
        setRouteDestination,
        swapRoutePoints,
        clearContext,

        toggleShowStops,
        toggleShowVehicles,
        toggleShowRoutes,
        setFilterLineIds,
        setPicks,
        updateDisplay,
        registerMapPreview,
        unregisterMapPreview,
        updateMapToUserLocation,
        activeMapPreviewElement,
        windowLayoutVersion,
        userCameraVersion,
        markUserMovedMap,
        cameraAway,
        recenterVersion,
        creditsRead,
        canRecenter,
        recenter,
    }
})
