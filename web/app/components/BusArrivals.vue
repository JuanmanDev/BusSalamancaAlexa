<script setup lang="ts">
import type { StopArrivalsView } from '~/stores/arrivals'

/** A bus this close leaves no time for an alert (minutes). */
const TOO_CLOSE_TO_ALERT = 2

const props = defineProps<{
  view: StopArrivalsView
  stopId: string
  /** Show at most this many arrivals (compact cards on the home screen). */
  limit?: number
  compact?: boolean
}>()

const emit = defineEmits<{ retry: [] }>()

const localePath = useLocalePath()
const { locale, t } = useI18n()
const formatDay = useFormatDay()
const notification = useArrivalNotification()
const mapStore = useMapStore()
const toast = useToast()

const shown = computed(() => props.limit ? props.view.arrivals.slice(0, props.limit) : props.view.arrivals)

/** Room for "min · approx." only when a row says so: the rest goes to the destination. */
const someApproximate = computed(() => shown.value.some(a => a.approximate))
const someLocatable = computed(() => shown.value.some(a => a.vehicleRef))

async function seeBus(vehicleRef: string) {
  if (await mapStore.showWaitedBus(vehicleRef, props.stopId)) return
  toast.add({ title: t('arrivals.bus_not_located'), color: 'warning', icon: 'i-lucide-map-pin-off' })
}

/** One explanation per line and status among the unconfirmed buses shown. */
const statusNotes = computed(() => {
  const byKey = new Map<string, { lineId: string, status: 'doubtful' | 'lost' }>()
  for (const a of shown.value) {
    if (a.status !== 'ok') byKey.set(`${a.lineId}:${a.status}`, { lineId: a.lineId, status: a.status })
  }
  return [...byKey].map(([key, note]) => ({ key, ...note }))
})

const statusStyles = {
  doubtful: {
    icon: 'i-lucide-triangle-alert',
    text: 'text-amber-700 dark:text-amber-400',
    badge: 'bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-300',
  },
  lost: {
    icon: 'i-lucide-wifi-off',
    text: 'text-gray-500 dark:text-gray-400',
    badge: 'bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300 border border-dashed border-gray-400 dark:border-gray-500',
  },
} as const

function getTimeColor({ minutes, status }: StopArrivalsView['arrivals'][number]): string {
  if (status !== 'ok') return statusStyles[status].text
  if (minutes <= 2) return 'text-red-500 dark:text-red-400'
  if (minutes <= 5) return 'text-orange-500 dark:text-orange-400'
  return 'text-primary-600 dark:text-primary-400'
}

