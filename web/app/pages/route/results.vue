<script setup lang="ts">
import type { BusStop, RouteLine, RouteOption, RouteSegment } from '~/types/bus'

const route = useRoute()
const router = useRouter()
const { findRoutes } = useRouting()
const { fetchStops } = useBusService()
const { userLocation } = useGeolocation()
const mapStore = useMapStore()
const { t, locale } = useI18n()

useRobotsRule('noindex, follow')
usePageSeo({ title: () => `${t('route.title')} - ${t('index.title')}`, description: () => t('seo.route_description') })
const localePath = useLocalePath()

const isLoading = ref(true)
const error = ref<string | null>(null)
const routes = shallowRef<RouteOption[]>([])
const selectedRouteId = ref<string | null>(null)

// Computed for the currently selected route
const selectedRoute = computed(() => routes.value.find(r => r.id === selectedRouteId.value))

onMounted(async () => {
    // Set map context on mount
    await mapStore.setContextToRoutePage()
    await calculateRoutes()
})

async function calculateRoutes() {
    isLoading.value = true
    error.value = null
    
    try {
        const originQuery = route.query.origin as string
        const destQuery = route.query.destination as string
        
        let origin: { lat: number; lng: number; name?: string } | null = null
        let destination: { lat: number; lng: number; name?: string } | null = null
        
        const allStops = await fetchStops()
        
        // Helper to parse location string
        const parseLoc = (query: string, name?: string) => {
            if (query && query.startsWith('loc:')) {
                const [lat, lng] = query.substring(4).split(',').map(Number)
                if (lat && lng && !isNaN(lat) && !isNaN(lng)) {
                    return { lat, lng, name: name || 'Ubicación seleccionada' }
                }
            }
            return null
        }

        // 1. Resolve Origin
        if (originQuery === 'user') {
            if (userLocation.value) {
                origin = { lat: userLocation.value.lat, lng: userLocation.value.lng, name: t('route_results.your_location') }
            } else {
                 // Try to get location?
                 error.value = t('route_results.location_error')
                 return
            }
        } else {
             const loc = parseLoc(originQuery, route.query.originName as string || t('route_results.selected_location'))
             if (loc) {
                 origin = loc
             } else {
                 const stop = findStop(originQuery, allStops)
                 if (stop && stop.latitude && stop.longitude) {
                     origin = { lat: stop.latitude, lng: stop.longitude, name: stop.name }
                 }
             }
        }
        
        // 2. Resolve Destination
        const destLoc = parseLoc(destQuery, route.query.destinationName as string || t('route_results.selected_location'))
        if (destLoc) {
            destination = destLoc
        } else {
            const stop = findStop(destQuery, allStops)
            if (stop && stop.latitude && stop.longitude) {
                 destination = { lat: stop.latitude, lng: stop.longitude, name: stop.name }
            } else {
                // TODO: Geocoding or "Select on Map" fallback
                error.value = t('route_results.stop_not_found').replace('{query}', destQuery)
                // return // For now fail if not found
            }
        }
        
        // Mocking destination if not found for testing? 
        // No, let's just use the first stop if destQuery is "test"
        if (!destination && destQuery === 'test' && allStops.length > 0) {
            const s = allStops[10]!
            destination = { lat: s.latitude!, lng: s.longitude!, name: s.name }
        }
        
        if (origin && destination) {
            routes.value = await findRoutes(origin, destination)
            if (routes.value.length > 0) {
                selectRoute(routes.value[0]!.id)
            } else {
                error.value = t('route_results.no_routes')
            }
        } else if (!destination && !error.value) {
             error.value = t('route_results.invalid_destination')
        }
        
    } catch (e) {
        console.error(e)
        error.value = t('route_results.calc_error')
    } finally {
        isLoading.value = false
    }
}

function findStop(query: string, stops: BusStop[]) {
    if (!query) return undefined
    const q = query.toLowerCase()
    return stops.find(s => s.name.toLowerCase().includes(q) || s.id === q)
}

function selectRoute(id: string) {
    selectedRouteId.value = id
    
    // Visualize on map
    const r = routes.value.find(route => route.id === id)
    if (!r) return
    
    // Delegate to store to handle visualization and positioning
    mapStore.selectRoute(r)
}

function getSegmentIcon(type: string) {
    if (type === 'walk') return 'i-lucide-footprints'
    if (type === 'bus') return 'i-lucide-bus'
    return 'i-lucide-clock'
}

function getSegmentColor(type: string, lineId?: string) {
    if (type === 'walk') return 'text-gray-500 dark:text-gray-400 bg-gray-100 dark:bg-gray-800'
    if (type === 'bus' && lineId) return 'text-white ' + getLineColor(lineId)
    return 'text-gray-500 dark:text-gray-400'
}

/** Lines that do a bus leg, the planned one first. */
function linesOf(segment: RouteSegment): RouteLine[] {
    return segment.lines?.length ? segment.lines : segment.lineId ? [{ id: segment.lineId, stops: 0 }] : []
}

