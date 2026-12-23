<script setup lang="ts">
import type { BusStop, BusLine } from '~/types/bus'

const route = useRoute()
const router = useRouter()
const localePath = useLocalePath()
const storage = useStorage()
const mapStore = useMapStore()

const lineId = computed(() => route.params.id as string)

const { t } = useI18n()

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

// Some lines (night, reinforcements) are only known from the stops that name them. An empty
// catalogue says nothing: SIRI has none at night.
if (allLines.value?.length && allStops.value?.length && !lineInfo.value && !lineStops.value.length) {
  throw createError({ statusCode: 404, statusMessage: 'Line not found', fatal: true })
}

/** The stops in the order the bus calls at them, once per direction. */
const directions = computed(() => {
  const byId = new Map(lineStops.value.map(stop => [stop.id, stop]))
  const known = mainDirections(lineInfo.value?.directions ?? []).map(direction => ({
    id: direction.id,
    name: direction.name.replace(/\s*\(\d+\)/g, '').replace(/\s*(?:&gt;|>)\s*/g, ' → '),
    stops: direction.stops.map(stop => byId.get(stop.id)).filter((stop): stop is BusStop => !!stop),
  })).filter(direction => direction.stops.length)
  return known.length ? known : [{ id: 'all', name: '', stops: lineStops.value }]
})

// Set page meta
usePageSeo({
  title: () => lineInfo.value
    ? t('seo.line_title', { id: lineId.value, name: lineInfo.value.name })
    : `${t('search_modal.line')} ${lineId.value} - ${t('index.title')}`,
  description: () => lineInfo.value
    ? t('seo.line_description', { id: lineId.value, name: lineInfo.value.name, count: lineStops.value.length })
    : `${t('line_detail.stops_list')} - ${t('search_modal.line')} ${lineId.value}, Salamanca. ${t('index.subtitle')}.`,
  image: () => lineInfo.value ? `/og/line/${lineId.value}.jpg` : '/og/home.jpg',
})
useBreadcrumbs(computed(() => [
  { name: t('nav.home'), path: localePath('/') },
  { name: t('nav.lines'), path: localePath('/lines') },
  { name: lineInfo.value ? `${t('search_modal.line')} ${lineId.value} ${lineInfo.value.name}` : `${t('search_modal.line')} ${lineId.value}` },
]))
// Each direction is a trip with its stops in order, so search engines can relate the line to the
// stops it calls at, which are published as BusStop on their own pages.
const siteUrl = (useRuntimeConfig().public.site as { url?: string } | undefined)?.url ?? 'https://bussalamanca.juanman.tech'
useHead({
  script: [{
    type: 'application/ld+json',
    innerHTML: computed(() => {
      if (!lineInfo.value) return ''
      const busStop = (stop: BusStop) => ({
        '@type': 'BusStop',
        name: stop.name,
        identifier: stop.id,
        url: `${siteUrl}${localePath(`/stop/${stop.id}`)}`,
        ...(stop.latitude && stop.longitude
          ? { geo: { '@type': 'GeoCoordinates', latitude: stop.latitude, longitude: stop.longitude } }
          : {}),
      })
      return JSON.stringify({
        '@context': 'https://schema.org',
        '@graph': directions.value.map(direction => ({
          '@type': 'BusTrip',
          name: direction.name || lineInfo.value!.name,
          busNumber: lineId.value,
          provider: { '@type': 'Organization', name: 'Salamanca de Transportes', url: 'https://salamancadetransportes.com' },
          // Without directions the order is not known: only the stops are.
          ...(direction.id !== 'all'
            ? { departureBusStop: busStop(direction.stops[0]!), arrivalBusStop: busStop(direction.stops.at(-1)!) }
            : {}),
          itinerary: direction.stops.map(busStop),
        })),
      })
    }),
  }],
})

// Favorite toggle
// Favourites live on the device: the server cannot know them, so they show once mounted.
const mounted = useMounted()
const isFavorite = computed(() => mounted.value && storage.isFavorite('line', lineId.value))

