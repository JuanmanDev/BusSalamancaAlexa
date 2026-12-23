<script setup lang="ts">
/**
 * One line of text that never wraps. When it does not fit it moves along by itself, there and back
 * twice, and can be dragged by hand at any time, which ends the movement. The whole text is in the
 * page, so readers and search see it all; with reduced motion it only moves by hand.
 */
const props = withDefaults(defineProps<{ text: string, tag?: string }>(), { tag: 'span' })

const SPEED_PX_S = 35
const REST_MS = 1600
const ROUNDS = 2

const box = useTemplateRef<HTMLElement>('box')
const overflows = ref(false)
let frame = 0
let touched = false
let width = -1

function stop() {
  cancelAnimationFrame(frame)
  frame = 0
}

/** The person took over. */
function takeOver() {
  touched = true
  stop()
}

function play() {
  stop()
  const el = box.value
  if (!el) return
  const distance = el.scrollWidth - el.clientWidth
  overflows.value = distance > 1
  if (!overflows.value || touched || !window.matchMedia('(prefers-reduced-motion: no-preference)').matches) return
  // Right-to-left scrolls towards negative values.
  const sign = getComputedStyle(el).direction === 'rtl' ? -1 : 1
  const travel = distance / SPEED_PX_S * 1000
  const round = 2 * (REST_MS + travel)
  const started = performance.now()
  const step = (now: number) => {
    const elapsed = Math.max(0, now - started)
    const t = elapsed % round
    const along = t < REST_MS ? 0
      : t < REST_MS + travel ? (t - REST_MS) / travel
        : t < 2 * REST_MS + travel ? 1
          : 1 - (t - 2 * REST_MS - travel) / travel
    const done = elapsed >= round * ROUNDS
    el.scrollLeft = done ? 0 : sign * distance * along
    if (!done) frame = requestAnimationFrame(step)
  }
  frame = requestAnimationFrame(step)
}

useResizeObserver(box, ([entry]) => {
  const now = Math.round(entry!.contentRect.width)
  if (now === width) return
  width = now
  play()
})
// A new text does not resize the box.
watch(() => props.text, async () => {
  touched = false
  await nextTick()
  if (box.value) box.value.scrollLeft = 0
  play()
})
onBeforeUnmount(stop)
</script>

<template>
  <component
    :is="tag"
    ref="box"
    class="scrolling-text block min-w-0 overflow-x-auto overflow-y-hidden whitespace-nowrap"
    :class="{ 'is-long': overflows }"
    :tabindex="overflows ? 0 : undefined"
    @pointerdown="takeOver"
    @wheel.passive="takeOver"
    @focus="takeOver"
  >{{ text }}</component>
</template>

<style scoped>
.scrolling-text {
  scrollbar-width: none;
  overscroll-behavior-x: contain;
}
.scrolling-text::-webkit-scrollbar {
  display: none;
}
.is-long {
  padding-inline-end: 1.25rem;
  mask-image: linear-gradient(to right, transparent, #000 0.5rem, #000 calc(100% - 1.25rem), transparent);
  margin-inline-start: -0.5rem;
  padding-inline-start: 0.5rem;
  max-width: calc(100% + 0.5rem);
}
</style>