const clock = computed(() => new Intl.DateTimeFormat(locale.value, { hour: '2-digit', minute: '2-digit' }))
function formatTime(at: number | Date) {
    return clock.value.format(at)
}

function formatDistance(meters: number) {
    if (meters >= 1000) {
        return (meters / 1000).toFixed(1) + ' km'
    }
    return Math.round(meters) + ' m'
}

</script>

<template>
  <div class="md:flex md:min-h-full">
    <!-- MapPreview: inline on mobile, left sticky on desktop -->
    <div class="md:flex-1 md:sticky md:top-16 md:h-[calc(100vh-4rem)] shrink-0 md:order-first z-0">
      <MapPreview height="h-[38vh] md:h-full" />
    </div>

    <!-- Content (right side on desktop) -->
    <div class="w-full md:w-[400px] lg:w-[450px] shrink-0 p-2.5 md:p-0 md:h-[calc(100vh-4rem)] flex flex-col pointer-events-auto relative z-10">
      <UCard :ui="{ body: 'flex-1 overflow-hidden flex flex-col h-full p-2.5 sm:p-4', header: 'px-2.5 py-1.5 sm:px-4 sm:py-3' }" class="shadow-xl ring-1 ring-gray-200 dark:ring-gray-700 backdrop-blur-md bg-white/90 dark:bg-gray-900/90 w-full max-w-md mx-auto flex flex-col mt-0 h-fit md:h-full md:max-h-none md:max-w-none md:rounded-none">
                <template #header>
                    <div class="flex items-center gap-3">
                        <UButton icon="i-lucide-arrow-left" variant="ghost" color="neutral" :aria-label="$t('estimates.back')" @click="router.back()" />
                        <h1 class="font-bold text-lg">{{ $t('route_results.options') }}</h1>
                    </div>
                </template>
                
                <div v-if="isLoading" class="py-4 text-center">
                    <RouteCalculationLoader 
                        :origin="route.query.origin as string"
                        :destination="route.query.destination as string"
                        :originName="route.query.originName as string"
                        :destinationName="route.query.destinationName as string"
                    />
                </div>
                
                <div v-else-if="error" class="py-6 text-center text-red-500">
                    <UIcon name="i-lucide-alert-circle" class="w-8 h-8 mx-auto mb-2" />
                    <p>{{ error }}</p>
                    <UButton :label="$t('route_results.try_again')" variant="ghost" class="mt-2" @click="calculateRoutes" />
                </div>
                
                <div v-else class="space-y-2.5 md:space-y-4 md:flex-1 md:overflow-y-auto md:pr-2 custom-scrollbar">
                    <div 
                        v-for="option in routes" 
                        :key="option.id"
                        class="p-3 rounded-xl border cursor-pointer transition-all"
                        :class="selectedRouteId === option.id ? 'border-primary-500 border-2 bg-primary-50/80 dark:bg-primary-900/20 shadow-md' : 'border-gray-200 dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-800'"
                        @click="selectRoute(option.id)"
                    >
                        <!-- Header: Duration + Arrival -->
                        <div class="flex justify-between items-baseline mb-2">
                             <div class="flex items-center gap-2">
                                <span class="text-xl font-bold dark:text-white">{{ Math.ceil(option.totalDuration) }} min</span>
                                <span class="text-xs text-gray-400">({{ formatTime(option.arrivalTime) }})</span>
                             </div>
                             <div class="flex items-center gap-2 text-sm text-gray-500 dark:text-gray-400">
                                <span>{{ formatDistance(option.walkingDistance) }}</span>
                                <UIcon name="i-lucide-footprints" class="w-3 h-3" />
                             </div>
                        </div>
                        
                        <!-- The whole trip at a glance: walks, and every line that does each ride -->
                        <ol class="flex flex-wrap items-center gap-x-1 gap-y-1.5">
                            <li v-for="(segment, idx) in option.segments" :key="idx" class="flex items-center gap-1">
                                <UIcon v-if="idx > 0" name="i-lucide-chevron-right" class="w-3.5 h-3.5 text-gray-400 rtl:rotate-180" aria-hidden="true" />
                                <span v-if="segment.type === 'walk'" class="inline-flex items-center gap-0.5 text-xs text-gray-500 dark:text-gray-400">
                                    <UIcon name="i-lucide-footprints" class="w-4 h-4" :aria-label="$t('route.instruction_walk')" />
                                    {{ Math.max(1, Math.round(segment.duration)) }}'
                                </span>
                                <span v-else class="inline-flex items-center gap-1">
                                    <span
                                        v-for="line in linesOf(segment)"
                                        :key="line.id"
                                        class="min-w-7 h-7 px-1.5 rounded-md inline-flex items-center justify-center text-white text-sm font-bold"
                                        :class="[getLineColor(line.id), { 'opacity-75': line.id !== segment.lineId }]"
                                        :aria-label="$t('map.line_single', { id: line.id })"
                                    >{{ line.id }}</span>
                                </span>
                            </li>
                        </ol>

                        <!-- Detailed Steps (Only if selected) -->
                        <div v-if="selectedRouteId === option.id" class="mt-4 space-y-3 relative">
                            <!-- Vertical line connector -->
                            <div class="absolute left-3.5 top-2 bottom-6 w-0.5 bg-gray-200 dark:bg-gray-700"></div>
                            
                            <!-- Origin -->
                             <div class="relative flex gap-3 text-sm">
                                <div class="relative z-10 w-7 h-7 bg-blue-500 rounded-full flex items-center justify-center shrink-0 border-2 border-white dark:border-gray-900 text-white">
                                    <UIcon name="i-lucide-circle" class="w-3 h-3 fill-current" />
                                </div>
                                <div class="pt-1">
                                    <p class="font-medium dark:text-white">{{ $t('route_results.start') }}</p>
                                </div>
                             </div>

                            <div v-for="(segment, idx) in option.segments" :key="idx" class="relative flex gap-3 text-sm pt-2">
                                <!-- Icon -->
                                <div 
                                    class="relative z-10 w-7 h-7 rounded-full flex items-center justify-center shrink-0 border-2 border-white dark:border-gray-900"
                                    :class="getSegmentColor(segment.type, segment.lineId)"
                                >
                                    <UIcon :name="getSegmentIcon(segment.type)" class="w-4 h-4" />
                                </div>
                                
                                <div class="pb-1">
                                    <p class="font-medium dark:text-white">
                                        {{ segment.type === 'walk' ? $t('route.instruction_walk') : $t('map.line_single', { id: segment.lineId }) }}
                                    </p>
                                    <p class="text-xs text-gray-500 dark:text-gray-400">
                                        {{ segment.duration.toFixed(0) }} min · {{ formatDistance(segment.distance) }}
                                        <span v-if="segment.type === 'bus' && segment.lines?.length">{{ ` · ${$t('line_detail.stops_n', segment.lines[0]!.stops)}` }}</span>
                                        <span v-if="segment.type === 'bus' && (segment.wait ?? 0) >= 1">{{ ` · ${$t('route_results.wait', { min: Math.round(segment.wait!) })}` }}</span>
                                    </p>
                                    <p v-if="segment.type === 'bus'" class="text-xs text-gray-500 dark:text-gray-400">
                                        <span>{{ $t('route_results.from_to', { from: segment.from.name, to: segment.to.name }) }}</span>
                                    </p>
                                    <div v-if="linesOf(segment).length > 1" class="mt-1.5">
                                        <p class="text-xs font-medium text-gray-700 dark:text-gray-300">{{ $t('route_results.any_line') }}</p>
                                        <ul class="mt-1 flex flex-wrap gap-1.5">
                                            <li v-for="line in linesOf(segment)" :key="line.id">
                                                <NuxtLink
                                                    :to="localePath(`/line/${line.id}`)"
                                                    class="inline-flex items-center gap-1.5 rounded-md bg-white/80 dark:bg-gray-800/80 pe-2 text-xs text-gray-600 dark:text-gray-300 ring-1 ring-gray-200 dark:ring-gray-700"
                                                    @click.stop
                                                >
                                                    <span class="min-w-7 h-7 px-1.5 rounded-md inline-flex items-center justify-center text-white text-sm font-bold" :class="getLineColor(line.id)" :data-vt-badge="`line:${line.id}`">{{ line.id }}</span>
                                                    <span class="tabular-nums">{{ line.nextAt ? formatTime(line.nextAt) : $t('line_detail.stops_n', line.stops) }}</span>
                                                </NuxtLink>
                                            </li>
                                        </ul>
                                    </div>
                                </div>
                            </div>
                            
                             <!-- Destination Flag -->
                             <div class="relative flex gap-3 text-sm pt-2">
                                <div class="relative z-10 w-7 h-7 bg-red-500 rounded-full flex items-center justify-center shrink-0 border-2 border-white dark:border-gray-900 text-white">
                                    <UIcon name="i-lucide-map-pin" class="w-4 h-4" />
                                </div>
                                <div class="pt-1">
                                    <p class="font-medium dark:text-white">{{ $t('route_results.arrival') }}</p>
                                </div>
                             </div>
                        </div>
                        
                        <!-- Brief Summary (If not selected) -->
                        <div v-else class="mt-1.5 text-xs text-gray-500 dark:text-gray-400 flex items-center gap-2">
                            <span>{{ option.segments.some(s => s.type === 'bus') ? `${option.transfers} ${$t('route_results.transfers')}` : $t('route_results.walk_only') }}</span>
                        </div>
                    </div>
                </div>
            </UCard>
        </div>
    </div>
</template>

<style scoped>
.custom-scrollbar::-webkit-scrollbar {
    width: 6px;
}
.custom-scrollbar::-webkit-scrollbar-track {
    background: transparent;
}
.custom-scrollbar::-webkit-scrollbar-thumb {
    background-color: rgba(156, 163, 175, 0.5);
    border-radius: 20px;
}
</style>
