<script setup lang="ts">
import type { BusStop } from '~/types/bus'

const { t } = useI18n()

useSeoMeta({
  title: computed(() => t('seo.title')),
  description: computed(() => t('seo.description')),
  ogTitle: computed(() => t('seo.title')),
  ogDescription: computed(() => t('seo.description')),
})

const localePath = useLocalePath()
const storage = useStorage()
const geolocation = useGeolocation()
const mapStore = useMapStore()

const { data: allStops, status: stopsStatus } = await useBusStops()
const { data: allLines } = await useBusLines()

const stopsLoading = computed(() => stopsStatus.value === 'pending')

// Stops whose arrivals show right on the home screen. The arrivals endpoint answers up to 12
// stops in one request, polled while the page is visible.
const LIVE_FAVORITES = 8
const LIVE_NEARBY = 4
const NEARBY_RADIUS_KM = 0.5

const stopsById = computed(() => new Map((allStops.value ?? []).map(s => [s.id, s])))

const favoriteStops = computed(() => storage.favoriteStops.value.map(f => ({
  id: f.id,
  name: stopsById.value.get(f.id)?.name ?? f.name,
})))
const liveFavorites = computed(() => favoriteStops.value.slice(0, LIVE_FAVORITES))
const moreFavorites = computed(() => favoriteStops.value.slice(LIVE_FAVORITES))
const favoriteLines = computed(() => storage.favoriteLines.value.map(f => ({
  id: f.id,
  name: allLines.value?.find(l => l.id === f.id)?.name ?? f.name,
})))
const hasFavorites = computed(() => favoriteStops.value.length > 0 || favoriteLines.value.length > 0)

// Closest stops first; the ones already in favourites are shown above, not twice.
const nearbyAll = computed(() => {
  if (!geolocation.userLocation.value || !allStops.value) return []
  return geolocation.getNearbyStops(allStops.value, NEARBY_RADIUS_KM)
})
const nearbyStops = computed(() => {
  const favourite = new Set(favoriteStops.value.map(f => f.id))
  return nearbyAll.value.filter(s => !favourite.has(s.id)).slice(0, LIVE_NEARBY)
})

function distanceTo(stop: BusStop): string | null {
  const km = geolocation.getDistanceToStop(stop)
  return km === null ? null : geolocation.formatDistance(km)
}

const locationState = computed(() => {
  if (geolocation.isLocating.value) return 'locating'
  if (geolocation.userLocation.value) return 'found'
  if (geolocation.permissionDenied.value) return 'denied'
  return 'idle'
})

const recents = computed(() => storage.recents.value.slice(0, 5).map(recent => {
  if (recent.type === 'line') {
    return { ...recent, title: allLines.value?.find(l => l.id === recent.id)?.name ?? recent.name }
  }
  return { ...recent, title: stopsById.value.get(recent.id)?.name ?? recent.name }
}))

function toggleFavoriteStop(id: string, name: string) {
  storage.toggleFavorite('stop', id, name)
}

async function handleRequestLocation() {
  const success = await geolocation.requestLocation()
  if (success && allStops.value) {
    mapStore.updateMapToUserLocation(allStops.value, geolocation)
  } else if (!success && geolocation.isTooFar.value) {
    useToast().add({
      title: t('map_preview.location_far'),
      description: t('map_preview.location_far_desc'),
      icon: 'i-lucide-map-pin-off',
      color: 'warning',
    })
  }
}

const searchOpen = useState('globalSearchOpen', () => false)

onMounted(() => {
  mapStore.setContextToHomePage()
})
</script>

