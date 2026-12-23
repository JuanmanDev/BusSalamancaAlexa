<script setup lang="ts">
import type { BusLine } from '~/types/bus'

const props = defineProps<{
  lines: BusLine[]
  loading?: boolean
  showFavorite?: boolean
}>()

const emit = defineEmits<{
  (e: 'toggle-favorite', line: BusLine): void
}>()

const storage = useStorage()
const localePath = useLocalePath()

// Sort lines numerically
const sortedLines = computed(() => {
  return [...props.lines].sort((a, b) => {
    const numA = parseInt(a.id) || 0
    const numB = parseInt(b.id) || 0
    return numA - numB
  })
})

function isFavorite(lineId: string): boolean {
  return storage.isFavorite('line', lineId)
}



// Parse route name into origin/destination
function getRouteParts(name: string): { origin: string; destination: string } | null {
  const parts = name.split(' - ')
  if (parts.length >= 2 && parts[0]) {
    return {
      origin: parts[0].trim(),
      destination: parts.slice(1).join(' - ').trim()
    }
  }
  return null
}
</script>

<template>
  <div class="space-y-1.5" v-track-view="'bus_lines_list'">
    <!-- Loading skeleton -->
    <template v-if="loading">
      <div 
        v-for="i in 5" 
        :key="i"
        class="flush-row bg-white/80 dark:bg-gray-800/80 animate-pulse-subtle"
      >
        <div class="flush-badge bg-gray-200 dark:bg-gray-700" />
        <div class="flush-body space-y-2">
          <div class="w-3/4 h-3 bg-gray-200 dark:bg-gray-700 rounded" />
          <div class="w-1/2 h-3 bg-gray-200 dark:bg-gray-700 rounded" />
        </div>
      </div>
    </template>

    <!-- Lines list -->
    <div
      v-else
      v-for="line in sortedLines"
      :key="line.id"
      class="flush-row relative bg-white/80 dark:bg-gray-800/80 hover:bg-white dark:hover:bg-gray-800 transition-colors"
    >
        <!-- A real link, for search engines and "open in a new tab"; it covers the whole row. -->
        <NuxtLink
          :to="localePath(`/line/${line.id}`)"
          prefetch-on="interaction"
          class="flex flex-1 min-w-0 after:absolute after:inset-0 after:rounded-lg"
          v-track-click="{ id: 'select_line', data: { lineId: line.id, lineName: line.name, hasRouteParts: !!getRouteParts(line.name) } }"
        >
        <!-- Line number badge - larger -->
        <div 
          class="flush-badge text-white"
          :class="getLineColor(line.id)"
          :data-vt-badge="`line:${line.id}`"
        >
          <span class="text-lg">
            {{ line.id }}
          </span>
        </div>

        <!-- Line info -->
        <div class="flush-body">
          <div :data-vt="`line:${line.id}`">
          <template v-if="getRouteParts(line.name)">
            <p class="font-medium text-gray-900 dark:text-white truncate text-sm">
              {{ getRouteParts(line.name)!.origin }}
            </p>
            <p class="text-xs text-gray-500 dark:text-gray-400 truncate flex items-center gap-1">
              <UIcon name="i-lucide-arrow-right" class="w-3 h-3 shrink-0" />
              {{ getRouteParts(line.name)!.destination }}
            </p>
          </template>
          <p 
            v-else
            class="font-medium text-gray-900 dark:text-white truncate text-sm"
          >
            {{ line.name }}
          </p>
          </div>
        </div>
        </NuxtLink>

        <!-- Favorite button -->
        <button
          v-if="showFavorite"
          class="relative z-10 self-center p-2 rounded-lg transition-all hover:bg-gray-100 dark:hover:bg-gray-700"
          :aria-label="`${isFavorite(line.id) ? $t('index.remove_favorite') : $t('index.add_favorite')}: ${line.name}`"
          :aria-pressed="isFavorite(line.id)"
          :class="isFavorite(line.id) ? 'text-amber-500' : 'text-gray-400 dark:text-gray-500'"
          v-track-click="{ id: 'toggle_favorite_line', data: { lineId: line.id, isFavorite: !isFavorite(line.id), lineName: line.name } }"
          @click="emit('toggle-favorite', line)"
        >
          <UIcon 
            name="i-lucide-star" 
            class="w-4 h-4"
            :class="isFavorite(line.id) ? 'fill-current' : ''"
          />
        </button>

        <UIcon name="i-lucide-chevron-right" class="w-4 h-4 text-gray-400 shrink-0 self-center" />
    </div>

    <!-- Empty state -->
    <div 
      v-if="!loading && lines.length === 0"
      class="text-center py-6 text-gray-500 dark:text-gray-400"
    >
      <UIcon name="i-lucide-route" class="w-10 h-10 mx-auto mb-3 opacity-50" />
      <p>{{ $t('map.no_lines_available') }}</p>
    </div>
  </div>
</template>
