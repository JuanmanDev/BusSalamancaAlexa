<script setup lang="ts">
import type { BusVehicle } from '~/types/bus'

/** The buses of a line now, on the map and along each direction. Pressing one follows it. */
const route = useRoute()
const localePath = useLocalePath()
const mapStore = useMapStore()
const { t } = useI18n()

const lineId = computed(() => route.params.id as string)
const { data: allLines } = await useBusLines()
const { data: allStops } = await useBusStops()
const { lineInfo, directions, routeParts } = useLineInfo(lineId, allLines, allStops)
const { buses, state } = useLineBuses(lineId)

type Times = Record<string, { stops: string[], times: { seconds: number, measured: boolean }[] }>
const { data: times } = await useFetch<Times>(() => `/api/bus/line/${encodeURIComponent(lineId.value)}/times`, {
  key: computed(() => `line-times-${lineId.value}`),
  default: () => ({}),
  // Not waited for when coming from another page: the stops are there, and make room when it comes.
  lazy: true,
})
/** By pair of stops: the directions listed leave out the stops the catalogue does not know. */
const timeBetween = computed(() => {
  const pairs = new Map<string, { seconds: number, measured: boolean }>()
  for (const { stops, times: legs } of Object.values(times.value ?? {})) {
    legs.forEach((leg, i) => {
      const pair = `${stops[i]}>${stops[i + 1]}`
      if (!pairs.get(pair)?.measured) pairs.set(pair, leg)
    })
  }
  return pairs
})

const strips = computed(() => directions.value.map(direction => ({
  ...direction,
  end: direction.name.split(' → ').at(-1) || direction.stops.at(-1)!.name,
  times: direction.stops.slice(1).map((stop, i) => timeBetween.value.get(`${direction.stops[i]!.id}>${stop.id}`)),
})))
const ids = computed(() => directions.value.map(d => ({ id: d.id, stops: d.stops.map(s => s.id) })))
const places = computed(() => buses.value.map(vehicle => ({ vehicle, place: placeOnStrip(ids.value, vehicle.trip) })))
const busesOf = (direction: number) => places.value.flatMap(({ vehicle, place }) =>
  place?.direction === direction ? [{ vehicle, leg: place.leg, done: place.done }] : [])
/** On a variant that is not listed, or on the way to its first stop. */
const elsewhere = computed(() => places.value.filter(({ place }) => !place).map(({ vehicle }) => vehicle))

async function open(vehicle: BusVehicle, from: HTMLElement) {
  await morph(from, () => mapStore.vehicleClick(vehicle, true), () => document.querySelector('[data-vehicle-card]'))
  document.querySelector<HTMLElement>('[data-close-vehicle]')?.focus({ preventScroll: true })
}

const name = computed(() => lineInfo.value?.name ?? '')
const title = computed(() => t('line_buses.title', { id: lineId.value }))
usePageSeo({
  title: () => t('seo.line_buses_title', { id: lineId.value }),
  // Night lines have no name in the catalogue.
  description: () => name.value ? t('seo.line_buses_description', { id: lineId.value, name: name.value }) : `${title.value}, Salamanca. ${t('index.subtitle')}.`,
  image: () => lineInfo.value ? `/og/line/${lineId.value}.jpg` : '/og/home.jpg',
})
useBreadcrumbs(computed(() => [
  { name: t('nav.home'), path: localePath('/') },
  { name: t('nav.lines'), path: localePath('/lines') },
  { name: `${t('search_modal.line')} ${lineId.value}`, path: localePath(`/line/${lineId.value}`) },
  { name: title.value },
]))

onMounted(() => mapStore.setContextToLinePage(lineId.value, { buses: true }))
watch(lineId, id => mapStore.setContextToLinePage(id, { buses: true }))
</script>

