<script setup lang="ts">
const route = useRoute()
const searchQuery = ref('')
const mapStore = useMapStore()
const colorMode = useColorMode()
const localePath = useLocalePath()
const notification = useArrivalNotification()
const { requestLocationIfAllowed } = useGeolocation()

// Navigation items
const navItems = [
  { to: '/', icon: 'i-lucide-home', label: 'nav.home' },
  { to: '/lines', icon: 'i-lucide-list', label: 'nav.lines' },
  { to: '/stops', icon: 'i-lucide-map-pin', label: 'nav.stops' },
  { to: '/map', icon: 'i-lucide-map', label: 'nav.map' },
  { to: '/route', icon: 'i-lucide-waypoints', label: 'nav.route' },
]

function isActive(path: string) {
  if (path === '/') return route.path === localePath('/')
  return route.path.startsWith(localePath(path))
}

// Check if on fullscreen map page or route page (which keeps map bg)
const isMapPage = computed(() => {
  return route.path === '/map' // Only the main map page keeps content? Actually if map page has overlays we might want to hide them too?
  // User said: "on pages like lines id or stops id... content... stays visible although it shouldn't"
  // So likely ONLY '/map' is truly a map page where fullscreen logic might differ, or maybe NO page should be exempt?
  // But let's stick to user request: line/ and stop/ should NOT be considered map pages for this purpose.
})

// Hide main content (and default padding) when map is fullscreen
// UNLESS we are currently animating out of fullscreen (isExitingFullscreen)
const showMainContent = computed(() => {
  if (mapStore.isExitingFullscreen) return true
  // If isMapPage is false (line/stop), then !(true && !false) -> !(true) -> false (HIDDEN)
  return !(mapStore.isFullscreen && !isMapPage.value)
})

const showHeaderAndNav = computed(() => {
  if (mapStore.isExitingFullscreen) return true
  return !mapStore.isFullscreen
})

// The stop and line lists cover the whole screen of a phone, so the map (the heaviest part of the
// site) is not started there: the first page that shows it does. Once started, it stays.
const mapWanted = ref(false)
const isListPage = computed(() => /\/(stops|lines)\/?$/.test(route.path))
watchEffect(() => {
  if (import.meta.server || mapWanted.value) return
  if (isListPage.value && !mapStore.isWide) return
  // Coming from a list, the page the person asked for is drawn first and the map a moment later.
  if (useNuxtApp().isHydrating) mapWanted.value = true
  else setTimeout(() => { mapWanted.value = true }, 350)
})

// Lines drawing themselves until the map is there (or until it is clear that it will not be).
const LOADER_MAX_MS = 20_000
const mapLoading = ref(true)
let loaderTimer: ReturnType<typeof setTimeout> | undefined
watch(mapWanted, (wanted) => {
  if (wanted) loaderTimer = setTimeout(() => { mapLoading.value = false }, LOADER_MAX_MS)
}, { immediate: true })
onBeforeUnmount(() => clearTimeout(loaderTimer))

function onMapReady(map: any) {
  mapStore.mapInstance = markRaw(map)
  mapLoading.value = false
}

const isRunningOnDebug = computed(() => {
  return process.env.NODE_ENV === 'development'
})

onMounted(() => {
  // Stop, line and route pages use the location too, when it was already shared.
  void requestLocationIfAllowed()
  // Warm the line shapes, but well after start-up, when the browser is idle, and never on a
  // data-saving or slow connection: the line page fetches its own line when it needs it.
  // They used to live in localStorage (over 1 MB, read at start-up): free it.
  for (const v of ['store', 'time']) localStorage.removeItem(`bus-line-geometries-${v}-v10`)
  const connection = (navigator as any).connection
  if (connection?.saveData || /(^|-)2g$|3g/.test(connection?.effectiveType ?? '')) return
  const warm = () => mapStore.preloadAllLineGeometries()
  setTimeout(() => {
    if ('requestIdleCallback' in window) requestIdleCallback(warm, { timeout: 20000 })
    else warm()
  }, 8000)
})
</script>

