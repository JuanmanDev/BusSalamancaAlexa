<script setup lang="ts">
import type { BusStop } from '~/types/bus'

const route = useRoute()
const storage = useStorage()
const mapStore = useMapStore()

const stopId = computed(() => route.params.id as string)
const { t } = useI18n()
const localePath = useLocalePath()
const siteUrl = (useRuntimeConfig().public.site as { url?: string } | undefined)?.url ?? 'https://bussalamanca.juanman.tech'

// Load stop info from cached data
const { data: allStops } = await useBusStops()

const stopInfo = computed(() => {
  const stops = allStops.value as BusStop[] | null
  return stops?.find(s => s.id === stopId.value)
})

// An empty catalogue says nothing (SIRI has none at night); a full one without this stop does.
if (allStops.value?.length && !stopInfo.value) {
  throw createError({ statusCode: 404, statusMessage: 'Stop not found', fatal: true })
}

// Crawlers visit every stop in every language: no live query for them.
if (import.meta.server && !/bot|crawl|spider|slurp/i.test(useRequestHeader('user-agent') ?? '')) {
  await useArrivalsStore().preload(stopId.value)
}

// Set page meta
usePageSeo({
  title: () => stopInfo.value
    ? t('seo.stop_title', { id: stopId.value, name: stopInfo.value.name })
    : `${t('search_modal.stop')} ${stopId.value} - ${t('index.title')}`,
  description: () => stopInfo.value?.lines?.length
    ? t('seo.stop_description', { id: stopId.value, name: stopInfo.value.name, lines: stopInfo.value.lines.join(', ') })
    : `${t('stop_detail.next_arrivals')} - ${t('search_modal.stop')} ${stopId.value}, Salamanca. ${t('index.subtitle')}.`,
  image: () => stopInfo.value ? `/og/stop/${stopId.value}.jpg` : '/og/home.jpg',
})
useBreadcrumbs(computed(() => [
  { name: t('nav.home'), path: localePath('/') },
  { name: t('nav.stops'), path: localePath('/stops') },
  { name: stopInfo.value?.name || `${t('search_modal.stop')} ${stopId.value}` },
]))
useHead({
  script: [{
    type: 'application/ld+json',
    innerHTML: computed(() => stopInfo.value ? JSON.stringify({
      '@context': 'https://schema.org',
      '@type': 'BusStop',
      name: stopInfo.value.name,
      identifier: stopId.value,
      url: `${siteUrl}${localePath(`/stop/${stopId.value}`)}`,
      image: `${siteUrl}/og/stop/${stopId.value}.jpg`,
      address: { '@type': 'PostalAddress', addressLocality: 'Salamanca', addressCountry: 'ES' },
      ...(stopInfo.value.latitude && stopInfo.value.longitude
        ? { geo: { '@type': 'GeoCoordinates', latitude: stopInfo.value.latitude, longitude: stopInfo.value.longitude } }
        : {}),
    }) : ''),
  }],
})

// Live arrivals: subscribed while this page is mounted, polled while it is visible, refreshed as
// soon as it comes back from the background.
const { view: arrivalsView, refresh: refreshArrivals } = useStopArrivals(stopId)

// Closed streets that touch this stop: beside it, or on the way of one of its buses.
const { data: allClosures } = await useRoadClosures()
const closures = computed(() => {
  const lines = new Set(stopInfo.value?.lines ?? [])
  const isBeside = (c: { stopIds: string[] }) => c.stopIds.includes(stopId.value)
  return allClosures.value
    .filter(c => isBeside(c) || c.lines.some(id => lines.has(id)))
    .sort((a, b) => Number(isBeside(b)) - Number(isBeside(a)))
})

// Set map context on mount
onMounted(async () => {
  if (stopInfo.value) {
    storage.addRecent('stop', stopId.value, stopInfo.value.name)
  }
  await mapStore.setContextToStopPage(stopId.value)
})

// Handle stop ID changes (navigation between stops)
watch(stopId, async (newId) => {
  const stops = allStops.value as BusStop[] | null
  const stop = stops?.find(s => s.id === newId)
  if (stop) {
    storage.addRecent('stop', newId, stop.name)
  }
  await mapStore.setContextToStopPage(newId)
})

// Favorite toggle
// Favourites live on the device: the server cannot know them, so they show once mounted.
const mounted = useMounted()
const isFavorite = computed(() => mounted.value && storage.isFavorite('stop', stopId.value))

function toggleFavorite() {
  if (stopInfo.value) {
    storage.toggleFavorite('stop', stopId.value, stopInfo.value.name)
  }
}

// Open in external maps
function openInGoogleMaps() {
  if (stopInfo.value?.latitude && stopInfo.value?.longitude) {
    window.open(
      `https://www.google.com/maps/dir/?api=1&destination=${stopInfo.value.latitude},${stopInfo.value.longitude}`,
      '_blank'
    )
  }
}