<template>
  <div class="md:flex md:min-h-full" v-track-view="{ id: 'line_buses_page', data: { lineId } }">
    <div class="md:flex-1 md:sticky md:top-16 md:h-[calc(100vh-4rem)] shrink-0 md:order-first z-0">
      <MapPreview height="h-[40vh] md:h-full" />
    </div>

    <div class="w-full md:w-[400px] lg:w-[450px] shrink-0 flex flex-col pointer-events-auto relative z-10 page-column">
      <div class="px-2.5 py-2.5 md:p-4 space-y-2.5 md:space-y-4 flex-1">
        <div class="glass-card p-3 md:p-5" :data-vt-card="`line:${lineId}`">
          <nav class="flex items-center gap-2 text-sm text-gray-600 dark:text-gray-400 mb-2" :aria-label="$t('nav.lines')">
            <NuxtLink :to="localePath('/lines')" class="hover:text-primary-500 transition-colors">{{ $t('nav.lines') }}</NuxtLink>
            <UIcon name="i-lucide-chevron-right" class="w-4 h-4 rtl:rotate-180" aria-hidden="true" />
            <NuxtLink :to="localePath(`/line/${lineId}`)" class="hover:text-primary-500 transition-colors">{{ $t('search_modal.line') }} {{ lineId }}</NuxtLink>
          </nav>
          <div class="flex items-center gap-3 md:gap-4">
            <div
              class="w-12 h-12 md:w-16 md:h-16 rounded-xl md:rounded-2xl flex items-center justify-center text-white shadow-lg shrink-0"
              :class="getLineColor(lineId)"
              :data-vt-badge="`line:${lineId}`"
            >
              <span class="text-2xl md:text-3xl font-bold">{{ lineId }}</span>
            </div>
            <div class="min-w-0 flex-1">
              <h1 class="text-lg md:text-xl font-bold leading-tight text-gray-900 dark:text-white">{{ title }}</h1>
              <p v-if="name" class="text-sm text-gray-600 dark:text-gray-400 truncate" :data-vt="`line:${lineId}`">
                {{ routeParts ? `${routeParts.origin} – ${routeParts.destination}` : name }}
              </p>
            </div>
          </div>
          <div class="mt-3 flex items-center justify-between gap-3 text-sm">
            <p class="font-semibold tabular-nums text-gray-900 dark:text-white" role="status" data-bus-count>
              {{ buses.length ? $t('line_buses.count', { n: buses.length }) : $t(`line_buses.${{ looking: 'looking', silent: 'silent', known: 'none' }[state]}`) }}
            </p>
            <UButton
              :to="localePath(`/line/${lineId}`)"
              size="sm"
              color="neutral"
              variant="soft"
              icon="i-lucide-list"
              class="shrink-0"
              v-track-click="{ id: 'line_buses_to_stops', data: { lineId } }"
            >
              {{ $t('nav.stops') }}
            </UButton>
          </div>
          <p v-if="buses.some(bus => bus.isEstimate)" class="mt-2 flex items-center gap-2 text-xs text-gray-600 dark:text-gray-300" data-estimate-legend>
            <span class="w-6 h-3.5 rounded-full border-2 border-dashed bg-white shrink-0" :style="{ borderColor: getLineColorHex(lineId) }" aria-hidden="true" />
            {{ $t('map_card.estimated') }}
          </p>
        </div>

        <section v-if="elsewhere.length" class="glass-card p-3 md:p-5">
          <h2 class="mb-2 font-semibold text-gray-900 dark:text-white">{{ $t('line_buses.elsewhere') }}</h2>
          <ul class="flex flex-wrap gap-x-3 gap-y-1">
            <li v-for="vehicle in elsewhere" :key="vehicle.id">
              <button type="button" class="group h-11 flex items-center gap-1 rounded-full" :data-bus="vehicle.id" @click="open(vehicle, $event.currentTarget as HTMLElement)">
                <BusDot :line-id="lineId" :estimate="vehicle.isEstimate" />
                <BusPill :line-id="lineId" :bus-id="vehicle.id" :estimate="vehicle.isEstimate" />
              </button>
            </li>
          </ul>
        </section>

        <section v-for="(strip, i) in strips" :key="strip.id" class="glass-card p-3 md:p-5">
          <h2 class="mb-1 flex items-center gap-2 font-semibold text-gray-900 dark:text-white">
            <UIcon name="i-lucide-arrow-down" class="w-5 h-5 shrink-0 text-primary-500" aria-hidden="true" />
            <span class="min-w-0 truncate">{{ $t('map_card.heading_to', { name: strip.end }) }}</span>
          </h2>
          <LineStrip :line-id="lineId" :stops="strip.stops" :times="strip.times" :buses="busesOf(i)" @open="open" />
        </section>

        <p v-if="strips.length" class="glass-card p-3 md:px-5 flex items-start gap-2 text-xs text-gray-700 dark:text-gray-300">
          <UIcon name="i-lucide-info" class="w-4 h-4 shrink-0" aria-hidden="true" />
          {{ $t('line_buses.spacing') }}
        </p>
      </div>
    </div>
  </div>
</template>
