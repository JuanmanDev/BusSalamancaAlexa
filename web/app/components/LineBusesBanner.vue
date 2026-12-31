<script setup lang="ts">
import type { BusStop } from '~/types/bus'

/** The way into a line's page of buses: how many there are now and, in small, where they are. */
const props = defineProps<{ lineId: string, directions: { id: string, stops: BusStop[] }[] }>()

const localePath = useLocalePath()
const { buses, state } = useLineBuses(() => props.lineId)
/** Nothing to see there but the line: quiet colours. */
const none = computed(() => state.value !== 'looking' && !buses.value.length)

/** How far along each direction its buses are, 0–100. */
const tracks = computed(() => {
  const strips = props.directions.map(d => ({ id: d.id, stops: d.stops.map(s => s.id) }))
  const found = strips.map(() => [] as { id: string, at: number, estimate: boolean }[])
  for (const bus of buses.value) {
    const place = placeOnStrip(strips, bus.trip)
    if (place) found[place.direction]!.push({ id: bus.id, estimate: !!bus.isEstimate, at: (place.leg + place.done) / (strips[place.direction]!.stops.length - 1) * 100 })
  }
  return found
})
</script>

<template>
  <NuxtLink
    :to="localePath(`/line/${lineId}/buses`)"
    class="group block rounded-xl p-4 md:p-5 shadow-md transition hover:shadow-lg hover:brightness-110 active:scale-[0.99] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-500"
    :class="none ? 'bg-white/80 dark:bg-gray-800/80 text-gray-900 dark:text-white' : [getLineColor(lineId), 'text-white']"
    data-line-buses
    v-track-click="{ id: 'line_detail_open_buses', data: { lineId, buses: buses.length } }"
  >
    <span class="flex items-center gap-3">
      <span class="w-11 h-11 rounded-full flex items-center justify-center shrink-0" :class="none ? 'bg-gray-200 dark:bg-gray-700' : 'bg-white/20'">
        <UIcon name="i-lucide-bus" class="w-6 h-6" aria-hidden="true" />
      </span>
      <span class="min-w-0 flex-1">
        <span class="block text-lg font-bold leading-tight tabular-nums">
          {{ state === 'silent' ? $t('line_buses.silent') : none ? $t('line_buses.none') : buses.length ? $t('line_buses.count', { n: buses.length }) : $t('line_buses.live') }}
        </span>
        <span class="block text-sm">{{ $t(none ? 'line_buses.none_hint' : 'line_buses.hint') }}</span>
      </span>
      <UIcon name="i-lucide-chevron-right" class="w-6 h-6 shrink-0 transition-transform group-hover:translate-x-0.5 rtl:rotate-180" aria-hidden="true" />
    </span>
    <span v-if="!none && directions.length" class="mt-4 mb-1 grid gap-4" aria-hidden="true">
      <span v-for="(track, i) in tracks" :key="directions[i]!.id" class="relative block h-1 rounded-full bg-white/35 mx-1.5">
        <span
          v-for="bus in track"
          :key="bus.id"
          class="absolute top-1/2 w-3.5 h-3.5 -mt-[7px] -ms-[7px] rounded-full border-2 border-white shadow transition-[inset-inline-start] duration-1000 motion-reduce:transition-none"
          :class="bus.estimate ? getLineColor(lineId) : 'bg-white'"
          :style="{ insetInlineStart: `${bus.at}%` }"
        />
      </span>
    </span>
  </NuxtLink>
</template>
