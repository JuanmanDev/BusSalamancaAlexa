<script setup lang="ts">
import type { BusStop, BusLine } from '~/types/bus'

const route = useRoute()
const router = useRouter()
const localePath = useLocalePath()
const storage = useStorage()
const mapStore = useMapStore()

const lineId = computed(() => route.params.id as string)

const { t, locale } = useI18n()

// Load data
const { data: allLines, status: linesStatus } = await useBusLines()

const { data: allStops, status: stopsStatus } = await useBusStops()

const lineInfo = computed(() => {
  const lines = allLines.value as BusLine[] | null
  return lines?.find(l => l.id === lineId.value)
})

// Stops on this line - filter by stops that include this lineId
const lineStops = computed((): BusStop[] => {
  const stops = allStops.value as BusStop[] | null
  if (!stops) return []
  
  const filtered = stops.filter(s => {
    if (!s.lines || !Array.isArray(s.lines)) return false
    return s.lines.includes(lineId.value)
  })
  
  // Sort numerically by stop id
  return filtered.sort((a, b) => parseInt(a.id) - parseInt(b.id))
})

// Parse route name
function getRouteParts(name: string): { origin: string; destination: string } | null {
  const parts = name.split(' - ')
  if (parts.length >= 2 && parts[0]) {
    return {
      origin: parts[0].trim(),
      destination: parts.slice(1).join(' - ').trim()
    }
  }
  return null
}

const routeParts = computed(() => lineInfo.value ? getRouteParts(lineInfo.value.name) : null)

// Set page meta
const lineTitle = computed(() => lineInfo.value
  ? `${t('search_modal.line')} ${lineId.value} ${lineInfo.value.name} - ${t('index.title')}`
  : `${t('search_modal.line')} ${lineId.value} - ${t('index.title')}`)
const lineDescription = computed(() => `${t('line_detail.stops_list')} - ${t('search_modal.line')} ${lineId.value}${lineInfo.value ? ` ${lineInfo.value.name}` : ''}, Salamanca. ${t('index.subtitle')}.`)
useSeoMeta({
  title: lineTitle,
  description: lineDescription,
  ogTitle: lineTitle,
  ogDescription: lineDescription,
})
useBreadcrumbs(computed(() => [
  { name: t('nav.home'), path: localePath('/') },
  { name: t('nav.lines'), path: localePath('/lines') },
  { name: lineInfo.value ? `${t('search_modal.line')} ${lineId.value} ${lineInfo.value.name}` : `${t('search_modal.line')} ${lineId.value}` },
]))
// A bus line is a public transport route: saying so lets search engines relate it to the stops
// it calls at, which are already published as BusStop on their own pages.
useHead({
  script: [{
    type: 'application/ld+json',
    innerHTML: computed(() => lineInfo.value ? JSON.stringify({
      '@context': 'https://schema.org',
      '@type': 'BusTrip',
      name: `${t('search_modal.line')} ${lineId.value} ${lineInfo.value.name}`,
      identifier: lineId.value,
      provider: { '@type': 'Organization', name: 'Salamanca de Transportes' },
      ...(lineStops.value.length
        ? {
          itinerary: lineStops.value.map((stop, index) => ({
            '@type': 'BusStop',
            position: index + 1,
            name: stop.name,
            identifier: stop.id,
            ...(stop.latitude && stop.longitude
              ? { geo: { '@type': 'GeoCoordinates', latitude: stop.latitude, longitude: stop.longitude } }
              : {}),
          })),
        }
        : {}),
    }) : ''),
  }],
})

// Favorite toggle
const isFavorite = computed(() => storage.isFavorite('line', lineId.value))

function toggleFavorite() {
  if (lineInfo.value) {
    storage.toggleFavorite('line', lineId.value, lineInfo.value.name)
  }
}

function goToStop(stop: BusStop) {
  storage.addRecent('stop', stop.id, stop.name)
  router.push(localePath(`/stop/${stop.id}`))
}

// Vehicles for this line (from store)
const lineVehicles = computed(() => 
  mapStore.vehicles.filter((v: any) => v.lineId === lineId.value)
)

const isRefreshing = computed(() => mapStore.vehiclesLoading)

// Set map context on mount
onMounted(async () => {
  if (lineInfo.value) {
    storage.addRecent('line', lineId.value, lineInfo.value.name)
  }
  await mapStore.setContextToLinePage(lineId.value)
  
  // Ensure we fetch stops if not present (for the computed)
  const stops = allStops.value as BusStop[] | null
  if (!stops || stops.length === 0) {
    const busService = useBusService()
    allStops.value = (await busService.fetchStops()) as any
  }
})

