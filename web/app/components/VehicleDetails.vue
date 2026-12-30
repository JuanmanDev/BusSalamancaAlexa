<script setup lang="ts">
/** The bus chosen on the map: number, line, where it is heading, and whether the map follows it. */
const mapStore = useMapStore()
const router = useRouter()
const localePath = useLocalePath()
const { locale } = useI18n()
const { now } = useAppLifecycle()
const arrivals = useArrivalsStore()

const STALE_MS = 30_000

const vehicle = computed(() => mapStore.selectedVehicle)
const isStale = computed(() => !!vehicle.value?.timestamp && now.value - vehicle.value.timestamp > STALE_MS)
const clock = computed(() => new Intl.DateTimeFormat(locale.value, { hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: 'Europe/Madrid' }))
const updatedAt = computed(() => vehicle.value?.timestamp ? clock.value.format(vehicle.value.timestamp) : '')
const destination = computed(() => vehicle.value?.destination || mapStore.selectedTrip?.destination || '')
/** When it gets to the stop where someone waits for it, as that stop's list says. */
const awaited = computed(() => {
  const stop = mapStore.waitingStop
  return stop ? arrivals.view(stop.id, now.value).arrivals.find(a => a.vehicleRef === vehicle.value?.id) : undefined
})
/** Turned with the map, so that it points the way the bus moves on screen. */
const arrowAngle = computed(() => vehicle.value?.bearing ? vehicle.value.bearing - mapStore.rotation : null)

// Now and then, a note on how late positions come. Decided once per bus opened (the bus itself is
// replaced on every reading), and shown when the card has finished sliding in.
const NOTE_DELAY_MS = 600
const showNote = ref(false)
/** How an estimated position is worked out: only for who asks. */
const showHow = ref(false)
let noteTimer: ReturnType<typeof setTimeout> | undefined
watch(() => vehicle.value?.id, (id) => {
  clearTimeout(noteTimer)
  showNote.value = false
  showHow.value = false
  if (import.meta.client && id && busNoteDue()) noteTimer = setTimeout(() => { showNote.value = true }, NOTE_DELAY_MS)
}, { immediate: true })
onBeforeUnmount(() => clearTimeout(noteTimer))

const nextStop = computed(() => mapStore.waitingStop ? undefined : mapStore.stops.find(s => s.id === vehicle.value?.trip?.to))

/** Back to the list it was opened from, the card shrinks into its place there. */
async function close() {
  const inList = () => mapStore.onlyBuses ? document.querySelector<HTMLElement>(`[data-bus="${CSS.escape(id)}"]`) : null
  const id = vehicle.value!.id
  if (!inList()) return mapStore.closeVehicle()
  await morph(document.querySelector('[data-vehicle-card]'), () => mapStore.closeVehicle(), inList)
  inList()?.focus({ preventScroll: true })
}

async function goToLine(lineId: string) {
  // The page first: this card has to be there still when its line's name leaves for the title.
  await router.push(localePath(`/line/${lineId}`))
  mapStore.leaveDetails()
}
</script>