<template>
  <div class="min-h-[100dvh] flex flex-col relative">
    <!-- Background Map Layer (behind everything) -->
    <div class="fixed inset-0 z-0">
      <!-- Lazy: MapLibre is ~1 MB of JS; keeping it out of the entry lets the page (arrivals,
           lists) hydrate first, and the map follows a moment later. -->
      <ClientOnly>
        <LazyBaseMap
          v-if="mapWanted"
          :center="mapStore.center"
          :zoom="mapStore.zoom"
          :interactive="mapStore.isInteractive"
          :show-controls="mapStore.showControls"
          :stops="mapStore.stops"
          :vehicles="mapStore.vehicles"
          :highlight-line-id="mapStore.highlightLineId ?? undefined"
          :highlight-vehicle-id="mapStore.highlightVehicleId ?? undefined"
          @map-ready="onMapReady"
          @vehicle-click="(vehicle: any) => mapStore.vehicleClick(vehicle)"
        />
      </ClientOnly>
      <!-- The lists cover a phone's whole screen: nothing to see, nothing to animate. -->
      <Transition name="fade">
        <MapLoader v-if="mapLoading" :class="{ 'max-md:hidden': isListPage }" />
      </Transition>
    </div>

    <Transition name="header-slide">
      <header 
        v-show="showHeaderAndNav"
        class="fixed top-0 left-0 right-0 z-50 bg-white/80 dark:bg-gray-900/80 backdrop-blur-md border-b border-gray-200 dark:border-gray-800 shadow-sm"
      >
      <div class="mx-auto px-3 md:px-4 h-14 md:h-16 flex items-center justify-between">
        <!-- Logo -->
        <NuxtLink :to="localePath('/')" class="flex items-center gap-1.5 sm:gap-2 font-bold text-xl text-primary-600 dark:text-primary-400" v-track-click="'nav_logo'">
          <UIcon name="i-lucide-bus" class="w-8 h-8 shrink-0" />
          <span class="sm:hidden text-[13px] leading-[1.1]">Bus<br>Salamanca</span>
          <span class="hidden sm:inline md:hidden lg:inline">Bus Salamanca</span>
        </NuxtLink>

        <!-- Desktop Nav -->
        <nav class="hidden md:flex items-center gap-6" aria-label="Bus Salamanca">
          <NuxtLink 
            v-for="item in navItems" 
            :key="item.to" 
            :to="localePath(item.to)"
            class="flex items-center gap-2 px-3 py-2 rounded-lg transition-colors"
            :class="isActive(item.to) 
              ? 'text-primary-600 dark:text-primary-400 bg-primary-50 dark:bg-primary-900/30 font-medium' 
              : 'text-gray-600 dark:text-gray-300 hover:text-gray-900 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-gray-800'"
            v-track-click="{ id: 'nav_desktop_link', data: { to: item.to } }"
          >
            <UIcon :name="item.icon" class="w-5 h-5" />
            <span>{{ $t(item.label) }}</span>
          </NuxtLink>
        </nav>

        <!-- Actions -->
        <div class="flex items-center gap-0.5 sm:gap-2">
          <GlobalSearch v-model="searchQuery" />
          <button
            @click="colorMode.preference = colorMode.value === 'dark' ? 'light' : 'dark'"
            class="text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white transition-colors flex items-center p-2 rounded-lg"
            :title="$t('nav.change_theme')"
            :aria-label="$t('nav.change_theme')"
            v-track-click="'nav_toggle_theme'"
          >
            <!-- Both, and CSS shows one: the server cannot know the theme. -->
            <UIcon name="i-lucide-sun" class="w-5 h-5 hidden dark:block" />
            <UIcon name="i-lucide-moon" class="w-5 h-5 dark:hidden" />
          </button>
          
          <NuxtLink
            :to="localePath('/notifications')"
            class="text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white transition-colors flex items-center p-2 rounded-lg relative"
            :title="$t('notifications.title')"
            :aria-label="$t('notifications.title')"
            v-track-click="'nav_notifications'"
          >
            <UIcon name="i-lucide-bell" class="w-5 h-5" />
            <span v-if="notification.activeNotifications.value.length > 0" class="absolute top-1.5 right-1.5 w-2 h-2 bg-red-500 rounded-full animate-pulse-subtle"></span>
          </NuxtLink>

          <NuxtLink
            :to="localePath('/settings')"
            class="text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white transition-colors flex items-center p-2 rounded-lg"
            :title="$t('nav.settings_title')"
            :aria-label="$t('nav.settings_title')"
            v-track-click="'nav_settings'"
          >
            <UIcon name="i-lucide-settings" class="w-5 h-5" />
          </NuxtLink>
        </div>
      </div>
    </header>
    </Transition>

    <!-- Main content area -->
      <main 
        class="relative z-10 flex flex-col flex-1 overflow-x-clip pointer-events-none transition-all duration-500 ease-in-out"
        :class="{
          'pt-14 md:pt-16 pb-16 md:pb-0': showHeaderAndNav,
          'pt-0 pb-0': !showHeaderAndNav,
          'opacity-100 translate-y-0 visible': showMainContent,
          'min-h-[100dvh] opacity-0 translate-y-4 invisible overflow-hidden': !showMainContent
        }"
      >
        <!-- Content wrapper - allows map to show in gaps -->
        <slot />
      </main>

    <!-- Fallback MapPreview removed to avoid duplicated button glitches on fullscreen toggle -->
    <!-- Mobile bottom nav with blur -->
    <Transition name="nav-slide">
      <nav 
        v-show="showHeaderAndNav"
        class="md:hidden fixed bottom-0 left-0 right-0 z-50 bg-white/80 dark:bg-gray-900/80 backdrop-blur-md border-t border-gray-200 dark:border-gray-800 shadow-[0_-4px_6px_-1px_rgba(0,0,0,0.1)]"
      >
      <div class="flex items-center justify-around py-1">
        <NuxtLink
          v-for="item in navItems"
          :key="item.to"
          :to="localePath(item.to)"
          class="flex flex-col items-center gap-0.5 px-3 py-1.5 rounded-xl transition-colors"
          :class="isActive(item.to)
            ? 'text-primary-600 dark:text-primary-400 bg-primary-50 dark:bg-primary-900/30'
            : 'text-gray-600 dark:text-gray-300 hover:text-gray-900 dark:hover:text-white'"
          v-track-click="{ id: 'nav_mobile_link', data: { to: item.to } }"
        >
          <UIcon :name="item.icon" class="w-6 h-6" />
          <span class="text-[11px] leading-4 font-medium">{{ $t(item.label) }}</span>
        </NuxtLink>
      </div>
    </nav>
    </Transition>

    <div 
      class="fixed bottom-0 right-0 z-50 bg-black/50 text-white px-2 py-1 text-[10px] overflow-x-auto whitespace-nowrap [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden"
      v-if="isRunningOnDebug && !false"
    >
      camera padding {{ mapStore.mapInstance?.getPadding?.() }}
      <!-- rotation {{ mapStore.rotation }}
      3d {{ mapStore.pitch }} -->
      context {{ mapStore.currentContext }}
      fs {{ mapStore.isFullscreen }}
    </div>
  </div>