// Handle line ID changes (navigation between lines)
watch(lineId, async (newId) => {
  const lines = allLines.value as BusLine[] | null
  const line = lines?.find(l => l.id === newId)
  if (line) {
    storage.addRecent('line', newId, line.name)
  }
  await mapStore.setContextToLinePage(newId)

  // Ensure we fetch stops if not present (for the computed)
  const stops2 = allStops.value as BusStop[] | null
  if (!stops2 || stops2.length === 0) {
    const busService = useBusService()
    allStops.value = (await busService.fetchStops()) as any
  }
})

// Street closures along the line today, with the stops they touch (the server does the geometry).
interface LineClosure { street: string, from: string, until: string, stopIds: string[] }
const { data: closuresData } = await useFetch<LineClosure[]>(() => `/api/bus/line/${encodeURIComponent(lineId.value)}/closures`, {
  key: computed(() => `line-closures-${lineId.value}`),
  default: () => [],
})
const closures = computed(() => closuresData.value ?? [])
const stopsNearClosure = computed(() => new Set(closures.value.flatMap(c => c.stopIds)))
function formatDay(day: string): string {
  return new Intl.DateTimeFormat(locale.value, { day: 'numeric', month: 'long' }).format(Date.parse(`${day}T12:00:00`))
}

const isLoading = computed(() => 
  linesStatus.value === 'pending' || stopsStatus.value === 'pending'
)
</script>

