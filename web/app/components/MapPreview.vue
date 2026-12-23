<script setup lang="ts">
const props = withDefaults(defineProps<{
  height?: string
  isFallback?: boolean
}>(), {
  height: 'h-[50vh]',
  isFallback: false
})

const mapStore = useMapStore()
const geolocation = useGeolocation()
const toast = useToast()
const { t } = useI18n()
const clickLocationButton = async () => {
  if (!geolocation.userLocation.value) {
    const success = await geolocation.requestLocation({ timeout: 7000 })
    
    if (success && geolocation.userLocation.value) {
      const loc = geolocation.userLocation.value
      mapStore.updatePosition([{ lng: loc.lng, lat: loc.lat }], { zoom: 16, type: 'user' })
    } else {
      // Handle errors
      if (geolocation.permissionDenied.value) {
        toast.add({
          title: t('map_preview.permission_denied'),
          description: t('map_preview.permission_desc'),
          color: 'error',
          icon: 'i-lucide-alert-circle'
        })
      } else if (geolocation.isTooFar.value) {
        toast.add({
          title: t('map_preview.location_far'),
          description: t('map_preview.location_far_desc'),
          color: 'warning',
          icon: 'i-lucide-map-pin-off'
        })
      } else {
        // Timeout or other error
        const msg = geolocation.locationError.value === 'Request timeout' 
          ? t('map_preview.timeout_desc')
          : t('map_preview.error_desc')
          
        toast.add({
          title: t('map_preview.location_error'),
          description: msg,
          color: 'warning',
          icon: 'i-lucide-alert-triangle'
        })
      }
    }
  } else {
    // Already have location: frame it in this window
    const loc = geolocation.userLocation.value
    mapStore.updatePosition([{ lng: loc.lng, lat: loc.lat }], { zoom: 16, type: 'user' })
  }
}

const zoomInAnimated = () => {
  const map = mapStore.mapInstance
  mapStore.markUserMovedMap()
  if (map) {
    const currentZoom = map.getZoom()
    map.flyTo({
      zoom: currentZoom + 1,
      duration: 500,
      essential: mapStore.forceAnimations,
    })
  }
}

const zoomOutAnimated = () => {
  const map = mapStore.mapInstance
  mapStore.markUserMovedMap()
  if (map) {
    const currentZoom = map.getZoom()
    map.flyTo({
      zoom: currentZoom - 1,
      duration: 500,
      essential: mapStore.forceAnimations,
    })
  }
}

onMounted(() => {
  if (!props.isFallback) {
    if (placeholder.value && placeholder.value.parentElement) {
       mapStore.registerMapPreview(placeholder.value.parentElement)
    } else {
       mapStore.registerMapPreview()
    }
  }

  // If we're mounted while already in fullscreen (fallback MapPreview case or during navigation),
  // immediately apply fullscreen styles since the watcher won't catch it
  if (mapStore.isFullscreen) {
    nextTick(() => {
      containerStyle.value = {
        position: 'fixed',
        top: '0px',
        left: '0px',
        width: '100%',
        height: '100%',
        zIndex: '60'
      }
    })
  }
})

onUnmounted(() => {
  if (!props.isFallback) {
    if (placeholder.value && placeholder.value.parentElement) {
       mapStore.unregisterMapPreview(placeholder.value.parentElement)
    } else {
       mapStore.unregisterMapPreview()
    }
  }
})

// Fullscreen FLIP Animation Logic
const container = ref<HTMLElement | null>(null)
const placeholder = ref<HTMLElement | null>(null)
const isTransitioning = ref(false)
const containerStyle = ref<Record<string, string>>({})
// Track whether WE triggered the fullscreen change (vs external trigger like stop/vehicle click)
const internalToggle = ref(false)

// Watch for EXTERNAL fullscreen activations (e.g. stop/vehicle click calling setFullscreen directly)
watch(() => mapStore.isFullscreen, (newVal) => {
  if (internalToggle.value) {
    // We triggered this ourselves via toggleFullscreen — skip
    internalToggle.value = false
    return
  }

  if (newVal) {
    // External entry into fullscreen — immediately set fullscreen styles (no FLIP animation,
    // since the element is already teleported/repositioned by the time this watcher runs)
    containerStyle.value = {
      position: 'fixed',
      top: '0px',
      left: '0px',
      width: '100%',
      height: '100%',
      zIndex: '60'
    }
  } else {
    // External exit from fullscreen — reset styles
    containerStyle.value = {}
  }
})