function toggleFavorite() {
  if (lineInfo.value) {
    storage.toggleFavorite('line', lineId.value, lineInfo.value.name)
  }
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
interface LineClosure { id: string, street: string, from: string, until: string, stopIds: string[] }
const { data: closuresData } = await useFetch<LineClosure[]>(() => `/api/bus/line/${encodeURIComponent(lineId.value)}/closures`, {
  key: computed(() => `line-closures-${lineId.value}`),
  default: () => [],
  // Never waited for: the screen stands still until the new page is ready.
  lazy: true,
})
const closures = computed(() => closuresData.value ?? [])
const stopsNearClosure = computed(() => new Set(closures.value.flatMap(c => c.stopIds)))

const isLoading = computed(() => 
  linesStatus.value === 'pending' || stopsStatus.value === 'pending'
)
</script>

<template>
  <div class="md:flex md:min-h-full" v-track-view="{ id: 'line_detail_page', data: { lineId: lineId } }">
    <!-- MapPreview: inline on mobile, left sticky on desktop -->
    <div class="md:flex-1 md:sticky md:top-16 md:h-[calc(100vh-4rem)] shrink-0 md:order-first z-0">
      <MapPreview height="h-[40vh] md:h-full" />
    </div>

    <!-- Content (right side on desktop) -->
    <div class="w-full md:w-[400px] lg:w-[450px] shrink-0 flex flex-col pointer-events-auto relative z-10 page-column">
      <!-- Content -->
      <div class="px-2.5 py-2.5 md:p-4 space-y-2.5 md:space-y-4 flex-1 flex flex-col">

        <!-- Loading -->
        <div v-if="isLoading" class="glass-card p-6">
          <LoadingSpinner size="lg" :text="$t('line_detail.loading')" />
        </div>

        <template v-else>
          <!-- Header card -->
          <div class="glass-card p-3 md:p-5" :data-vt-card="`line:${lineId}`">
            <!-- Breadcrumb -->
            <div class="flex items-center gap-2 text-sm text-gray-500 dark:text-gray-400 mb-1.5">
              <NuxtLink :to="localePath('/lines')" class="hover:text-primary-500 transition-colors" v-track-click="'line_detail_breadcrumb_lines'">{{ $t('nav.lines') }}</NuxtLink>
              <UIcon name="i-lucide-chevron-right" class="w-4 h-4" />
              <span>{{ $t('search_modal.line') }} {{ lineId }}</span>

              <button
                class="w-10 h-10 rounded-full flex items-center justify-center border border-gray-300 dark:border-gray-600 transition-colors bg-white/80 dark:bg-gray-800/80 hover:bg-white dark:hover:bg-gray-800 shrink-0 ms-auto"
                :class="isFavorite ? 'text-amber-500' : 'text-gray-400'"
                :aria-pressed="isFavorite"
                :aria-label="isFavorite ? $t('index.remove_favorite') : $t('index.add_favorite')"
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
            <div class="flex items-start gap-3 md:gap-4">
              <div 
                class="w-12 h-12 md:w-16 md:h-16 rounded-xl md:rounded-2xl flex items-center justify-center text-white shadow-lg shrink-0"
                :class="getLineColor(lineId)"
                :data-vt-badge="`line:${lineId}`"
              >
                <span class="text-2xl md:text-3xl font-bold">
                  {{ lineId }}
                </span>
              </div>

              <div class="flex-1 min-w-0">
                <h1 class="sr-only">{{ $t('search_modal.line') }} {{ lineId }} {{ lineInfo?.name }}</h1>
                <div :data-vt="`line:${lineId}`">
                <template v-if="routeParts">
                  <p class="text-lg md:text-xl font-bold text-gray-900 dark:text-white">
                    {{ routeParts.origin }}
                  </p>
                  <div class="flex items-center gap-2 text-gray-500 dark:text-gray-400">
                    <UIcon name="i-lucide-arrow-right" class="w-4 h-4 shrink-0" />
                    <p class="truncate">{{ routeParts.destination }}</p>
                  </div>
                </template>
                <p 
                  v-else
                  class="text-lg md:text-xl font-bold text-gray-900 dark:text-white"
                >
                  {{ lineInfo?.name || `${$t('search_modal.lines')} ${lineId}` }}
                </p>
                </div>

                <!-- Stats -->
                <div class="flex items-center gap-4 mt-1.5 md:mt-3 text-sm">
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
                    <span :class="lineVehicles.length > 0 ? 'text-green-600 dark:text-green-400 font-medium' : 'text-gray-500 dark:text-gray-400'">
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
          <div v-if="closures.length" class="glass-card p-3 md:p-5">
            <h2 class="text-lg font-semibold text-gray-900 dark:text-white mb-2 flex items-center gap-2">
              <UIcon name="i-lucide-construction" class="w-5 h-5 text-amber-600 dark:text-amber-400" aria-hidden="true" />
              {{ $t('line_detail.closures_title') }}
            </h2>
            <ClosureList :closures="closures" />
            <p class="mt-3 text-xs text-gray-500 dark:text-gray-400">{{ $t('line_detail.closures_note') }}</p>
          </div>

          <!-- Stops list -->
          <div class="glass-card p-3 md:p-5 flex-1 flex flex-col md:min-h-0">
            <h2 class="text-lg font-semibold text-gray-900 dark:text-white mb-2 md:mb-4 flex items-center gap-2">
              <UIcon name="i-lucide-list" class="w-5 h-5 text-primary-500" />
              {{ $t('line_detail.stops_list') }} ({{ lineStops.length }})
            </h2>

            <div v-if="lineStops.length === 0" class="text-center py-8 text-gray-500 dark:text-gray-400">
              <UIcon name="i-lucide-map-pin-off" class="w-10 h-10 mx-auto mb-3 opacity-50" />
              <p>{{ $t('line_detail.no_stops') }}</p>
            </div>

            <div v-else class="space-y-1.5 md:space-y-2 max-h-[70vh] md:max-h-none flex-1 overflow-y-auto">
              <template v-for="direction in directions" :key="direction.id">
              <h3 v-if="direction.name" class="px-1 pt-2 first:pt-0 text-sm font-semibold text-gray-600 dark:text-gray-300">{{ direction.name }}</h3>
              <ol class="space-y-1.5">
              <li v-for="(stop, index) in direction.stops" :key="`${index}-${stop.id}`">
              <NuxtLink
                :to="localePath(`/stop/${stop.id}`)"
                prefetch-on="interaction"
                class="flush-row w-full bg-white/80 dark:bg-gray-800/80 hover:bg-white dark:hover:bg-gray-800 transition-colors text-left"
                v-track-click="{ id: 'line_detail_click_stop', data: { lineId: lineId, stopId: stop.id } }"
              >
                <!-- Stop number in route -->
                <div class="flush-badge text-sm bg-primary-100 dark:bg-primary-900/50 text-primary-700 dark:text-primary-400">
                  {{ index + 1 }}
                </div>

                <div class="flush-body">
                  <p class="text-sm font-medium text-gray-900 dark:text-white truncate" :data-vt="`stop:${stop.id}`">
                    {{ stop.name }}
                  </p>
                  <p class="text-xs text-gray-500 dark:text-gray-400">{{ $t('search_modal.stop') }} <span class="inline-block" :data-vt-badge="`stop:${stop.id}`">{{ stop.id }}</span></p>
                </div>

                <UIcon
                  v-if="stopsNearClosure.has(stop.id)"
                  name="i-lucide-construction"
                  class="w-4 h-4 me-1 text-amber-600 dark:text-amber-400 shrink-0 self-center"
                  :title="$t('line_detail.near_closure')"
                  :aria-label="$t('line_detail.near_closure')"
                />
                <UIcon name="i-lucide-chevron-right" class="w-4 h-4 text-gray-400 shrink-0 self-center" />
              </NuxtLink>
              </li>
              </ol>
              </template>
            </div>
          </div>

        </template>
      </div>
    </div>
  </div>
</template>