<template>
  <div class="md:flex md:min-h-full" v-track-view="{ id: 'line_detail_page', data: { lineId: lineId } }">
    <!-- MapPreview: inline on mobile, left sticky on desktop -->
    <div class="md:flex-1 md:sticky md:top-16 md:h-[calc(100vh-4rem)] shrink-0 md:order-first z-0">
      <MapPreview height="h-[50vh] md:h-full" />
    </div>

    <!-- Content (right side on desktop) -->
    <div class="w-full md:w-[400px] lg:w-[450px] shrink-0 flex flex-col pointer-events-auto relative z-10">
      <!-- Content -->
      <div class="px-4 py-4 space-y-4 flex-1 flex flex-col">

        <!-- Loading -->
        <div v-if="isLoading" class="glass-card p-6">
          <LoadingSpinner size="lg" :text="$t('line_detail.loading')" />
        </div>

        <template v-else>
          <!-- Header card -->
          <div class="glass-card p-5">
            <!-- Breadcrumb -->
            <div class="flex items-center gap-2 text-sm text-gray-500 dark:text-gray-400 mb-3 relative">
              <NuxtLink :to="localePath('/lines')" class="hover:text-primary-500 transition-colors" v-track-click="'line_detail_breadcrumb_lines'">{{ $t('nav.lines') }}</NuxtLink>
              <UIcon name="i-lucide-chevron-right" class="w-4 h-4" />
              <span>{{ $t('search_modal.lines') }} {{ lineId }}</span>

              <button
                class="p-3 rounded-xl transition-all bg-white/80 dark:bg-gray-800/80 hover:bg-white dark:hover:bg-gray-800 shrink-0 absolute right-0 top-0"
                :class="isFavorite ? 'text-amber-500' : 'text-gray-400'"
                v-track-click="{ id: 'line_detail_toggle_favorite', data: { lineId: lineId, isFavorite: !isFavorite } }"
                @click="toggleFavorite"
              >
                <UIcon 
                  name="i-lucide-star"
                  :class="isFavorite ? 'fill-current' : ''"
                  class="w-5 h-5"
                />
              </button>
            </div>

            <!-- Line info -->
            <div class="flex items-start gap-4">
              <div 
                class="w-16 h-16 rounded-2xl flex items-center justify-center text-white shadow-lg shrink-0"
                :class="getLineColor(lineId)"
                :style="{ viewTransitionName: `line-${lineId}` }"
              >
                <span 
                  class="text-3xl font-bold"
                  :style="{ viewTransitionName: `line-number-${lineId}` }"
                >
                  {{ lineId }}
                </span>
              </div>

              <div class="flex-1 min-w-0">
                <template v-if="routeParts">
                  <p 
                    class="text-xl font-bold text-gray-900 dark:text-white"
                    :style="{ viewTransitionName: `line-name-${lineId}` }"
                  >
                    {{ routeParts.origin }}
                  </p>
                  <div class="flex items-center gap-2 text-gray-500 dark:text-gray-400">
                    <UIcon name="i-lucide-arrow-right" class="w-4 h-4 shrink-0" />
                    <p class="truncate">{{ routeParts.destination }}</p>
                  </div>
                </template>
                <p 
                  v-else
                  class="text-xl font-bold text-gray-900 dark:text-white"
                >
                  {{ lineInfo?.name || `${$t('search_modal.lines')} ${lineId}` }}
                </p>

                <!-- Stats -->
                <div class="flex items-center gap-4 mt-3 text-sm">
                  <div class="flex items-center gap-1.5 text-gray-600 dark:text-gray-400">
                    <UIcon name="i-lucide-map-pin" class="w-4 h-4" />
                    <span>{{ lineStops.length }} {{ $t('line_detail.stops_count') }}</span>
                  </div>
                  <div class="flex items-center gap-1.5">
                    <UIcon 
                      name="i-lucide-bus" 
                      class="w-4 h-4"
                      :class="lineVehicles.length > 0 ? 'text-green-500' : 'text-gray-400'"
                    />
                    <span :class="lineVehicles.length > 0 ? 'text-green-600 dark:text-green-400 font-medium' : 'text-gray-500'">
                      {{ lineVehicles.length }} {{ lineVehicles.length === 1 ? $t('line_detail.active_bus') : $t('line_detail.active_buses') }}
                    </span>
                    <UIcon 
                      v-if="isRefreshing"
                      name="i-lucide-refresh-cw" 
                      class="w-3.5 h-3.5 text-gray-400 animate-spin"
                    />
                  </div>
                </div>
              </div>

            </div>
          </div>

          <!-- Street closures along the line -->
          <div v-if="closures.length" class="glass-card p-5">
            <h2 class="text-lg font-semibold text-gray-900 dark:text-white mb-3 flex items-center gap-2">
              <UIcon name="i-lucide-construction" class="w-5 h-5 text-amber-600 dark:text-amber-400" aria-hidden="true" />
              {{ $t('line_detail.closures_title') }}
            </h2>
            <ul class="space-y-1">
              <li
                v-for="closure in closures"
                :key="closure.street + closure.from"
                class="flex items-start gap-1.5 text-sm text-amber-700 dark:text-amber-400"
              >
                <UIcon name="i-lucide-construction" class="w-3.5 h-3.5 mt-1 shrink-0" aria-hidden="true" />
                <span>{{ $t('line_detail.closure_item', { street: closure.street, date: formatDay(closure.until) }) }}</span>
              </li>
            </ul>
            <p class="mt-3 text-xs text-gray-500 dark:text-gray-400">{{ $t('line_detail.closures_note') }}</p>
          </div>

          <!-- Stops list -->
          <div class="glass-card p-5 flex-1 flex flex-col md:min-h-0">
            <h2 class="text-lg font-semibold text-gray-900 dark:text-white mb-4 flex items-center gap-2">
              <UIcon name="i-lucide-list" class="w-5 h-5 text-primary-500" />
              {{ $t('line_detail.stops_list') }} ({{ lineStops.length }})
            </h2>

            <div v-if="lineStops.length === 0" class="text-center py-8 text-gray-500">
              <UIcon name="i-lucide-map-pin-off" class="w-10 h-10 mx-auto mb-3 opacity-50" />
              <p>{{ $t('line_detail.no_stops') }}</p>
            </div>

            <div v-else class="space-y-2 max-h-96 md:max-h-none flex-1 overflow-y-auto">
              <button
                v-for="(stop, index) in lineStops"
                :key="stop.id"
                class="w-full flex items-center gap-3 p-3 bg-white/80 dark:bg-gray-800/80 rounded-lg hover:bg-white dark:hover:bg-gray-800 transition-all text-left"
                v-track-click="{ id: 'line_detail_click_stop', data: { lineId: lineId, stopId: stop.id } }"
                @click="goToStop(stop)"
              >
                <!-- Stop number in route -->
                <div class="w-8 h-8 rounded-full bg-primary-100 dark:bg-primary-900/50 flex items-center justify-center shrink-0">
                  <span class="text-sm font-bold text-primary-600 dark:text-primary-400">
                    {{ index + 1 }}
                  </span>
                </div>

                <div class="flex-1 min-w-0">
                  <p class="font-medium text-gray-900 dark:text-white truncate">
                    {{ stop.name }}
                  </p>
                  <p class="text-xs text-gray-500">{{ $t('search_modal.stop') }} {{ stop.id }}</p>
                </div>

                <UIcon
                  v-if="stopsNearClosure.has(stop.id)"
                  name="i-lucide-construction"
                  class="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0"
                  :title="$t('line_detail.near_closure')"
                  :aria-label="$t('line_detail.near_closure')"
                />
                <UIcon name="i-lucide-chevron-right" class="w-4 h-4 text-gray-400 shrink-0" />
              </button>
            </div>
          </div>

        </template>
      </div>
    </div>
  </div>
</template>
