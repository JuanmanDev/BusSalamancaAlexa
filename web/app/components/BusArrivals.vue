<script setup lang="ts">
import type { StopArrivalsView } from '~/stores/arrivals'

const props = defineProps<{
  view: StopArrivalsView
  stopId: string
  /** Show at most this many arrivals (compact cards on the home screen). */
  limit?: number
  compact?: boolean
}>()

const emit = defineEmits<{ retry: [] }>()

const localePath = useLocalePath()
const { locale } = useI18n()
const notification = useArrivalNotification()

const shown = computed(() => props.limit ? props.view.arrivals.slice(0, props.limit) : props.view.arrivals)

/** Each street closed along the route of a bus shown, once. */
const closureNotes = computed(() => {
  const byStreet = new Map<string, string>()
  for (const a of shown.value) for (const c of a.closures) byStreet.set(c.street, c.until)
  return [...byStreet].map(([street, until]) => ({ street, until }))
})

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

function formatDay(day: string): string {
  return new Intl.DateTimeFormat(locale.value, { day: 'numeric', month: 'long' }).format(Date.parse(`${day}T12:00:00`))
}

function getTimeColor({ minutes, status }: StopArrivalsView['arrivals'][number]): string {
  if (status !== 'ok') return statusStyles[status].text
  if (minutes <= 2) return 'text-red-500 dark:text-red-400'
  if (minutes <= 5) return 'text-orange-500 dark:text-orange-400'
  return 'text-primary-600 dark:text-primary-400'
}

function formatClock(at: number): string {
  return new Intl.DateTimeFormat(locale.value, { hour: '2-digit', minute: '2-digit' }).format(at)
}

function toggleNotification(arrival: StopArrivalsView['arrivals'][number]) {
  notification.toggleTracking(
    arrival.lineId,
    props.stopId,
    arrival.destination,
    arrival.siriAt,
    new Date(arrival.siriAt).toISOString(),
    arrival.vehicleRef ?? undefined,
    arrival.status === 'ok' ? undefined : { status: arrival.status, minutesRemaining: arrival.minutes, arrivalAt: new Date(arrival.at).toISOString() },
  )
}
</script>

<template>
  <div class="relative" :class="compact ? 'min-h-[48px]' : 'min-h-[100px]'">
    <!-- Nothing trustworthy to show yet -->
    <div v-if="view.loading" class="space-y-2" aria-busy="true">
      <div
        v-for="i in (compact ? 2 : 3)"
        :key="i"
        class="bg-white/80 dark:bg-gray-800/80 rounded-lg animate-pulse-subtle"
        :class="compact ? 'p-2' : 'p-4'"
      >
        <div class="flex items-center justify-between">
          <div class="flex items-center gap-3">
            <div class="bg-gray-200 dark:bg-gray-700 rounded-lg" :class="compact ? 'w-8 h-8' : 'w-10 h-10'" />
            <div class="space-y-2">
              <div class="w-32 h-3 bg-gray-200 dark:bg-gray-700 rounded" />
              <div v-if="!compact" class="w-24 h-3 bg-gray-200 dark:bg-gray-700 rounded" />
            </div>
          </div>
          <div class="w-10 h-6 bg-gray-200 dark:bg-gray-700 rounded-lg" />
        </div>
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
      class="space-y-2"
      v-track-view="'bus_arrivals_list'"
    >
      <li
        v-for="arrival in shown"
        :key="arrival.key"
        class="bg-white/80 dark:bg-gray-800/80 rounded-lg border border-transparent transition-colors"
        :class="[
          compact ? 'px-2 py-1.5' : 'p-2 hover:bg-white dark:hover:bg-gray-800',
          { 'border-yellow-400/30 dark:border-yellow-400/20 bg-yellow-50/50 dark:bg-yellow-900/10': arrival.isEstimate && arrival.status === 'ok' },
        ]"
      >
        <div class="flex items-center justify-between gap-3">
          <div class="flex items-center gap-3 min-w-0 flex-1">
            <NuxtLink
              :to="localePath(`/line/${arrival.lineId}`)"
              class="shrink-0 hover:scale-105 transition-transform"
              v-track-click="{ id: 'arrival_go_to_line', data: { lineId: arrival.lineId, destination: arrival.destination, minutesRemaining: arrival.minutes, isEstimate: arrival.isEstimate, stopId } }"
              @click.stop
            >
              <div
                class="rounded-lg flex items-center justify-center text-white shadow-sm"
                :class="[getLineColor(arrival.lineId), compact ? 'w-8 h-8' : 'w-10 h-10']"
              >
                <span class="text-sm font-bold">{{ arrival.lineId }}</span>
              </div>
            </NuxtLink>

            <div class="flex-1 min-w-0">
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
          </div>

          <button
            v-if="!compact"
            class="p-1 rounded-full hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors flex items-center justify-center shrink-0"
            :class="notification.isTracking(arrival.lineId, stopId, arrival.siriAt, arrival.vehicleRef ?? undefined) ? 'text-primary-500 bg-primary-50 dark:bg-primary-900/30' : 'text-gray-400'"
            :title="$t('arrivals.notify')"
            :aria-label="$t('arrivals.notify')"
            v-track-click="{ id: 'arrival_notify_toggle', data: { lineId: arrival.lineId, destination: arrival.destination, stopId, minutesRemaining: arrival.minutes } }"
            @click.stop.prevent="toggleNotification(arrival)"
          >
            <UIcon
              :name="notification.isTracking(arrival.lineId, stopId, arrival.siriAt, arrival.vehicleRef ?? undefined) ? 'i-lucide-bell-ring' : 'i-lucide-bell'"
              class="w-6 h-6"
              :class="notification.isTracking(arrival.lineId, stopId, arrival.siriAt, arrival.vehicleRef ?? undefined) ? 'animate-pulse-subtle opacity-60' : 'opacity-50'"
            />
          </button>

          <div class="text-right shrink-0" :class="{ 'opacity-60': view.freshness === 'aging' }">
            <p class="font-bold tabular-nums leading-none" :class="[getTimeColor(arrival), compact ? 'text-lg' : 'text-xl']">
              <template v-if="arrival.minutesLow !== null && arrival.minutesHigh !== null">{{ arrival.minutesLow }}–{{ arrival.minutesHigh }}</template>
              <template v-else>{{ arrival.approximate ? '≈' : '' }}{{ arrival.minutes }}</template>
            </p>
            <p class="text-[10px] text-gray-500 dark:text-gray-400 uppercase mt-0.5">
              {{ $t('arrivals.minutes') }}<span v-if="arrival.approximate"> · {{ $t('arrivals.approx') }}</span>
            </p>
          </div>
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
    <ul v-if="!compact && closureNotes.length && view.arrivals.length" class="mt-3 space-y-1">
      <li
        v-for="note in closureNotes"
        :key="note.street"
        class="flex items-start gap-1.5 text-xs text-amber-700 dark:text-amber-400"
      >
        <UIcon name="i-lucide-construction" class="w-3.5 h-3.5 mt-px shrink-0" aria-hidden="true" />
        <span>{{ $t('arrivals.road_closure', { street: note.street, date: formatDay(note.until) }) }}</span>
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
