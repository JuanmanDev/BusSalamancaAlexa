<script setup lang="ts">
import { useArrivalNotification } from '~/composables/useArrivalNotification'
import type { TrackedNotification } from '~/composables/useArrivalNotification'

useRobotsRule('noindex, follow')
definePageMeta({
  layout: 'simple'
})

const { t } = useI18n()
const localePath = useLocalePath()
const notification = useArrivalNotification()
const mapStore = useMapStore()
const router = useRouter()

/** There is no map here: the stop's page opens with the bus on it. */
function seeBus(item: TrackedNotification) {
  if (!item.vehicleRef) return
  mapStore.requestWaitedBus(item.vehicleRef, item.stopId)
  return router.push(localePath(`/stop/${item.stopId}`))
}

// SEO Meta
useSeoMeta({
  title: () => `${t('notifications.title')} - ${t('index.title')}`,
  description: () => t('notifications.subtitle'),
})

const activeNotifications = notification.activeNotifications

function formatExpectedTime(dateString?: string): string {
    if (!dateString) return ''
    const d = new Date(dateString)
    return d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
}

function getTimeColor({ minutesRemaining: minutes, status }: TrackedNotification): string {
    // Unconfirmed buses are never urgent: amber or grey, as on the arrivals list.
    if (status === 'doubtful') return 'text-amber-700 dark:text-amber-400'
    if (status === 'lost') return 'text-gray-500 dark:text-gray-400'
    if (minutes === undefined) return 'text-gray-500 dark:text-gray-400'
    if (minutes <= 2) return 'text-red-500 dark:text-red-400'
    if (minutes <= 5) return 'text-orange-500 dark:text-orange-400'
    return 'text-primary-600 dark:text-primary-400'
}
</script>

