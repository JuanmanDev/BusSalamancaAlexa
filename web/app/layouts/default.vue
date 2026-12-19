<script setup lang="ts">
const route = useRoute()
const searchQuery = ref('')
const mapStore = useMapStore()
const colorMode = useColorMode()
const { watchLocation } = useGeolocation()
const localePath = useLocalePath()
const notification = useArrivalNotification({ listen: true })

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

const isRunningOnDebug = computed(() => {
  return process.env.NODE_ENV === 'development'
})

onMounted(() => {
  watchLocation()
  // Warm the line shapes the line pages draw (1.3 MB of JSON on a first visit, a big parse from
  // localStorage after that), but well after start-up, when the browser is idle, and never on a
  // data-saving or slow connection: the line page fetches its own line when it needs it.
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
          :center="mapStore.center"
          :zoom="mapStore.zoom"
          :interactive="mapStore.isInteractive"
          :show-controls="mapStore.showControls"
          :stops="mapStore.stops"
          :vehicles="mapStore.vehicles"
          :highlight-line-id="mapStore.highlightLineId ?? undefined"
          :highlight-vehicle-id="mapStore.highlightVehicleId ?? undefined"
          :padding="mapStore.padding"
          @map-ready="(map: any) => mapStore.mapInstance = markRaw(map)"
          @vehicle-click="(vehicle: any) => mapStore.vehicleClick(vehicle)"
        />
      </ClientOnly>
    </div>

    <Transition name="header-slide">
      <header 
        v-show="showHeaderAndNav"
        class="fixed top-0 left-0 right-0 z-50 bg-white/80 dark:bg-gray-900/80 backdrop-blur-md border-b border-gray-200 dark:border-gray-800 shadow-sm"
      >
      <div class="mx-auto px-4 h-16 flex items-center justify-between">
        <!-- Logo -->
        <NuxtLink :to="localePath('/')" class="flex items-center gap-2 font-bold text-xl text-primary-600 dark:text-primary-400" v-track-click="'nav_logo'">
          <UIcon name="i-lucide-bus" class="w-8 h-8" />
          <span class="hidden sm:inline md:hidden lg:inline">BusSalamanca</span>
        </NuxtLink>

        <!-- Desktop Nav -->
        <nav class="hidden md:flex items-center gap-6">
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
        <div class="flex items-center gap-2">
          <GlobalSearch v-model="searchQuery" />
          <button
            @click="colorMode.preference = colorMode.value === 'dark' ? 'light' : 'dark'"
            class="text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white transition-colors flex items-center p-2 rounded-lg"
            :title="$t('nav.change_theme')"
            v-track-click="'nav_toggle_theme'"
          >
            <UIcon :name="colorMode.value === 'dark' ? 'i-lucide-sun' : 'i-lucide-moon'" class="w-5 h-5" />
          </button>
          
          <NuxtLink
            :to="localePath('/notifications')"
            class="text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white transition-colors flex items-center p-2 rounded-lg relative"
            :title="$t('notifications.title')"
            v-track-click="'nav_notifications'"
          >
            <UIcon name="i-lucide-bell" class="w-5 h-5" />
            <span v-if="notification.activeNotifications.value.length > 0" class="absolute top-1.5 right-1.5 w-2 h-2 bg-red-500 rounded-full animate-pulse-subtle"></span>
          </NuxtLink>

          <NuxtLink
            :to="localePath('/settings')"
            class="text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white transition-colors flex items-center p-2 rounded-lg"
            :title="$t('nav.settings_title')"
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
        class="relative z-10 flex flex-col flex-1 pointer-events-none transition-all duration-500 ease-in-out"
        :class="{
          'pt-16 pb-20 md:pb-0': showHeaderAndNav,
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
      <div class="flex items-center justify-around py-2">
        <NuxtLink
          v-for="item in navItems"
          :key="item.to"
          :to="localePath(item.to)"
          class="flex flex-col items-center gap-1 px-4 py-2 rounded-xl transition-all"
          :class="isActive(item.to)
            ? 'text-primary-600 dark:text-primary-400 bg-primary-50 dark:bg-primary-900/30'
            : 'text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200'"
          v-track-click="{ id: 'nav_mobile_link', data: { to: item.to } }"
        >
          <UIcon :name="item.icon" class="w-6 h-6" />
          <span class="text-xs font-medium">{{ $t(item.label) }}</span>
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
::view-transition-old(root),
::view-transition-new(root) {
  animation-duration: 0.3s;
}

/* Page transitions */
.page-enter-active,
.page-leave-active {
  transition: opacity 0.2s ease, transform 0.2s ease;
}

.page-enter-from {
  opacity: 0;
  transform: translateY(10px);
}

.page-leave-to {
  opacity: 0;
  transform: translateY(-10px);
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
