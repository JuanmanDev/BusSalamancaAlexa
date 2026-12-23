<script setup lang="ts">
/**
 * For a few seconds after opening a stop, a fine line from its title to the stop on the map, so
 * that it is clear they are the same thing. Shown once, when the map has come to rest on it, and
 * only where the map is beside the page: on a phone the title is right under it.
 */
const props = defineProps<{ stopId: string, lng: number, lat: number }>()

const SHOW_MS = 3500
const GIVE_UP_MS = 12_000
const CHECK_MS = 120
const MARKER_RADIUS = 18

const mapStore = useMapStore()
const colorMode = useColorMode()
/** Black on a light map, white on a dark one, whatever the page is. */
const onDark = computed(() => mapStyleOf(mapStore.mapStyle, colorMode.value === 'dark').dark)
const shown = ref(false)
const path = ref('')
const end = ref({ x: 0, y: 0 })
let frame = 0
let hideTimer: ReturnType<typeof setTimeout> | undefined
let checkTimer: ReturnType<typeof setInterval> | undefined

/** Both ends in screen px, or null when either cannot be seen. */
function measure() {
  const map = mapStore.mapInstance
  const view = mapStore.activeMapPreviewElement?.getBoundingClientRect()
  const title = document.querySelector(`main h1[data-vt="stop:${CSS.escape(props.stopId)}"]`)?.getBoundingClientRect()
  const badge = document.querySelector(`main [data-vt-badge="stop:${CSS.escape(props.stopId)}"]`)?.getBoundingClientRect() ?? title
  if (!map || !view || !title || !badge || mapStore.isFullscreen || !mapStore.isWide) return null
  const canvas = map.getContainer().getBoundingClientRect()
  const at = map.project([props.lng, props.lat])
  const x = at.x + canvas.left
  const y = at.y + canvas.top
  const header = document.querySelector('header')?.getBoundingClientRect().bottom ?? 0
  if (x < view.left || x > view.right || y < Math.max(view.top, header) || y > view.bottom) return null
  if (title.bottom < header || title.top > innerHeight) return null
  // The number's square and the name, as one.
  return { x, y, title: { left: Math.min(badge.left, title.left), right: Math.max(badge.right, title.right), middle: title.top + title.height / 2 } }
}

function draw() {
  const m = measure()
  if (!m) return false
  const { x, y, title } = m
  // From the side of the title that faces the map, to the ring around the stop.
  const onLeft = x < title.left
  const fromX = onLeft ? title.left - 6 : title.right + 6
  const fromY = title.middle
  const half = (x - fromX) / 2
  if (Math.abs(x - fromX) <= MARKER_RADIUS) return false
  path.value = `M${fromX} ${fromY}C${fromX + half} ${fromY} ${x - half} ${y} ${x + (onLeft ? MARKER_RADIUS : -MARKER_RADIUS)} ${y}`
  end.value = { x, y }
  return true
}

function follow() {
  if (!draw()) return hide()
  frame = requestAnimationFrame(follow)
}

function hide() {
  cancelAnimationFrame(frame)
  clearTimeout(hideTimer)
  shown.value = false
}

onMounted(() => {
  const started = Date.now()
  let restingFor = 0
  checkTimer = setInterval(() => {
    if (Date.now() - started > GIVE_UP_MS) return clearInterval(checkTimer)
    const event = mapStore.positionEvent
    const ready = event?.type === 'stop' && event.points[0]?.lng === props.lng
      && !mapStore.mapInstance?.isMoving() && !('pageChange' in document.documentElement.dataset) && measure()
    restingFor = ready ? restingFor + 1 : 0
    if (restingFor < 3) return
    clearInterval(checkTimer)
    shown.value = true
    follow()
    hideTimer = setTimeout(hide, SHOW_MS)
  }, CHECK_MS)
})
onBeforeUnmount(() => {
  clearInterval(checkTimer)
  hide()
})
</script>

<template>
  <ClientOnly>
    <Teleport to="body">
      <Transition name="connector">
        <svg v-if="shown" class="stop-connector fixed inset-0 z-40 w-full h-full pointer-events-none" :class="onDark ? 'text-white' : 'text-black'" aria-hidden="true">
          <path :d="path" pathLength="1" />
          <circle :cx="end.x" :cy="end.y" :r="MARKER_RADIUS" />
        </svg>
      </Transition>
    </Teleport>
  </ClientOnly>
</template>

<style scoped>
path,
circle {
  fill: none;
  stroke: currentColor;
  stroke-width: 1.25;
  stroke-opacity: 0.6;
  stroke-linecap: round;
}
.connector-leave-active {
  transition: opacity 0.4s ease;
}
.connector-leave-to {
  opacity: 0;
}
@media (prefers-reduced-motion: no-preference) {
  path {
    stroke-dasharray: 1;
    animation: connector-draw 0.6s ease-out both;
  }
  circle {
    animation: connector-ring 0.3s 0.5s ease-out both;
  }
}
@keyframes connector-draw {
  from { stroke-dashoffset: 1; }
}
@keyframes connector-ring {
  from { opacity: 0; }
}
</style>