<template>
  <div
    class="grid grid-cols-1 md:min-h-full md:grid-cols-[minmax(0,1fr)_400px] lg:grid-cols-[minmax(0,1fr)_450px] md:grid-rows-[auto_1fr]"
    v-track-view="'home_page'"
  >
    <h1 class="sr-only">{{ $t('index.title') }}. {{ $t('index.subtitle') }}</h1>

    <!-- 1. What people open the app for: their stops and the closest ones, arrivals already showing -->
    <div class="px-4 pt-4 pb-2 md:pt-6 space-y-4 pointer-events-auto relative z-10 md:col-start-2 md:row-start-1">
      <ClientOnly>
        <section v-if="hasFavorites" class="glass-card p-4" aria-labelledby="home-favorites">
          <div class="flex items-center gap-2 mb-3">
            <UIcon name="i-lucide-star" class="w-5 h-5 text-amber-500" />
            <h2 id="home-favorites" class="text-lg font-semibold text-gray-900 dark:text-white">{{ $t('index.favorites') }}</h2>
          </div>

          <div v-if="liveFavorites.length" class="space-y-3">
            <HomeStopCard
              v-for="stop in liveFavorites"
              :key="stop.id"
              :stop-id="stop.id"
              :name="stop.name"
              favorite
              :limit="liveFavorites.length > 2 ? 2 : 3"
              @toggle-favorite="toggleFavoriteStop(stop.id, stop.name)"
            />
          </div>

          <div v-if="moreFavorites.length" class="mt-3 flex flex-wrap gap-2">
            <NuxtLink
              v-for="stop in moreFavorites"
              :key="stop.id"
              :to="localePath(`/stop/${stop.id}`)"
              class="flex items-center gap-2 bg-white/80 dark:bg-gray-800/80 rounded-lg px-3 py-2 text-sm hover:bg-white dark:hover:bg-gray-800 transition-colors max-w-full"
              v-track-click="{ id: 'home_click_favorite_stop', data: { stopId: stop.id } }"
            >
              <span class="font-bold text-primary-600 dark:text-primary-400">{{ stop.id }}</span>
              <span class="truncate text-gray-700 dark:text-gray-300">{{ stop.name }}</span>
            </NuxtLink>
          </div>

          <div v-if="favoriteLines.length" :class="favoriteStops.length ? 'mt-4' : ''">
            <h3 v-if="favoriteStops.length" class="text-sm font-medium text-gray-500 dark:text-gray-400 mb-2">{{ $t('nav.lines') }}</h3>
            <div class="flex flex-wrap gap-2">
              <NuxtLink
                v-for="line in favoriteLines"
                :key="line.id"
                :to="localePath(`/line/${line.id}`)"
                class="flex items-center gap-2 bg-white/80 dark:bg-gray-800/80 rounded-lg p-1.5 pr-3 hover:bg-white dark:hover:bg-gray-800 transition-colors max-w-full"
                :style="{ viewTransitionName: `line-${line.id}` }"
                v-track-click="{ id: 'home_click_favorite_line', data: { lineId: line.id } }"
              >
                <span class="w-8 h-8 rounded-md flex items-center justify-center text-white text-sm font-bold shrink-0" :class="getLineColor(line.id)">{{ line.id }}</span>
                <span class="text-xs text-gray-600 dark:text-gray-300 line-clamp-2">{{ line.name }}</span>
              </NuxtLink>
            </div>
          </div>
        </section>
      </ClientOnly>

      <section class="glass-card p-4 overflow-hidden" aria-labelledby="home-nearby">
        <Transition name="height-fade" mode="out-in">
          <div v-if="locationState === 'locating' || (locationState === 'found' && stopsLoading)" key="loading" class="flex items-center gap-3 py-2">
            <div class="relative shrink-0">
              <UIcon name="i-lucide-navigation" class="w-6 h-6 text-primary-500" />
              <div class="absolute inset-0 rounded-full bg-primary-500/30 motion-safe:animate-ping" />
            </div>
            <p id="home-nearby" class="text-gray-600 dark:text-gray-400 font-medium">{{ $t('index.locating') }}</p>
          </div>

          <div v-else-if="locationState === 'found' && nearbyStops.length" key="list">
            <div class="flex items-center gap-2 mb-3">
              <UIcon name="i-lucide-navigation" class="w-5 h-5 text-primary-500" />
              <h2 id="home-nearby" class="text-lg font-semibold text-gray-900 dark:text-white">{{ $t('index.nearby_stops') }}</h2>
            </div>
            <div class="space-y-3">
              <HomeStopCard
                v-for="(stop, i) in nearbyStops"
                :key="stop.id"
                :stop-id="stop.id"
                :name="stop.name"
                :distance="distanceTo(stop)"
                :favorite="false"
                :limit="i === 0 ? 3 : 2"
                @toggle-favorite="toggleFavoriteStop(stop.id, stop.name)"
              />
            </div>
            <ClientOnly>
              <p v-if="!favoriteStops.length" class="mt-3 flex items-center gap-2 text-xs text-gray-500 dark:text-gray-400">
                <UIcon name="i-lucide-star" class="w-4 h-4 shrink-0" />
                {{ $t('index.favorites_hint') }}
              </p>
            </ClientOnly>
          </div>

          <div v-else-if="locationState === 'found' && !nearbyAll.length" key="empty" class="flex items-center gap-3 py-2">
            <UIcon name="i-lucide-map-pin-off" class="w-6 h-6 text-gray-400 shrink-0" />
            <p id="home-nearby" class="text-gray-600 dark:text-gray-400">{{ $t('index.no_nearby_stops') }}</p>
          </div>

          <!-- Every nearby stop is already a favourite, shown above -->
          <div v-else-if="locationState === 'found'" key="covered" class="sr-only">
            <p id="home-nearby">{{ $t('index.nearby_stops') }}</p>
          </div>

          <div v-else-if="locationState === 'denied'" key="denied" class="flex items-start gap-3 py-1">
            <UIcon name="i-lucide-x-circle" class="w-6 h-6 text-red-500 shrink-0" />
            <div>
              <h2 id="home-nearby" class="font-semibold text-gray-900 dark:text-white">{{ $t('index.access_denied') }}</h2>
              <p class="text-sm text-gray-600 dark:text-gray-400">{{ $t('index.enable_location') }}</p>
            </div>
          </div>

          <div v-else key="request" class="flex items-center gap-3">
            <UIcon name="i-lucide-map-pin" class="w-6 h-6 text-primary-500 shrink-0" />
            <div class="flex-1 min-w-0">
              <h2 id="home-nearby" class="font-semibold text-gray-900 dark:text-white">{{ $t('index.activate_location') }}</h2>
              <p class="text-sm text-gray-600 dark:text-gray-400">{{ $t('index.find_closest_stops') }}</p>
            </div>
            <UButton icon="i-lucide-navigation" class="shrink-0" v-track-click="'home_request_location'" @click="handleRequestLocation">
              {{ $t('index.activate_location_btn') }}
            </UButton>
          </div>
        </Transition>
      </section>

      <button
        type="button"
        class="w-full glass-card flex items-center gap-3 px-4 py-3 text-left text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 transition-colors"
        v-track-click="'home_open_search'"
        @click="searchOpen = true"
      >
        <UIcon name="i-lucide-search" class="w-5 h-5 shrink-0" />
        <span class="truncate">{{ $t('general.search_placeholder') }}</span>
      </button>
    </div>

    <!-- 2. The map window: between the lists and the rest on mobile, left and sticky on desktop -->
    <div class="z-0 md:col-start-1 md:row-start-1 md:row-span-2 md:sticky md:top-16 md:h-[calc(100vh-4rem)] md:self-start">
      <MapPreview height="h-[42vh] md:h-full" />
    </div>

    <!-- 3. Everything else -->
    <div class="px-4 pt-2 pb-6 space-y-6 pointer-events-auto relative z-10 md:col-start-2 md:row-start-2">
      <ClientOnly>
        <section v-if="recents.length" class="glass-card p-5" aria-labelledby="home-recent">
          <div class="flex items-center justify-between mb-4">
            <div class="flex items-center gap-2">
              <UIcon name="i-lucide-clock" class="w-5 h-5 text-gray-400" />
              <h2 id="home-recent" class="text-lg font-semibold text-gray-900 dark:text-white">{{ $t('index.recent') }}</h2>
            </div>
            <button
              class="text-sm text-gray-500 hover:text-gray-700 dark:hover:text-gray-300"
              v-track-click="'home_clear_recents'"
              @click="storage.clearRecents"
            >
              {{ $t('index.clear') }}
            </button>
          </div>
          <div class="space-y-2">
            <NuxtLink
              v-for="recent in recents"
              :key="`${recent.type}-${recent.id}`"
              :to="localePath(recent.type === 'stop' ? `/stop/${recent.id}` : `/line/${recent.id}`)"
              class="flex items-center gap-3 bg-white/80 dark:bg-gray-800/80 rounded-lg px-4 py-3 hover:bg-white dark:hover:bg-gray-800 transition-all"
              v-track-click="{ id: 'home_click_recent', data: { type: recent.type, id: recent.id } }"
            >
              <div
                v-if="recent.type === 'line'"
                class="w-10 h-10 rounded-lg flex items-center justify-center text-white shadow-sm shrink-0"
                :class="getLineColor(recent.id)"
              >
                <span class="font-bold">{{ recent.id }}</span>
              </div>
              <div v-else class="w-10 h-10 bg-gray-100 dark:bg-gray-700 rounded-lg flex items-center justify-center shrink-0">
                <UIcon name="i-lucide-map-pin" class="w-5 h-5 text-gray-500" />
              </div>
              <div class="flex-1 min-w-0">
                <p class="text-sm font-medium text-gray-900 dark:text-white truncate">{{ recent.title }}</p>
                <p class="text-xs text-gray-500 truncate">
                  {{ recent.type === 'stop' ? `${$t('search_modal.stop')} ${recent.id}` : `${$t('search_modal.line')} ${recent.id}` }}
                </p>
              </div>
              <UIcon name="i-lucide-chevron-right" class="w-4 h-4 text-gray-400 shrink-0" />
            </NuxtLink>
          </div>
        </section>
      </ClientOnly>

      <div class="grid grid-cols-2 gap-4">
        <NuxtLink
          :to="localePath('/lines')"
          class="bg-gradient-to-br from-primary-500 to-primary-600 rounded-xl p-6 text-white shadow-lg hover:shadow-xl hover:scale-[1.02] transition-all"
          v-track-click="'home_quick_action_lines'"
        >
          <UIcon name="i-lucide-route" class="w-8 h-8 mb-3" />
          <h3 class="font-semibold">{{ $t('index.all_lines') }}</h3>
          <p class="text-sm text-white/80">{{ $t('index.see_itineraries') }}</p>
        </NuxtLink>

        <NuxtLink
          :to="localePath('/map')"
          class="bg-gradient-to-br from-emerald-500 to-emerald-600 rounded-xl p-6 text-white shadow-lg hover:shadow-xl hover:scale-[1.02] transition-all"
          v-track-click="'home_quick_action_map'"
        >
          <UIcon name="i-lucide-map" class="w-8 h-8 mb-3" />
          <h3 class="font-semibold">{{ $t('index.see_map') }}</h3>
          <p class="text-sm text-white/80">{{ $t('index.stops_and_buses') }}</p>
        </NuxtLink>

        <NuxtLink
          to="https://www.amazon.es/Juan-Manuel-B%C3%A9c-Bus-Salamanca/dp/B0F59TDK93/?utm_source=bussalamanca.juanman.tech&utm_compaign=home-bottom-card"
          target="_blank"
          class="col-span-2 bg-gradient-to-br from-blue-500 to-cyan-600 rounded-xl p-6 text-white shadow-lg hover:shadow-xl hover:scale-[1.02] transition-all flex items-center gap-4"
          v-track-click="'home_quick_action_alexa'"
        >
          <div class="bg-white/20 p-2 rounded-xl shrink-0">
            <img src="https://m.media-amazon.com/images/I/41E21ldSofL.png" alt="Bus Salamanca Alexa Skill" class="w-12 h-12 object-contain rounded-lg" loading="lazy" />
          </div>
          <div>
            <h3 class="font-semibold text-lg">{{ $t('index.alexa_skill') }}</h3>
            <p class="text-sm text-white/90">{{ $t('index.ask_assistant') }}</p>
          </div>
        </NuxtLink>
      </div>
    </div>
  </div>
</template>

<style>
@reference "tailwindcss";

.height-fade-enter-active,
.height-fade-leave-active {
  transition: all 0.4s cubic-bezier(0.4, 0, 0.2, 1);
  max-height: 1000px;
  opacity: 1;
}

.height-fade-enter-from,
.height-fade-leave-to {
  max-height: 0;
  opacity: 0;
  transform: translateY(-10px);
}
</style>
