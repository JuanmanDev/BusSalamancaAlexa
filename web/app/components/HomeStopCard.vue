<script setup lang="ts">
/**
 * One stop on the home screen with its next arrivals already showing: the usual question
 * ("when does my bus come?") answered without a tap. The whole card opens the stop.
 */
const props = defineProps<{
  stopId: string
  name: string
  /** Walking distance, already formatted (nearby stops only). */
  distance?: string | null
  favorite: boolean
  /** Arrivals rows to show. */
  limit?: number
}>()

const emit = defineEmits<{ 'toggle-favorite': [] }>()

const localePath = useLocalePath()
const router = useRouter()
const storage = useStorage()
const { view, refresh } = useStopArrivals(() => props.stopId)

const to = computed(() => localePath(`/stop/${props.stopId}`))

function remember() {
  storage.addRecent('stop', props.stopId, props.name)
}

function open() {
  remember()
  router.push(to.value)
}
</script>

<template>
  <article
    class="bg-white/80 dark:bg-gray-800/80 rounded-xl p-3 cursor-pointer hover:bg-white dark:hover:bg-gray-800 transition-colors"
    @click="open"
  >
    <div class="flex items-center gap-3">
      <NuxtLink
        :to="to"
        class="flex items-center gap-3 flex-1 min-w-0"
        :style="{ viewTransitionName: `stop-${stopId}` }"
        v-track-click="{ id: favorite ? 'home_click_favorite_stop' : 'home_click_nearby_stop', data: { stopId } }"
        @click.stop="remember"
      >
        <div class="w-10 h-10 bg-primary-100 dark:bg-primary-900/50 rounded-lg flex items-center justify-center shrink-0">
          <span class="font-bold text-primary-600 dark:text-primary-400 text-sm">{{ stopId }}</span>
        </div>
        <div class="min-w-0 flex-1">
          <h3 class="font-semibold text-gray-900 dark:text-white truncate text-sm">{{ name }}</h3>
          <div class="flex items-center gap-2 min-w-0">
            <span v-if="distance" class="text-xs font-medium text-primary-600 dark:text-primary-400 shrink-0">{{ distance }}</span>
            <ArrivalsFreshness :view="view" class="truncate" />
          </div>
        </div>
      </NuxtLink>
      <button
        type="button"
        class="p-2 -m-1 rounded-full hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors shrink-0"
        :aria-label="favorite ? $t('index.remove_favorite') : $t('index.add_favorite')"
        :aria-pressed="favorite"
        v-track-click="{ id: 'toggle_favorite_stop', data: { stopId, isFavorite: !favorite, from: 'home' } }"
        @click.stop="emit('toggle-favorite')"
      >
        <UIcon
          name="i-lucide-star"
          class="w-5 h-5"
          :class="favorite ? 'text-amber-500 fill-amber-500' : 'text-gray-400'"
        />
      </button>
    </div>

    <BusArrivals
      class="mt-2"
      :view="view"
      :stop-id="stopId"
      :limit="limit ?? 3"
      compact
      @retry="refresh"
    />
  </article>
</template>
