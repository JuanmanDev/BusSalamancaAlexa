<script setup lang="ts">
import type { BusStop } from '~/types/bus'

const { t } = useI18n()

usePageSeo({ title: () => t('seo.title'), description: () => t('seo.description') })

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
const favoriteLines = computed(() => storage.favoriteLines.value.map(f => ({
  id: f.id,
  name: allLines.value?.find(l => l.id === f.id)?.name ?? f.name,
})))
const hasFavorites = computed(() => otherFavorites.value.length > 0 || favoriteLines.value.length > 0)

// Closest stops first. A favourite among them shows here, with its distance, and not again below.
const nearbyStops = computed(() => {
  if (!geolocation.userLocation.value || !allStops.value) return []
  return geolocation.getNearbyStops(allStops.value, NEARBY_RADIUS_KM).slice(0, LIVE_NEARBY)
})
const otherFavorites = computed(() => {
  const shown = new Set(nearbyStops.value.map(s => s.id))
  return favoriteStops.value.filter(f => !shown.has(f.id))
})
const liveFavorites = computed(() => otherFavorites.value.slice(0, LIVE_FAVORITES))
const moreFavorites = computed(() => otherFavorites.value.slice(LIVE_FAVORITES))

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

const operatorLinks = [
  { id: 'fares', icon: 'i-lucide-tickets', href: 'https://salamancadetransportes.com/tarifas' },
  { id: 'recharge', icon: 'i-lucide-credit-card', href: 'https://recargas.salamancadetransportes.com/login' },
] as const

const searchOpen = useState('globalSearchOpen', () => false)

onMounted(() => {
  mapStore.setContextToHomePage()
})
</script>