let preFullscreenRect: DOMRect | null = null
let preFullscreenScrollY = 0

const FLIP_MS = 500
const FLIP_EASING = 'cubic-bezier(0.4, 0, 0.2, 1)'
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

/**
 * Where the window really is once the page has settled. The page around it animates too (header,
 * padding), and the scroll can move while fullscreen hides it: if the box did not land exactly on
 * the window, glide the last pixels instead of snapping when the inline styles are dropped.
 */
async function settleOnPlaceholder(el: HTMLElement, place: HTMLElement) {
  const target = place.getBoundingClientRect()
  const current = el.getBoundingClientRect()
  const off = Math.max(
    Math.abs(target.top - current.top), Math.abs(target.left - current.left),
    Math.abs(target.width - current.width), Math.abs(target.height - current.height),
  )
  if (off < 1) return
  el.style.transition = `all 180ms ${FLIP_EASING}`
  containerStyle.value = {
    position: 'fixed',
    top: `${target.top}px`,
    left: `${target.left}px`,
    width: `${target.width}px`,
    height: `${target.height}px`,
    zIndex: '60'
  }
  await wait(180)
}

const toggleFullscreen = async () => {
  if (isTransitioning.value) return

  const el = container.value
  const place = placeholder.value
  if (!el || !place) return

  isTransitioning.value = true
  mapStore.isTransitioning = true
  internalToggle.value = true

  if (!mapStore.isFullscreen) {
    // ENTERING Fullscreen
    // 1. Get initial position of the container
    const rect = el.getBoundingClientRect()
    // Cache the pristine DOM rect before any layout changes occur.
    // This perfectly captures the flex dimensions, media query heights, and paddings
    // to act as the target for our exit animation later.
    preFullscreenRect = rect
    preFullscreenScrollY = window.scrollY
    
    // 2. Set initial fixed position matching current spot
    containerStyle.value = {
      position: 'fixed',
      top: `${rect.top}px`,
      left: `${rect.left}px`,
      width: `${rect.width}px`,
      height: `${rect.height}px`,
      zIndex: '60'
    }

    // 3. Trigger state change (Teleport happens)
    // Skip immediate position update — we defer it to AFTER the FLIP animation
    mapStore.setFullscreen(true, true)

    // 4. Force reflow/next tick to properly apply styles after teleport
    await nextTick()
    
    // Disable transitions temporarily to snap to starting position
    el.style.transition = 'none'
    void el.offsetWidth
    
    // Enable CSS transition directly on DOM
    el.style.transition = `all ${FLIP_MS}ms ${FLIP_EASING}`
    
    // 5. Expand to full screen smoothly
    containerStyle.value = {
      position: 'fixed',
      top: '0px',
      left: '0px',
      width: '100%',
      height: `${window.innerHeight}px`,
      zIndex: '60'
    }

    // 6. Cleanup after FLIP transition, then re-center map content
    setTimeout(async () => {
      isTransitioning.value = false
      mapStore.isTransitioning = false
      el.style.transition = ''
      // Remove explicit px dimensions and rely exclusively on CSS classes (`fixed inset-0`)
      // to handle window resizing natively while in fullscreen.
      containerStyle.value = {}

      // BaseMap re-frames the current intention for the new window (or, if the person moved
      // the map, keeps their view and only re-centres the padding).
      mapStore.windowLayoutVersion++
    }, FLIP_MS)

  } else {
    // EXITING Fullscreen
    // Where the window will be, so the map camera moves there during the animation (BaseMap).
    const exitRect = preFullscreenRect || place.getBoundingClientRect()
    mapStore.fullscreenExitRect = {
      top: exitRect.top,
      left: exitRect.left,
      width: exitRect.width,
      height: exitRect.height,
      scrollY: preFullscreenRect ? preFullscreenScrollY : window.scrollY,
    }
    isTransitioning.value = true
    mapStore.isTransitioning = true
    mapStore.isExitingFullscreen = true
    // Mark as internal so the watcher skips when setFullscreen(false) fires
    internalToggle.value = true

    const currentRect = el.getBoundingClientRect()
    
    // 1. Instantly lock element to its exact current fullscreen viewport position
    containerStyle.value = {
      position: 'fixed',
      top: `${currentRect.top}px`,
      left: `${currentRect.left}px`,
      width: `${currentRect.width}px`,
      height: `${currentRect.height}px`,
      zIndex: '60'
    }

    // Wait for Vue to apply the inline styles and keep Teleport alive
    await nextTick()

    // Back where the person was on the page: the rect we animate to was measured there.
    if (preFullscreenRect && Math.abs(window.scrollY - preFullscreenScrollY) >= 1) {
      window.scrollTo({ top: preFullscreenScrollY, behavior: 'instant' as ScrollBehavior })
    }
    
    const targetRect = exitRect
    
    // 2. Disable transitions so the lock applies instantly without animating
    el.style.transition = 'none'
    
    // 3. Force browser reflow to physically paint the locked start position
    void el.offsetWidth
    
    // 4. Enable CSS transitions directly on the DOM node to bypass Vue reactivity batching delays
    el.style.transition = `all ${FLIP_MS}ms ${FLIP_EASING}`

    // 5. Update reactive state to target dimensions, triggering the CSS transition smoothly
    containerStyle.value = {
      position: 'fixed',
      top: `${targetRect.top}px`,
      left: `${targetRect.left}px`,
      width: `${targetRect.width}px`,
      height: `${targetRect.height}px`,
      zIndex: '60'
    }

    // Wait for the CSS transition to finish
    setTimeout(async () => {
      // The page's own transition (header, padding) runs for as long as ours: let it finish,
      // then land exactly on the window.
      await wait(40)
      await settleOnPlaceholder(el, place)
      // 6. Reset states and strip manual transition overrides
      el.style.transition = ''
      mapStore.setFullscreen(false)
      mapStore.isExitingFullscreen = false
      mapStore.fullscreenExitRect = null
      isTransitioning.value = false
      mapStore.isTransitioning = false
      
      // 7. Clear explicit styles so the component drops back into its static relative DOM wrapper
      containerStyle.value = {}

      // BaseMap re-frames the current intention for the new window (or, if the person moved
      // the map, keeps their view and only re-centres the padding).
      mapStore.windowLayoutVersion++
    }, FLIP_MS)
  }
}
</script>

