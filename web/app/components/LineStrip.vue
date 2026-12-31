<script setup lang="ts">
import type { BusStop, BusVehicle } from '~/types/bus'

/**
 * A direction of a line, top to bottom: the stops, quiet and as far apart as the bus takes between
 * them, and over them the buses, which are the ones to press.
 */
const props = defineProps<{
  lineId: string
  stops: BusStop[]
  /** From each stop to the next. */
  times: ({ seconds: number, measured: boolean } | undefined)[]
  buses: { vehicle: BusVehicle, leg: number, done: number }[]
}>()
const emit = defineEmits<{ open: [vehicle: BusVehicle, from: HTMLElement] }>()

const { t, locale } = useI18n()

/** Half the height of a bus, which is also the room above the first stop and below the last. */
const HALF = 22
const BUS_ROOM = 42

const gaps = computed(() => props.stops.slice(1).map((_, i) => gapOf(props.times[i]?.seconds)))
const tops = computed(() => {
  let top = 0
  return [0, ...gaps.value.map(gap => top += gap)]
})

const placed = computed(() => {
  const list = props.buses
    .map(bus => ({ ...bus, top: tops.value[bus.leg]! + bus.done * gaps.value[bus.leg]! }))
    .sort((a, b) => a.top - b.top)
  const spreadTops = spread(list.map(bus => bus.top), BUS_ROOM)
  return list.map((bus, i) => ({ ...bus, top: spreadTops[i]! }))
})
const height = computed(() => Math.max(tops.value.at(-1)!, placed.value.at(-1)?.top ?? 0) + 2 * HALF)

/** "40 s", "1,5 min"; with "≈" when no bus has been timed there yet. */
function took(time: { seconds: number, measured: boolean } | undefined): string {
  if (!time) return ''
  const short = time.seconds < 55
  const text = new Intl.NumberFormat(locale.value, { style: 'unit', unit: short ? 'second' : 'minute', unitDisplay: 'short' })
    .format(short ? Math.max(10, Math.round(time.seconds / 10) * 10) : Math.round(time.seconds / 30) / 2)
  return time.measured ? text : `≈${text}`
}

function label(bus: { vehicle: BusVehicle, leg: number }) {
  return [
    t('map_card.bus_number', { id: bus.vehicle.id }),
    t('line_buses.next_stop', { name: props.stops[bus.leg + 1]?.name ?? '' }),
    ...(bus.vehicle.isEstimate ? [t('map_card.estimated')] : []),
  ].join('. ')
}
</script>

<template>
  <div class="relative" :style="{ height: `${height}px` }" data-line-strip>
    <ol>
      <li
        v-for="(stop, i) in stops"
        :key="`${i}-${stop.id}`"
        class="absolute inset-x-0 h-4 -mt-2 flex items-center text-xs text-gray-600 dark:text-gray-400"
        :style="{ top: `${tops[i]! + HALF}px` }"
      >
        <span
          v-if="i < stops.length - 1"
          class="absolute start-[4.75rem] -ms-px w-0.5 top-2 opacity-40"
          :class="getLineColor(lineId)"
          :style="{ height: `${gaps[i]}px` }"
          aria-hidden="true"
        />
        <span
          class="absolute start-[4.75rem] -ms-1 w-2 h-2 rounded-full border-2 border-gray-400 bg-white dark:border-gray-500 dark:bg-gray-900"
          aria-hidden="true"
        />
        <span class="ps-[6.25rem] pe-28 min-w-0" :class="{ 'font-semibold text-gray-800 dark:text-gray-200': !i || i === stops.length - 1 }"><span class="block truncate rtl:text-right" dir="auto">{{ stop.name }}</span></span>
        <span
          v-if="i < stops.length - 1 && times[i]"
          class="absolute start-0 w-14 text-end text-[11px] leading-4 tabular-nums whitespace-nowrap"
          :style="{ top: `${gaps[i]! / 2}px` }"
          data-leg-time
        >{{ took(times[i]) }}</span>
      </li>
    </ol>

    <button
      v-for="bus in placed"
      :key="bus.vehicle.id"
      type="button"
      class="group absolute top-0 start-[3.75rem] end-0 h-11 pe-0 flex items-center justify-between rounded-full transition-transform duration-1000 motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-primary-500"
      :style="{ transform: `translateY(${bus.top}px)` }"
      :aria-label="label(bus)"
      :data-bus="bus.vehicle.id"
      v-track-click="{ id: 'line_buses_open_bus', data: { lineId, vehicleId: bus.vehicle.id } }"
      @click="emit('open', bus.vehicle, $event.currentTarget as HTMLElement)"
    >
      <BusDot :line-id="lineId" :estimate="bus.vehicle.isEstimate" />
      <BusPill :line-id="lineId" :bus-id="bus.vehicle.id" :estimate="bus.vehicle.isEstimate" />
    </button>
  </div>
</template>