<template>
  <div
    class="grid grid-cols-1 md:min-h-full md:grid-cols-[minmax(0,1fr)_400px] lg:grid-cols-[minmax(0,1fr)_450px]"
    v-track-view="'home_page'"
  >
    <h1 class="sr-only">{{ $t('index.title') }}. {{ $t('index.subtitle') }}</h1>

    <!-- 1. The map window: first on mobile, low enough to see the closest stops under it; left and sticky on desktop -->
    <div class="z-0 md:col-start-1 md:row-start-1 md:sticky md:top-16 md:h-[calc(100vh-4rem)] md:self-start">
      <MapPreview height="h-[34vh] md:h-full" />
    </div>

    <!-- One faint blur behind the whole column, so that the map is not sharp between the cards -->
    <div class="home-sheet page-column pointer-events-auto relative z-10 md:col-start-2 md:row-start-1">
    <!-- 2. What people open the app for: the closest stops and their own, arrivals already showing -->
    <div class="px-2.5 pt-2.5 pb-1 md:px-4 md:pt-6 md:pb-2 space-y-2.5 md:space-y-4">
      <section class="glass-card p-2.5 md:p-4 overflow-hidden" aria-labelledby="home-nearby">
        <Transition name="height-fade" mode="out-in">
          <div v-if="locationState === 'locating' || (locationState === 'found' && stopsLoading)" key="loading" class="flex items-center gap-3 py-2">
            <div class="relative shrink-0">
              <UIcon name="i-lucide-navigation" class="w-6 h-6 text-primary-500" />
              <div class="absolute inset-0 rounded-full bg-primary-500/30 motion-safe:animate-ping" />
            </div>
            <p id="home-nearby" class="text-gray-600 dark:text-gray-400 font-medium">{{ $t('index.locating') }}</p>
          </div>

          <div v-else-if="locationState === 'found' && nearbyStops.length" key="list">
            <div class="flex items-center gap-2 mb-2 md:mb-3 px-1">
              <UIcon name="i-lucide-navigation" class="w-5 h-5 text-primary-500" />
              <h2 id="home-nearby" class="text-base md:text-lg font-semibold text-gray-900 dark:text-white">{{ $t('index.nearby_stops') }}</h2>
              <ClosuresLink compact class="ms-auto" />
            </div>
            <div class="space-y-2 md:space-y-3">
              <HomeStopCard
                v-for="(stop, i) in nearbyStops"
                :key="stop.id"
                :stop-id="stop.id"
                :name="stop.name"
                :distance="distanceTo(stop)"
                :favorite="storage.isFavorite('stop', stop.id)"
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

          <div v-else-if="locationState === 'found'" key="empty" class="flex items-center gap-3 py-2">
            <UIcon name="i-lucide-map-pin-off" class="w-6 h-6 text-gray-400 shrink-0" />
            <p id="home-nearby" class="text-gray-600 dark:text-gray-400">{{ $t('index.no_nearby_stops') }}</p>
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

      <ClientOnly>
        <section v-if="hasFavorites" class="glass-card p-2.5 md:p-4" aria-labelledby="home-favorites">
          <div class="flex items-center gap-2 mb-2 md:mb-3 px-1">
            <UIcon name="i-lucide-star" class="w-5 h-5 text-amber-500" />
            <h2 id="home-favorites" class="text-base md:text-lg font-semibold text-gray-900 dark:text-white">{{ $t('index.favorites') }}</h2>
            <ClosuresLink v-if="!(locationState === 'found' && nearbyStops.length)" compact class="ms-auto" />
          </div>

          <div v-if="liveFavorites.length" class="space-y-2 md:space-y-3">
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
              <span class="font-bold text-primary-600 dark:text-primary-400" :data-vt-badge="`stop:${stop.id}`">{{ stop.id }}</span>
              <span class="truncate text-gray-700 dark:text-gray-300" :data-vt="`stop:${stop.id}`">{{ stop.name }}</span>
            </NuxtLink>
          </div>

          <div v-if="favoriteLines.length" :class="otherFavorites.length ? 'mt-3 md:mt-4' : ''">
            <h3 v-if="otherFavorites.length" class="text-sm font-medium text-gray-500 dark:text-gray-400 mb-2">{{ $t('nav.lines') }}</h3>
            <div class="flex flex-wrap gap-2">
              <NuxtLink
                v-for="line in favoriteLines"
                :key="line.id"
                :to="localePath(`/line/${line.id}`)"
                class="flush-row flush-sm bg-white/80 dark:bg-gray-800/80 hover:bg-white dark:hover:bg-gray-800 transition-colors max-w-full"
                v-track-click="{ id: 'home_click_favorite_line', data: { lineId: line.id } }"
              >
                <span class="flush-badge text-white" :class="getLineColor(line.id)" :data-vt-badge="`line:${line.id}`">{{ line.id }}</span>
                <span class="flush-body text-xs text-gray-600 dark:text-gray-300"><span class="line-clamp-2" :data-vt="`line:${line.id}`">{{ line.name }}</span></span>
              </NuxtLink>
            </div>
          </div>
        </section>
      </ClientOnly>

      <button
        type="button"
        class="w-full glass-card flex items-center gap-3 px-3 py-2.5 md:px-4 md:py-3 text-left text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 transition-colors"
        v-track-click="'home_open_search'"
        @click="searchOpen = true"
      >
        <UIcon name="i-lucide-search" class="w-5 h-5 shrink-0" />
        <span class="truncate">{{ $t('search_modal.placeholder') }}</span>
      </button>

      <!-- Closed streets, the page with all of them -->
      <ClosuresLink />
    </div>

    <!-- 3. Everything else -->
    <div class="px-2.5 pt-1.5 pb-4 md:px-4 md:pt-2 md:pb-6 space-y-2.5 md:space-y-6">
      <ClientOnly>
        <section v-if="recents.length" class="glass-card p-2.5 md:p-5" aria-labelledby="home-recent">
          <div class="flex items-center justify-between mb-2 md:mb-4">
            <div class="flex items-center gap-2">
              <UIcon name="i-lucide-clock" class="w-5 h-5 text-gray-400" />
              <h2 id="home-recent" class="text-base md:text-lg font-semibold text-gray-900 dark:text-white">{{ $t('index.recent') }}</h2>
            </div>
            <button
              class="text-sm text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-300"
              v-track-click="'home_clear_recents'"
              @click="storage.clearRecents"
            >
              {{ $t('index.clear') }}
            </button>
          </div>
          <div class="space-y-1.5">
            <NuxtLink
              v-for="recent in recents"
              :key="`${recent.type}-${recent.id}`"
              :to="localePath(recent.type === 'stop' ? `/stop/${recent.id}` : `/line/${recent.id}`)"
              class="flush-row bg-white/80 dark:bg-gray-800/80 hover:bg-white dark:hover:bg-gray-800 transition-colors"
              v-track-click="{ id: 'home_click_recent', data: { type: recent.type, id: recent.id } }"
            >
              <div
                v-if="recent.type === 'line'"
                class="flush-badge text-white"
                :class="getLineColor(recent.id)"
                :data-vt-badge="`line:${recent.id}`"
              >
                <span class="font-bold">{{ recent.id }}</span>
              </div>
              <div v-else class="flush-badge text-sm bg-primary-100 dark:bg-primary-900/50 text-primary-700 dark:text-primary-400" :data-vt-badge="`stop:${recent.id}`">
                {{ recent.id }}
              </div>
              <div class="flush-body">
                <p class="text-sm font-medium text-gray-900 dark:text-white truncate" :data-vt="`${recent.type}:${recent.id}`">{{ recent.title }}</p>
                <p class="text-xs text-gray-500 dark:text-gray-400 truncate">
                  {{ recent.type === 'stop' ? `${$t('search_modal.stop')} ${recent.id}` : `${$t('search_modal.line')} ${recent.id}` }}
                </p>
              </div>
              <UIcon name="i-lucide-chevron-right" class="w-4 h-4 text-gray-400 shrink-0 self-center" />
            </NuxtLink>
          </div>
        </section>
      </ClientOnly>

      <div class="grid grid-cols-2 gap-2.5 md:gap-4">
        <NuxtLink
          :to="localePath('/lines')"
          class="bg-gradient-to-br from-primary-500 to-primary-600 rounded-xl p-3 md:p-6 text-white shadow-lg hover:shadow-xl hover:scale-[1.02] transition-all"
          v-track-click="'home_quick_action_lines'"
        >
          <UIcon name="i-lucide-route" class="w-7 h-7 mb-1.5 md:w-8 md:h-8 md:mb-3" />
          <h3 class="font-semibold">{{ $t('index.all_lines') }}</h3>
          <p class="text-sm text-white/80">{{ $t('index.see_itineraries') }}</p>
        </NuxtLink>

        <NuxtLink
          :to="localePath('/map')"
          class="bg-gradient-to-br from-emerald-500 to-emerald-600 rounded-xl p-3 md:p-6 text-white shadow-lg hover:shadow-xl hover:scale-[1.02] transition-all"
          v-track-click="'home_quick_action_map'"
        >
          <UIcon name="i-lucide-map" class="w-7 h-7 mb-1.5 md:w-8 md:h-8 md:mb-3" />
          <h3 class="font-semibold">{{ $t('index.see_map') }}</h3>
          <p class="text-sm text-white/80">{{ $t('index.stops_and_buses') }}</p>
        </NuxtLink>

        <NuxtLink
          to="https://www.amazon.es/Juan-Manuel-B%C3%A9c-Bus-Salamanca/dp/B0F59TDK93/?utm_source=bussalamanca.juanman.tech&utm_compaign=home-bottom-card"
          target="_blank"
          class="col-span-2 bg-gradient-to-br from-blue-500 to-cyan-600 rounded-xl p-3 md:p-6 text-white shadow-lg hover:shadow-xl hover:scale-[1.02] transition-all flex items-center gap-4"
          v-track-click="'home_quick_action_alexa'"
        >
          <div class="bg-white/20 p-2 rounded-xl shrink-0">
            <img src="/alexa-icon-108.png" width="48" height="48" alt="Bus Salamanca Alexa Skill" class="w-12 h-12 object-contain rounded-lg" loading="lazy" />
          </div>
          <div>
            <h3 class="font-semibold text-lg">{{ $t('index.alexa_skill') }}</h3>
            <p class="text-sm text-white/90">{{ $t('index.ask_assistant') }}</p>
          </div>
        </NuxtLink>

        <!-- The operator's own pages: fares, and topping up the bus card -->
        <a
          v-for="link in operatorLinks"
          :key="link.id"
          :href="link.href"
          target="_blank"
          rel="noopener"
          class="flush-row glass-card ring-1 ring-inset ring-primary-500/30 hover:bg-white/80 dark:hover:bg-gray-800/80 transition-colors"
          v-track-click="`home_${link.id}`"
        >
          <span class="flush-badge bg-primary-100 dark:bg-primary-900/50 text-primary-600 dark:text-primary-400">
            <UIcon :name="link.icon" class="w-5 h-5" />
          </span>
          <span class="flush-body">
            <span class="block font-semibold text-sm text-gray-900 dark:text-white">{{ $t(`index.${link.id}`) }}</span>
            <span class="block text-xs text-gray-600 dark:text-gray-400">{{ $t(`index.${link.id}_desc`) }}</span>
          </span>
        </a>
      </div>

      <div class="flex justify-center">
        <UButton
          to="https://github.com/JuanmanDev/BusSalamancaAlexa/releases"
          target="_blank"
          color="neutral"
          variant="ghost"
          size="sm"
          icon="i-lucide-history"
          trailing-icon="i-lucide-external-link"
          v-track-click="'home_latest_changes'"
        >
          {{ $t('index.latest_changes') }}
        </UButton>
      </div>
    </div>
    </div>
  </div>
</template>

<style>
@reference "tailwindcss";

.home-sheet::before {
  content: '';
  position: absolute;
  inset: 0;
  z-index: -1;
  background: rgb(255 255 255 / 0.3);
  backdrop-filter: blur(5px);
}

.dark .home-sheet::before {
  background: rgb(17 24 39 / 0.3);
}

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