<template>
  <div v-if="vehicle">
    <div class="h-2 w-full" :class="getLineColor(vehicle.lineId)" />
    <div class="p-4">
      <div class="flex items-start gap-3">
        <div class="w-12 h-12 rounded-xl flex items-center justify-center text-white shadow-md shrink-0" :class="getLineColor(vehicle.lineId)" :data-vt-badge="`line:${vehicle.lineId}`">
          <span class="text-xl font-bold">{{ vehicle.lineId }}</span>
        </div>
        <div class="min-w-0 flex-1">
          <h2 class="font-bold text-lg text-gray-900 dark:text-white leading-tight">{{ $t('map_card.bus_number', { id: vehicle.id }) }}</h2>
          <p class="text-sm text-gray-600 dark:text-gray-300" :data-vt="`line:${vehicle.lineId}`">
            {{ $t('map.line_single', { id: vehicle.lineId }) }}<template v-if="vehicle.lineName"> · {{ vehicle.lineName }}</template>
          </p>
        </div>
        <UButton
          color="neutral"
          variant="ghost"
          icon="i-lucide-x"
          size="sm"
          :aria-label="$t('general.close')"
          v-track-click="{ id: 'map_close_vehicle_card', data: { vehicleId: vehicle.id } }"
          data-close-vehicle
          @click="close"
        />
      </div>

      <p class="mt-3 flex items-center gap-2 font-semibold text-gray-900 dark:text-white">
        <UIcon
          v-if="arrowAngle !== null"
          name="i-lucide-navigation-2"
          class="w-5 h-5 shrink-0 text-primary-500 transition-transform duration-500"
          :style="{ transform: `rotate(${arrowAngle}deg)` }"
        />
        {{ destination ? $t('map_card.heading_to', { name: destination }) : $t('map_card.en_route') }}
      </p>

      <p v-if="nextStop" class="mt-2 flex items-center gap-2 text-sm text-gray-700 dark:text-gray-200" data-next-stop>
        <UIcon name="i-lucide-map-pin" class="w-5 h-5 shrink-0 text-primary-500" aria-hidden="true" />
        <span class="min-w-0 truncate">{{ $t('line_buses.next_stop', { name: nextStop.name }) }}</span>
      </p>

      <div v-if="vehicle.isEstimate" class="mt-1 text-xs text-gray-600 dark:text-gray-300" data-estimated>
        <button
          type="button"
          class="min-h-8 max-w-full flex items-center gap-1.5 hover:text-gray-900 dark:hover:text-white"
          :aria-expanded="showHow"
          aria-controls="bus-estimate-how"
          v-track-click="{ id: 'map_estimate_info', data: { opening: !showHow } }"
          @click="showHow = !showHow"
        >
          <UIcon name="i-lucide-clock" class="w-3.5 h-3.5 mx-[3px] shrink-0" aria-hidden="true" />
          <span class="truncate">{{ $t('map_card.estimated') }}</span>
          <UIcon name="i-lucide-info" class="w-4 h-4 shrink-0 text-primary-600 dark:text-primary-400" aria-hidden="true" />
        </button>
        <div id="bus-estimate-how">
          <Transition name="bus-note">
            <div v-if="showHow" class="bus-note">
              <p class="min-h-0 overflow-hidden">{{ $t('map_card.estimated_how') }}</p>
            </div>
          </Transition>
        </div>
      </div>

      <p v-if="mapStore.waitingStop" class="mt-2 flex items-center gap-2 text-sm text-gray-700 dark:text-gray-200">
        <UIcon name="i-lucide-map-pin" class="w-5 h-5 shrink-0 text-primary-500" aria-hidden="true" />
        <span class="flex-1 min-w-0 truncate">{{ mapStore.waitingStop.name }}</span>
        <span v-if="awaited" class="shrink-0 font-bold tabular-nums text-gray-900 dark:text-white">
          <template v-if="awaited.minutesLow !== null && awaited.minutesHigh !== null">{{ awaited.minutesLow }}–{{ awaited.minutesHigh }}</template><template v-else>{{ awaited.approximate ? '≈' : '' }}{{ awaited.minutes }}</template>
          {{ $t('arrivals.minutes_short') }}
        </span>
      </p>

      <div class="mt-3 mb-4 flex items-center justify-between gap-2 text-sm text-gray-600 dark:text-gray-300">
        <span v-if="mapStore.followingVehicle" class="flex items-center gap-1.5">
          <UIcon name="i-lucide-locate-fixed" class="w-4 h-4 text-green-600 dark:text-green-400" />
          {{ $t('map_card.following_vehicle') }}
        </span>
        <UButton
          v-else
          size="sm"
          color="primary"
          variant="soft"
          icon="i-lucide-locate"
          v-track-click="{ id: 'map_follow_vehicle', data: { vehicleId: vehicle.id, lineId: vehicle.lineId } }"
          @click="mapStore.followVehicle()"
        >
          {{ $t('map_card.follow') }}
        </UButton>
        <span v-if="updatedAt" class="flex items-center gap-1 text-xs" :class="isStale ? 'text-red-600 dark:text-red-400 font-bold' : ''">
          <UIcon :name="isStale ? 'i-lucide-alert-triangle' : 'i-lucide-clock'" class="w-3 h-3" />
          {{ updatedAt }}
        </span>
      </div>

      <Transition name="bus-note">
        <div v-if="showNote" class="bus-note" data-bus-note>
          <p class="min-h-0 overflow-hidden text-xs text-gray-500 dark:text-gray-400">
            <span class="flex items-start gap-1.5 pb-3">
              <UIcon name="i-lucide-info" class="w-4 h-4 shrink-0" aria-hidden="true" />
              {{ $t('map_card.position_delay') }}
            </span>
          </p>
        </div>
      </Transition>

      <UButton
        block
        color="primary"
        icon="i-lucide-map"
        v-track-click="{ id: 'map_go_to_line_details', data: { lineId: vehicle.lineId, vehicleId: vehicle.id } }"
        @click="goToLine(vehicle.lineId)"
      >
        {{ $t('map_card.view_line_route') }}
      </UButton>
    </div>
  </div>
</template>

<style scoped>
/* Grows from nothing: 0fr to 1fr animates to the text's own height in every browser. */
.bus-note {
  display: grid;
  grid-template-rows: 1fr;
}

.bus-note-enter-active,
.bus-note-leave-active {
  transition: grid-template-rows 0.4s ease-out, opacity 0.5s ease-out;
}

.bus-note-enter-from,
.bus-note-leave-to {
  grid-template-rows: 0fr;
  opacity: 0;
}

@media (prefers-reduced-motion: reduce) {
  .bus-note-enter-active,
  .bus-note-leave-active {
    transition: opacity 0.2s;
  }
}
</style>