// Building a formatter is slow, and the list is drawn again every second.
const clock = computed(() => new Intl.DateTimeFormat(locale.value, { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Madrid' }))
function formatClock(at: number): string {
  return clock.value.format(at)
}

</script>

<template>
  <div class="relative" :class="compact ? 'min-h-[48px]' : 'min-h-[100px]'">
    <!-- Nothing trustworthy to show yet -->
    <div v-if="view.loading" class="space-y-2" aria-busy="true">
      <div
        v-for="i in (compact ? 2 : 3)"
        :key="i"
        class="flush-row bg-white/80 dark:bg-gray-800/80 animate-pulse-subtle"
        :class="{ 'flush-sm': compact }"
      >
        <div class="flush-badge bg-gray-200 dark:bg-gray-700" />
        <div class="flush-body space-y-2">
          <div class="w-32 h-3 bg-gray-200 dark:bg-gray-700 rounded" />
          <div v-if="!compact" class="w-24 h-3 bg-gray-200 dark:bg-gray-700 rounded" />
        </div>
        <div class="w-10 h-6 self-center bg-gray-200 dark:bg-gray-700 rounded-lg" />
      </div>
    </div>

    <!-- Could not get arrivals, and nothing recent enough to show instead -->
    <div
      v-else-if="view.error && !view.arrivals.length"
      class="flex items-center gap-3 rounded-lg p-3 text-sm text-red-600 dark:text-red-400 bg-red-50/70 dark:bg-red-950/30"
      role="alert"
    >
      <UIcon name="i-lucide-alert-circle" class="w-5 h-5 shrink-0" />
      <span class="flex-1">{{ $t(`errors.${view.error}`) }}</span>
      <UButton size="xs" variant="ghost" @click.stop.prevent="emit('retry')">
        {{ $t('stop_detail.error_retry') }}
      </UButton>
    </div>

    <!-- The newest data there is is too old to count down from: say so instead of showing it -->
    <div
      v-else-if="view.discarded"
      class="flex items-center gap-3 rounded-lg p-3 text-sm text-amber-700 dark:text-amber-400 bg-amber-50/70 dark:bg-amber-950/30"
      role="status"
    >
      <UIcon name="i-lucide-clock-alert" class="w-5 h-5 shrink-0" />
      <span class="flex-1">{{ $t('arrivals.no_recent_data') }}</span>
      <UButton size="xs" variant="ghost" @click.stop.prevent="emit('retry')">
        {{ $t('stop_detail.error_retry') }}
      </UButton>
    </div>

    <div v-else-if="!view.arrivals.length" class="text-center text-gray-500 dark:text-gray-400" :class="compact ? 'py-2 text-sm' : 'py-8'">
      <UIcon v-if="!compact" name="i-lucide-bus" class="w-10 h-10 mx-auto mb-3 opacity-50" />
      <p>{{ $t('arrivals.no_arrivals') }}</p>
    </div>

    <TransitionGroup
      v-else
      name="list"
      tag="ul"
      :class="compact ? 'space-y-1' : 'space-y-1.5'"
      v-track-view="'bus_arrivals_list'"
    >
      <li
        v-for="arrival in shown"
        :key="arrival.key"
        class="flush-row bg-white/80 dark:bg-gray-800/80 transition-colors"
        :class="[
          compact ? 'flush-sm' : 'hover:bg-white dark:hover:bg-gray-800',
          { 'ring-1 ring-inset ring-yellow-400/30 dark:ring-yellow-400/20 bg-yellow-50/50 dark:bg-yellow-900/10': arrival.isEstimate && arrival.status === 'ok' },
        ]"
      >
            <NuxtLink
              :to="localePath(`/line/${arrival.lineId}`)"
              class="flush-badge text-white hover:brightness-110 transition-[filter]"
              :class="getLineColor(arrival.lineId)"
              :data-vt-badge="`line:${arrival.lineId}`"
              :aria-label="$t('map.line_single', { id: arrival.lineId })"
              v-track-click="{ id: 'arrival_go_to_line', data: { lineId: arrival.lineId, destination: arrival.destination, minutesRemaining: arrival.minutes, isEstimate: arrival.isEstimate, stopId } }"
              @click.stop
            >
              {{ arrival.lineId }}
            </NuxtLink>

            <div class="flush-body">
              <p class="font-medium text-gray-900 dark:text-white truncate text-sm">
                <UIcon
                  v-if="arrival.closures.length"
                  name="i-lucide-construction"
                  class="w-3.5 h-3.5 mr-0.5 align-[-2px] text-amber-600 dark:text-amber-400"
                  :aria-label="$t('arrivals.road_closure', { street: arrival.closures[0]!.street, date: formatDay(arrival.closures[0]!.until) })"
                />
                {{ arrival.destination || (arrival.terminus ? $t('arrivals.end_of_line') : $t('arrivals.unknown_destination')) }}
              </p>
              <p v-if="!compact" class="text-xs text-gray-500 dark:text-gray-400 truncate">
                {{ $t('map.line_single', { id: arrival.lineId }) }} · {{ arrival.status === 'ok' ? '' : '≈' }}{{ formatClock(arrival.at) }}
                <span v-if="arrival.isEstimate && arrival.status === 'ok'" class="ml-1 text-[10px] bg-yellow-100 dark:bg-yellow-900/40 text-yellow-700 dark:text-yellow-400 px-1 rounded">
                  {{ $t('arrivals.estimate') }}
                </span>
              </p>
              <p v-if="arrival.status !== 'ok'" class="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <span class="inline-flex items-center gap-1 rounded px-1 text-[10px] font-medium" :class="statusStyles[arrival.status].badge">
                  <UIcon :name="statusStyles[arrival.status].icon" class="w-3 h-3 shrink-0" aria-hidden="true" />
                  {{ $t(`arrivals.status_${arrival.status}`) }}
                </span>
                <span v-if="!compact && arrival.distanceMeters !== null" class="text-xs text-gray-500 dark:text-gray-400">
                  {{ $t('arrivals.distance_away', { m: arrival.distanceMeters }) }}
                </span>
              </p>
            </div>

          <button
            v-if="!compact && arrival.minutes >= TOO_CLOSE_TO_ALERT"
            class="p-1 self-center rounded-full hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors flex items-center justify-center shrink-0"
            :class="notification.isTracking(arrival.lineId, stopId, arrival.siriAt, arrival.vehicleRef ?? undefined) ? 'text-primary-500 bg-primary-50 dark:bg-primary-900/30' : 'text-gray-400'"
            :title="$t('arrivals.notify')"
            :aria-label="$t('arrivals.notify')"
            v-track-click="{ id: 'arrival_notify_toggle', data: { lineId: arrival.lineId, destination: arrival.destination, stopId, minutesRemaining: arrival.minutes } }"
            @click.stop.prevent="notification.toggleArrival(stopId, arrival)"
          >
            <UIcon
              :name="notification.isTracking(arrival.lineId, stopId, arrival.siriAt, arrival.vehicleRef ?? undefined) ? 'i-lucide-bell-ring' : 'i-lucide-bell'"
              class="w-6 h-6"
              :class="notification.isTracking(arrival.lineId, stopId, arrival.siriAt, arrival.vehicleRef ?? undefined) ? 'animate-pulse-subtle opacity-60' : 'opacity-50'"
            />
          </button>

          <button
            v-if="arrival.vehicleRef"
            type="button"
            class="self-center rounded-full text-primary-600 dark:text-primary-400 hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors flex items-center justify-center shrink-0"
            :class="compact ? 'w-8 h-8' : 'w-9 h-9'"
            :title="$t('arrivals.see_bus')"
            :aria-label="$t('arrivals.see_bus')"
            v-track-click="{ id: 'arrival_see_bus', data: { lineId: arrival.lineId, destination: arrival.destination, stopId, minutesRemaining: arrival.minutes, from: compact ? 'home' : 'stop' } }"
            @click.stop.prevent="seeBus(arrival.vehicleRef)"
          >
            <UIcon name="i-lucide-map-pinned" :class="compact ? 'w-4.5 h-4.5' : 'w-5.5 h-5.5'" />
          </button>
          <span v-else-if="someLocatable" class="shrink-0" :class="compact ? 'w-8' : 'w-9'" aria-hidden="true" />

          <!-- One width for all, so that the bells line up -->
          <div class="text-right shrink-0 self-center" :class="[{ 'opacity-60': view.freshness === 'aging' }, compact ? '' : someApproximate ? 'w-20' : 'w-12']">
            <p class="font-bold tabular-nums leading-none" :class="[getTimeColor(arrival), compact ? 'text-lg' : 'text-xl']">
              <template v-if="arrival.minutesLow !== null && arrival.minutesHigh !== null">{{ arrival.minutesLow }}–{{ arrival.minutesHigh }}</template>
              <template v-else>{{ arrival.approximate ? '≈' : '' }}{{ arrival.minutes }}</template>
            </p>
            <p class="text-gray-500 dark:text-gray-400 mt-0.5 tabular-nums" :class="compact ? 'text-[11px]' : 'text-[10px] uppercase'">
              {{ arrival.approximate && !compact ? $t('arrivals.minutes_short') : $t('arrivals.minutes') }}<template v-if="compact"> · <time :datetime="new Date(arrival.at).toISOString()" class="font-medium text-gray-700 dark:text-gray-300">{{ arrival.approximate || arrival.status !== 'ok' ? '≈' : '' }}{{ formatClock(arrival.at) }}</time></template><span v-else-if="arrival.approximate"> · {{ $t('arrivals.approx') }}</span>
            </p>
          </div>
      </li>
    </TransitionGroup>
    <ul v-if="!compact && statusNotes.length && view.arrivals.length" class="mt-3 space-y-1">
      <li
        v-for="note in statusNotes"
        :key="note.key"
        class="flex items-start gap-1.5 text-xs"
        :class="statusStyles[note.status].text"
      >
        <UIcon :name="statusStyles[note.status].icon" class="w-3.5 h-3.5 mt-px shrink-0" aria-hidden="true" />
        <span>{{ $t(`arrivals.note_${note.status}`, { line: note.lineId }) }}</span>
      </li>
    </ul>
    <NuxtLink
      v-if="!compact && view.arrivals.length"
      :to="localePath('/estimates')"
      class="mt-3 inline-flex items-center gap-1 text-xs text-gray-500 dark:text-gray-400 hover:text-primary-600 dark:hover:text-primary-400 transition-colors"
      v-track-click="'arrivals_how_calculated'"
    >
      <UIcon name="i-lucide-info" class="w-3.5 h-3.5" aria-hidden="true" />
      {{ $t('arrivals.how_calculated') }}
    </NuxtLink>
  </div>
</template>

<style scoped>
.list-move,
.list-enter-active,
.list-leave-active {
  transition: all 0.35s cubic-bezier(0.4, 0, 0.2, 1);
}

.list-enter-from,
.list-leave-to {
  opacity: 0;
  transform: translateX(-20px);
}

.list-leave-active {
  position: absolute;
  width: 100%;
}
</style>