<template>
  <div class="relative w-full pointer-events-none" :class="props.height" id="mapPreviewContainer">
    <!-- Placeholder to keep layout space when map is fullscreen/teleported -->
    <div ref="placeholder" class="absolute inset-0 pointer-events-none" :class="{ 'opacity-0': mapStore.isFullscreen }"></div>

    <Teleport to="body" :disabled="!mapStore.isFullscreen && !isTransitioning">
      <div 
        ref="container"
        
        class="overflow-hidden pointer-events-none"
        :class="[
          mapStore.isFullscreen ? 'fixed z-[60] inset-0' : 'absolute inset-0'
        ]"
        :style="containerStyle"
      >
        <!-- Default slot for custom overlaid controls (e.g. filters) -->
         <slot />

        <!-- Button container with responsive positioning -->
        <!-- Mobile: Bottom-Right -->
        <!-- Desktop: Top-Right -->
        <div class="absolute bottom-4 right-0 mr-4 z-10 pointer-events-auto flex flex-col gap-2">
          <UTooltip :text="mapStore.isFullscreen ? $t('map_preview.exit_fullscreen') : $t('map_preview.view_full_map')" :delay-duration="0">
            <UButton
              :aria-label="mapStore.isFullscreen ? $t('map_preview.exit_fullscreen') : $t('map_preview.view_full_map')"
              color="neutral"
              variant="solid"
              class="shadow-lg bg-white dark:bg-gray-800 hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-200 transition-all duration-300"
              :icon="mapStore.isFullscreen ? 'i-lucide-minimize-2' : 'i-lucide-maximize-2'"
              v-track-click="{ id: 'map_preview_toggle_fullscreen', data: { entering: !mapStore.isFullscreen, currentZoom: mapStore.zoom, pitch: mapStore.pitch } }"
              @click="toggleFullscreen"
            >
              <span class="hidden sm:flex items-center">
                <span class="label-anim" :class="mapStore.isFullscreen ? 'label-visible' : 'label-hidden'">
                  <span class="label-inner">{{ $t('map_preview.exit') }}</span>
                </span>
                <span class="label-anim" :class="!mapStore.isFullscreen ? 'label-visible' : 'label-hidden'">
                  <span class="label-inner">{{ $t('map_preview.view_full_map') }}</span>
                </span>
              </span>
            </UButton>
          </UTooltip>
        </div>
    
        <!-- Zoom controls: Bottom-Left -->
        <div class="absolute bottom-4 left-4 z-10 pointer-events-auto flex flex-row gap-2 transition-all duration-500">
          <UTooltip :text="$t('map_preview.zoom_out')" :delay-duration="0">
            <UButton
              :aria-label="$t('map_preview.zoom_out')"
              color="neutral"
              variant="solid"
              icon="i-lucide-minus"
              class="shadow-lg bg-white dark:bg-gray-800 hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-200"
              v-track-click="{ id: 'map_preview_zoom_out', data: { currentZoom: mapStore.zoom } }"
              @click="zoomOutAnimated()"
            />
          </UTooltip>
          
          <UTooltip :text="$t('map_preview.zoom_in')" :delay-duration="0">
            <UButton
              :aria-label="$t('map_preview.zoom_in')"
              color="neutral"
              variant="solid"
              icon="i-lucide-plus"
              class="shadow-lg bg-white dark:bg-gray-800 hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-200"
              v-track-click="{ id: 'map_preview_zoom_in', data: { currentZoom: mapStore.zoom } }"
              @click="zoomInAnimated()"
            />
          </UTooltip>
    
          <!-- Back to the chosen stop, line or bus, once the map has been moved away from it -->
          <UTooltip :text="$t('map_preview.recenter')" v-if="mapStore.canRecenter" :delay-duration="0">
            <UButton
              :aria-label="$t('map_preview.recenter')"
              color="primary"
              variant="solid"
              icon="i-lucide-locate-fixed"
              class="shadow-lg"
              v-track-click="{ id: 'map_preview_recenter', data: { context: mapStore.currentContext, vehicle: !!mapStore.selectedVehicle } }"
              @click="mapStore.recenter()"
            />
          </UTooltip>

          <!-- Add another button to center on current location by the user -->
          <UTooltip :text="$t('map_preview.center_location')" v-if="mapStore.showUserLocationButton" :delay-duration="0">
            <UButton
              :aria-label="$t('map_preview.center_location')"
              color="neutral"
              variant="solid"
              icon="i-lucide-map-pin"
              class="shadow-lg bg-white dark:bg-gray-800 hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-200"
              v-track-click="{ id: 'map_preview_center_location', data: { hasLocation: !!geolocation.userLocation.value } }"
              @click="clickLocationButton()"
            />
          </UTooltip>
    
          <!-- Reset Bearing (North) -->
          <UTooltip :text="$t('map_preview.reset_north')" v-if="Math.abs(mapStore.rotation) > 5" :delay-duration="0">
            <UButton
              :aria-label="$t('map_preview.reset_north')"
              color="neutral"
              variant="solid"
              icon="i-lucide-compass"
              class="shadow-lg bg-white dark:bg-gray-800 hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-200"
              v-track-click="{ id: 'map_preview_reset_north', data: { currentRotation: mapStore.rotation } }"
              @click="mapStore.mapInstance?.easeTo({ bearing: 0, essential: true })"
              :style="{ transform: `rotate(${mapStore.rotation * -1}deg)` }"
            />
          </UTooltip>
    
          <!-- Reset Pitch (3D) -->
          <UTooltip :text="$t('map_preview.reset_2d')" v-if="mapStore.pitch > 5" :delay-duration="0">
            <UButton
              :aria-label="$t('map_preview.reset_2d')"
              color="neutral"
              variant="solid"
              icon="i-lucide-box"
              class="shadow-lg bg-white dark:bg-gray-800 hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-200"
              v-track-click="{ id: 'map_preview_reset_2d', data: { currentPitch: mapStore.pitch } }"
              @click="mapStore.mapInstance?.easeTo({ pitch: 0, essential: true })"
            />
          </UTooltip>
    
        </div>
      </div>
    </Teleport>
  </div>
</template>

<style >

/* Make the brothers, al brothers and sistesr at the same level with same parent of the element #mapPreviewContainer to be pointer-events-auto include the previous elements*/

#mapPreviewContainer + *,
#mapPreviewContainer ~ * {
  pointer-events: auto;
}
#mapPreviewContainer {
  pointer-events: none;
}

/* ─── Fullscreen button label animation ─────────────────────────────────────
   We use modern CSS Grid 0fr to 1fr transitions to smoothly animate the physical layout width
   of the button container alongside the text fading.
   ─────────────────────────────────────────────────────────────────────────── */
.label-anim {
  display: grid;
  transition: grid-template-columns 0.45s cubic-bezier(0.4, 0, 0.2, 1), opacity 0.3s ease;
}

.label-anim.label-visible {
  grid-template-columns: 1fr;
  opacity: 1;
}

.label-anim.label-hidden {
  grid-template-columns: 0fr;
  opacity: 0;
}

.label-inner {
  white-space: nowrap;
  overflow: hidden;
}
</style>