function openInAppleMaps() {
  if (stopInfo.value?.latitude && stopInfo.value?.longitude) {
    window.open(
      `https://maps.apple.com/?daddr=${stopInfo.value.latitude},${stopInfo.value.longitude}`,
      '_blank'
    )
  }
}
</script>

<template>
  <div class="md:flex md:min-h-full" v-track-view="{ id: 'stop_detail_page', data: { stopId: stopId } }">
    <!-- MapPreview: inline on mobile, left sticky on desktop -->
    <div class="md:flex-1 md:sticky md:top-16 md:h-[calc(100vh-4rem)] shrink-0 md:order-first z-0">
      <MapPreview height="h-[34vh] md:h-full" />
    </div>

    <StopConnector
      v-if="stopInfo?.longitude && stopInfo.latitude"
      :key="stopId"
      :stop-id="stopId"
      :lng="stopInfo.longitude"
      :lat="stopInfo.latitude"
    />

    <!-- Content (right side on desktop) -->
    <div class="w-full md:w-[400px] lg:w-[450px] shrink-0 flex flex-col md:justify-end space-y-2.5 md:space-y-4 px-2.5 py-2.5 md:p-4 pointer-events-auto relative z-10 page-column">

      <!-- Header card: one row of controls and the name on one line, so the arrivals start high -->
      <div class="glass-card px-3 py-2 md:p-4" :data-vt-card="`stop:${stopId}`">
        <div class="flex items-center gap-1.5 text-sm text-gray-500 dark:text-gray-400">
          <NuxtLink :to="localePath('/stops')" class="hover:text-primary-500 transition-colors" v-track-click="'stop_detail_breadcrumb_stops'">
            {{ $t('nav.stops') }}
          </NuxtLink>
          <UIcon name="i-lucide-chevron-right" class="w-4 h-4 rtl:rotate-180" />
          <span>{{ $t('search_modal.stop') }} {{ stopId }}</span>

          <div class="ms-auto flex items-center gap-2">
            <button
              type="button"
              class="w-10 h-10 rounded-full flex items-center justify-center border transition-colors"
              :class="isFavorite
                ? 'bg-amber-400 border-amber-400 text-white hover:bg-amber-500'
                : 'bg-white/80 dark:bg-gray-800/80 border-gray-300 dark:border-gray-600 text-gray-600 dark:text-gray-300 hover:text-amber-500'"
              :aria-pressed="isFavorite"
              :aria-label="isFavorite ? $t('index.remove_favorite') : $t('index.add_favorite')"
              :title="isFavorite ? $t('index.remove_favorite') : $t('index.add_favorite')"
              v-track-click="{ id: 'stop_detail_toggle_favorite', data: { stopId: stopId, isFavorite: !isFavorite } }"
              @click="toggleFavorite"
            >
              <UIcon name="i-lucide-star" class="w-5 h-5" />
            </button>
          </div>
        </div>

        <div class="mt-1 flex items-center gap-2.5">
          <div
            class="min-w-10 h-10 px-1.5 md:min-w-12 md:h-12 rounded-xl shrink-0 flex items-center justify-center font-bold md:text-lg bg-primary-100 dark:bg-primary-900/50 text-primary-700 dark:text-primary-400"
            :data-vt-badge="`stop:${stopId}`"
            aria-hidden="true"
          >
            {{ stopId }}
          </div>
          <div class="flex-1 min-w-0">
            <ScrollingText
              tag="h1"
              :data-vt="`stop:${stopId}`"
              class="text-lg md:text-xl font-bold text-gray-900 dark:text-white"
              :text="stopInfo?.name || `${$t('search_modal.stop')} ${stopId}`"
            />
          </div>
        </div>
      </div>

      <!-- Arrivals -->
      <div class="glass-card p-3 md:p-5">
        <div class="flex items-center justify-between mb-2 md:mb-4 gap-2">
          <div class="min-w-0">
            <h2 class="text-lg font-semibold text-gray-900 dark:text-white">
              {{ $t('stop_detail.next_arrivals') }}
            </h2>
            <ArrivalsFreshness :view="arrivalsView" />
          </div>

          <UButton
            variant="ghost"
            size="sm"
            icon="i-lucide-refresh-cw"
            :loading="arrivalsView.loading || arrivalsView.refreshing"
            v-track-click="{ id: 'stop_detail_refresh', data: { stopId: stopId } }"
            @click="refreshArrivals"
          >
            {{ $t('stop_detail.refresh') }}
          </UButton>
        </div>
        <BusArrivals :view="arrivalsView" :stop-id="stopId" @retry="refreshArrivals" />
      </div>

      <!-- Closed streets on the way of its buses -->
      <section v-if="closures.length" class="glass-card p-3 md:p-5" aria-labelledby="stop-closures">
        <h2 id="stop-closures" class="font-semibold text-gray-900 dark:text-white mb-2 flex items-center gap-2">
          <UIcon name="i-lucide-construction" class="w-5 h-5 text-amber-600 dark:text-amber-400" aria-hidden="true" />
          {{ $t('closures.at_stop') }}
        </h2>
        <ClosureList :closures="closures" />
        <p class="mt-3 text-xs text-gray-600 dark:text-gray-400">{{ $t('closures.detours') }}</p>
      </section>

      <!-- Actions -->
      <div class="grid grid-cols-2 gap-2 md:gap-3">
        <!-- Route Actions -->
        <NuxtLink
          :to="localePath({ path: '/route', query: { origin: stopId } })"
          class="flush-row glass-card hover:bg-white/80 dark:hover:bg-gray-800/80 transition-colors"
          v-track-click="{ id: 'stop_detail_plan_route_from', data: { stopId: stopId } }"
        >
          <div class="flush-badge bg-primary-100 dark:bg-primary-900/50">
            <UIcon name="i-lucide-map-pin" class="w-5 h-5 text-primary-600 dark:text-primary-400" />
          </div>
          <div class="flush-body text-left">
            <p class="font-medium text-gray-900 dark:text-white text-sm">{{ $t('stop_detail.from_here') }}</p>
            <p class="text-xs text-gray-500 dark:text-gray-400">{{ $t('stop_detail.plan_route') }}</p>
          </div>
        </NuxtLink>

        <NuxtLink
          :to="localePath({ path: '/route', query: { destination: stopId } })"
          class="flush-row glass-card hover:bg-white/80 dark:hover:bg-gray-800/80 transition-colors"
          v-track-click="{ id: 'stop_detail_plan_route_to', data: { stopId: stopId } }"
        >
          <div class="flush-badge bg-primary-100 dark:bg-primary-900/50">
             <UIcon name="i-lucide-flag" class="w-5 h-5 text-primary-600 dark:text-primary-400" />
          </div>
          <div class="flush-body text-left">
            <p class="font-medium text-gray-900 dark:text-white text-sm">{{ $t('stop_detail.to_here') }}</p>
            <p class="text-xs text-gray-500 dark:text-gray-400">{{ $t('stop_detail.plan_route') }}</p>
          </div>
        </NuxtLink>

        <!-- External Maps -->
        <button
          class="flush-row glass-card hover:bg-white/80 dark:hover:bg-gray-800/80 transition-colors"
          v-track-click="{ id: 'stop_detail_open_google_maps', data: { stopId: stopId } }"
          @click="openInGoogleMaps"
        >
          <div class="flush-badge bg-blue-100 dark:bg-blue-900/50">
            <UIcon name="i-lucide-navigation" class="w-5 h-5 text-blue-600 dark:text-blue-400" />
          </div>
          <div class="flush-body text-left">
            <p class="font-medium text-gray-900 dark:text-white text-sm">Google Maps</p>
            <p class="text-xs text-gray-500 dark:text-gray-400">{{ $t('stop_detail.how_to_get_there') }}</p>
          </div>
        </button>

        <button
          class="flush-row glass-card hover:bg-white/80 dark:hover:bg-gray-800/80 transition-colors"
          v-track-click="{ id: 'stop_detail_open_apple_maps', data: { stopId: stopId } }"
          @click="openInAppleMaps"
        >
          <div class="flush-badge bg-gray-100 dark:bg-gray-700">
            <UIcon name="i-lucide-map" class="w-5 h-5 text-gray-600 dark:text-gray-400" />
          </div>
          <div class="flush-body text-left">
            <p class="font-medium text-gray-900 dark:text-white text-sm">Apple Maps</p>
            <p class="text-xs text-gray-500 dark:text-gray-400">{{ $t('stop_detail.how_to_get_there') }}</p>
          </div>
        </button>
      </div>

      
      <!-- Lines at this stop -->
      <div v-if="stopInfo?.lines?.length" class="glass-card p-3 md:p-5">
        <h2 class="text-sm font-semibold text-gray-500 dark:text-gray-400 mb-3 uppercase tracking-wide">
          {{ $t('stop_detail.available_lines') }}
        </h2>
        <div class="flex flex-wrap gap-2">
          <NuxtLink
            v-for="lineId in stopInfo.lines"
            :key="lineId"
            :to="localePath(`/line/${lineId}`)"
            class="pr-3 pl-1 py-1 rounded-lg hover:scale-[1.2] transition-all"
            v-track-click="{ id: 'stop_detail_click_line', data: { stopId: stopId, lineId: lineId } }"
          >
            <div 
              class="w-8 h-8 rounded-md flex items-center justify-center text-white shadow-sm font-bold text-sm"
              :class="getLineColor(lineId)"
              :data-vt-badge="`line:${lineId}`"
            >
              {{ lineId }}
            </div>
          </NuxtLink>
          
        </div>
      </div>
    </div>
  </div>
</template>