</template>

<style>
@reference "tailwindcss";

html {
  overflow-y: scroll;
}

/* Glass card utility */
.glass-card {
  background: rgb(255 255 255 / 0.5);
  backdrop-filter: blur(7px);
  border-radius: 0.75rem;
  box-shadow: 0 4px 6px -1px rgb(0 0 0 / 0.1), 0 2px 4px -2px rgb(0 0 0 / 0.1);
}

.dark .glass-card {
  background: rgb(17 24 39 / 0.5);
}

/* View Transitions */
::view-transition-group(*),
::view-transition-old(*),
::view-transition-new(*) {
  animation-duration: 0.3s;
  animation-timing-function: cubic-bezier(0.3, 0, 0.1, 1);
}

/* The two ends of a travelling name (plugins/view-transition-names) are as wide as their text,
   so that it grows instead of stretching. */
[data-vt] {
  width: fit-content;
  max-width: 100%;
}

/* The number's square and the map's card change shape on the way: filled, not stretched. */
::view-transition-group(vt-badge),
::view-transition-group(vt-badge-from),
::view-transition-group(vt-card),
::view-transition-group(vt-card-from) {
  overflow: clip;
  border-radius: 0.75rem;
}
::view-transition-old(vt-badge),
::view-transition-new(vt-badge),
::view-transition-old(vt-badge-from),
::view-transition-new(vt-badge-from),
::view-transition-old(vt-card),
::view-transition-new(vt-card),
::view-transition-old(vt-card-from),
::view-transition-new(vt-card-from) {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
::view-transition-old(vt-card),
::view-transition-new(vt-card),
::view-transition-old(vt-card-from),
::view-transition-new(vt-card-from) {
  object-position: top;
}
/* A photographed card has lost the blur behind it. */
::view-transition-group(vt-card),
::view-transition-group(vt-card-from) {
  backdrop-filter: blur(7px);
}

/* The layout's own animations stand aside while the page changes. */
html[data-page-change] :is(main, header, nav, .slide-up-enter-active, .slide-up-leave-active) {
  transition: none !important;
}
html[data-page-change] .slide-up-enter-from {
  opacity: 1;
  transform: none;
}

/* The new section comes in from its side of the menu; the map stays where it is. Moved, not faded:
   the cards lose their blur while they are see-through. */
html[data-page-from] .page-column {
  animation: page-column-in 0.3s cubic-bezier(0.2, 0, 0, 1);
  --page-shift: 2.5rem;
}
html[data-page-from='start'] .page-column {
  --page-shift: -2.5rem;
}
html[dir='rtl'][data-page-from='end'] .page-column {
  --page-shift: -2.5rem;
}
html[dir='rtl'][data-page-from='start'] .page-column {
  --page-shift: 2.5rem;
}
@keyframes page-column-in {
  from { translate: var(--page-shift) 0; }
}

/* Fade transition */
.fade-enter-active,
.fade-leave-active {
  transition: opacity 0.2s ease;
}

.fade-enter-from,
.fade-leave-to {
  opacity: 0;
}

/* Fade Slide Up transition */
.fade-slide-up-enter-active,
.fade-slide-up-leave-active {
  transition: all 0.5s cubic-bezier(0.4, 0, 0.2, 1);
}

.fade-slide-up-enter-from,
.fade-slide-up-leave-to {
  opacity: 0;
  transform: translate(-50%, 100%);
}

/* Main Slide Transition */
.main-slide-enter-active,
.main-slide-leave-active {
  transition: transform 0.5s ease-in-out;
}

.main-slide-enter-from,
.main-slide-leave-to {
  transform: translateY(100vh);
}

/* Header Slide Transition */
.header-slide-enter-active,
.header-slide-leave-active {
  transition: transform 0.5s ease-in-out;
}

.header-slide-enter-from,
.header-slide-leave-to {
  transform: translateY(-100%);
}

/* Nav Slide Transition */
.nav-slide-enter-active,
.nav-slide-leave-active {
  transition: transform 0.5s ease-in-out;
}

.nav-slide-enter-from,
.nav-slide-leave-to {
  transform: translateY(100%);
}
</style>