<template>
  <div class="max-w-2xl mx-auto p-4 md:p-8 space-y-6 pb-32" v-track-view="'notifications_page'">
    <!-- Header -->
    <div>
      <h1 class="text-3xl font-bold text-gray-900 dark:text-white mb-2 flex items-center gap-3">
        <UIcon name="i-lucide-bell" class="w-8 h-8 text-primary-500" />
        {{ $t('notifications.title') }}
      </h1>
      <p class="text-gray-500 dark:text-gray-400">{{ $t('notifications.subtitle') }}</p>
    </div>

    <!-- Empty State -->
    <div v-if="activeNotifications.length === 0" class="glass-card p-12 text-center border border-gray-100 dark:border-gray-800">
      <div class="w-16 h-16 bg-gray-100 dark:bg-gray-800 rounded-full flex items-center justify-center mx-auto mb-4">
        <UIcon name="i-lucide-bell-off" class="w-8 h-8 text-gray-400 dark:text-gray-500" />
      </div>
      <h3 class="text-lg font-medium text-gray-900 dark:text-white mb-2">{{ $t('notifications.empty_title') }}</h3>
      <p class="text-gray-500 dark:text-gray-400 max-w-sm mx-auto mb-6">{{ $t('notifications.empty_desc') }}</p>
      
      <UButton
        :to="localePath('/map')"
        color="primary"
        variant="soft"
        icon="i-lucide-map"
        v-track-click="'notifications_empty_go_map'"
      >
        {{ $t('notifications.go_to_map') }}
      </UButton>
    </div>

    <!-- Active Notifications List -->
    <div v-else class="space-y-4">
      <div class="flex justify-end mb-4">
          <UButton
            color="error"
            variant="ghost"
            icon="i-lucide-trash-2"
            size="sm"
            v-track-click="'notifications_clear_all'"
            @click="notification.stopAllTracking"
          >
            {{ $t('notifications.clear_all') }}
          </UButton>
      </div>

      <TransitionGroup name="list" tag="div" class="space-y-4">
        <div
          v-for="item in activeNotifications"
          :key="item.id"
          class="glass-card border border-gray-100 dark:border-gray-800 relative group overflow-hidden"
          :class="{ 'border-yellow-400/30 dark:border-yellow-400/20 bg-yellow-50/50 dark:bg-yellow-900/10': item.isEstimate }"
        >
          <!-- Active Pulsing Indicator -->
          <div class="absolute top-0 right-0 w-16 h-16 pointer-events-none overflow-hidden">
             <div class="absolute -top-8 -right-8 w-16 h-16 bg-primary-500/10 dark:bg-primary-400/10 rounded-full animate-pulse"></div>
          </div>

          <div class="flex items-stretch justify-between gap-3 pe-3 relative z-10">
            <!-- Line & Stop Info -->
            <div class="flex gap-3 min-w-0">
              <!-- Line Badge -->
              <NuxtLink :to="localePath(`/line/${item.lineId}`)" class="flex shrink-0 hover:brightness-110 transition-[filter]" :title="$t('notifications.view_line')" v-track-click="{ id: 'notifications_view_line', data: { lineId: item.lineId } }">
                <div 
                  class="flush-badge w-14 text-white"
                  :class="getLineColor(item.lineId)"
                  :data-vt-badge="`line:${item.lineId}`"
                >
                  <span class="text-lg font-bold">{{ item.lineId }}</span>
                </div>
              </NuxtLink>

              <div class="min-w-0 self-center py-2">
                <h3 class="font-medium text-gray-900 dark:text-white line-clamp-1 pr-4">
                  {{ item.destination || $t('arrivals.unknown_destination') }}
                </h3>
                
                <NuxtLink :to="localePath(`/stop/${item.stopId}`)" class="inline-flex items-center gap-1.5 mt-1 text-sm text-gray-500 dark:text-gray-400 hover:text-primary-600 dark:hover:text-primary-400 transition-colors group/link" :title="$t('notifications.view_stop')" v-track-click="{ id: 'notifications_view_stop', data: { stopId: item.stopId } }">
                  <UIcon name="i-lucide-map-pin" class="w-4 h-4 shrink-0" />
                  <span class="line-clamp-1 border-b border-transparent group-hover/link:border-current transition-colors" :data-vt="`stop:${item.stopId}`">
                    {{ item.stopName || $t('notifications.push_stop', { stop: item.stopId }) }}
                  </span>
                  <UIcon name="i-lucide-arrow-up-right" class="w-3 h-3 opacity-0 -ml-1 group-hover/link:opacity-100 group-hover/link:translate-x-0.5 group-hover/link:-translate-y-0.5 transition-all" />
                </NuxtLink>
              </div>
            </div>

            <!-- Time & Actions -->
            <div class="flex flex-row-reverse items-center gap-2 py-2 shrink-0">
              <!-- Delete Button -->
              <button 
                @click="notification.stopTracking(item.lineId, item.stopId)"
                class="p-2 -mr-2 text-gray-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-950/30 rounded-full transition-colors opacity-0 group-hover:opacity-100 focus:opacity-100"
                :title="$t('notifications.stop_tracking')"
                v-track-click="{ id: 'notifications_delete_item', data: { lineId: item.lineId, stopId: item.stopId } }"
              >
                <UIcon name="i-lucide-x" class="w-5 h-5" />
              </button>

              <button
                v-if="item.vehicleRef"
                type="button"
                class="w-10 h-10 order-last rounded-full flex items-center justify-center text-primary-600 dark:text-primary-400 hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors"
                :title="$t('arrivals.see_bus')"
                :aria-label="$t('arrivals.see_bus')"
                v-track-click="{ id: 'arrival_see_bus', data: { lineId: item.lineId, destination: item.destination, stopId: item.stopId, minutesRemaining: item.minutesRemaining, from: 'notifications' } }"
                @click="seeBus(item)"
              >
                <UIcon name="i-lucide-map-pinned" class="w-6 h-6" />
              </button>

              <div class="text-right">
                <div v-if="item.minutesRemaining !== undefined">
                  <div class="flex items-baseline justify-end gap-1">
                    <span class="text-3xl font-bold tabular-nums tracking-tight" :class="getTimeColor(item)">
                      {{ item.minutesRemaining }}
                    </span>
                    <span class="text-sm font-medium text-gray-500 dark:text-gray-400 uppercase tracking-widest">{{ $t('arrivals.minutes_short') || 'min' }}</span>
                  </div>
                  
                  <div class="flex items-center justify-end gap-1.5 mt-1">
                    <UIcon name="i-lucide-clock" class="w-3.5 h-3.5 text-gray-400" />
                    <span class="text-xs text-gray-500 dark:text-gray-400 font-medium">
                      {{ formatExpectedTime(item.arrivalAt ?? item.expectedArrival) }}
                    </span>
                  </div>
                </div>
                <!-- Loading State (waiting for first fetch) -->
                <div v-else class="flex flex-col items-end justify-center h-12">
                   <UIcon name="i-lucide-loader-2" class="w-5 h-5 animate-spin text-primary-500 mb-1" />
                   <span class="text-xs text-gray-400">{{ $t('notifications.estimating') }}</span>
                </div>
              </div>
            </div>
          </div>
          
          <!-- Estimate Badge -->
          <div v-if="item.isEstimate" class="px-3 py-1.5 border-t border-yellow-100 dark:border-yellow-900/30 flex items-center justify-end">
            <span class="text-xs bg-yellow-100 dark:bg-yellow-900/40 text-yellow-700 dark:text-yellow-400 px-2 py-0.5 rounded-md font-medium flex items-center gap-1.5">
              <UIcon name="i-lucide-alert-circle" class="w-3.5 h-3.5" />
              {{ $t('arrivals.estimate') }}
            </span>
          </div>
        </div>
      </TransitionGroup>
    </div>
  </div>
</template>

<style scoped>
.list-move,
.list-enter-active,
.list-leave-active {
  transition: all 0.4s cubic-bezier(0.4, 0, 0.2, 1);
}

.list-enter-from,
.list-leave-to {
  opacity: 0;
  transform: translateX(-20px);
}

.list-leave-active {
  position: absolute;
  width: calc(100% - 2rem);
}
@media (min-width: 768px) {
  .list-leave-active {
    width: calc(100% - 4rem);
  }
}
</style>
