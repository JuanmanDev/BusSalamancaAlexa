<script setup lang="ts">
const props = defineProps<{
  modelValue: string
  placeholder?: string
}>()

const emit = defineEmits<{
  'update:modelValue': [value: string]
  search: [query: string]
  close: []
}>()

const localePath = useLocalePath()
const inputRef = ref<HTMLInputElement>()
// Shared so the home screen's search bar opens the same search.
const isOpen = useState('globalSearchOpen', () => false)
const metaSymbol = ref('⌘') 

onMounted(() => {
  if (typeof navigator !== 'undefined') {
    const isMac = navigator.platform.toUpperCase().indexOf('MAC') >= 0
    metaSymbol.value = isMac ? '⌘' : 'Ctrl'
  }
})

const busService = useBusService()
const router = useRouter()
const storage = useStorage()
const mapStore = useMapStore()
const formatDay = useFormatDay()
const { t } = useI18n()

// Load data for search
const { data: allStops } = await useBusStops()
const { data: allLines } = await useBusLines()

// Helper to normalize strings (remove accents, lowercase)
function normalizeText(text: string): string {
  return text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
}

const MAX_PER_KIND = 8

// Every page there is besides the stops and lines, with other words people look for it by.
const pages = computed(() => [
  { path: '/', icon: 'i-lucide-home', label: t('nav.home'), also: [t('index.nearby_stops'), t('index.favorites'), t('index.recent')] },
  { path: '/lines', icon: 'i-lucide-list', label: t('nav.lines'), also: [t('seo.lines_title')] },
  { path: '/stops', icon: 'i-lucide-map-pin', label: t('nav.stops'), also: [t('seo.stops_title')] },
  { path: '/map', icon: 'i-lucide-map', label: t('nav.map'), also: [t('seo.map_title')] },
  { path: '/route', icon: 'i-lucide-route', label: t('nav.route'), also: [t('seo.route_title')] },
  { path: '/closures', icon: 'i-lucide-construction', label: t('closures.title'), also: [t('seo.closures_title')] },
  { path: '/notifications', icon: 'i-lucide-bell', label: t('notifications.title'), also: [] },
  { path: '/settings', icon: 'i-lucide-settings', label: t('nav.settings_title'), also: [t('settings.appearance'), t('settings.light'), t('settings.dark'), t('settings.language'), t('settings.map'), t('settings.offline')] },
  { path: '/help', icon: 'i-lucide-circle-help', label: t('help.title'), also: [] },
  { path: '/estimates', icon: 'i-lucide-clock', label: t('estimates.title'), also: [] },
  { path: '/mcp', icon: 'i-lucide-plug', label: t('mcp.title'), also: [t('mcp.help_link'), 'IA AI chatbot agent Claude ChatGPT Gemini Copilot Cursor VS Code API Model Context Protocol'] },
].map(page => ({ ...page, name: normalizeText(page.label), words: normalizeText([page.label, ...page.also].join(' ')) })))

const pageResults = computed(() => {
  const query = normalizeText(props.modelValue.trim())
  if (!query) return pages.value
  const byName = pages.value.filter(p => p.name.includes(query))
  // Two letters are inside almost any sentence.
  const byWords = query.length < 3 ? [] : pages.value.filter(p => !byName.includes(p) && query.split(/\s+/).every(word => p.words.includes(word)))
  return [...byName, ...byWords].slice(0, 5)
})

const closureResults = computed(() => {
  const query = normalizeText(props.modelValue.trim())
  if (query.length < 2) return []
  const all = [...mapStore.closures].sort((a, b) => Number(!a.lines.length) - Number(!b.lines.length))
  // Asking for closures as such lists them all.
  if (query.length > 2 && normalizeText(t('closures.title')).includes(query)) return all
  return all.filter(c => query.split(/\s+/).every(word => normalizeText(c.street).includes(word))).slice(0, MAX_PER_KIND)
})

// Search results
const results = computed(() => {
  const rawQuery = props.modelValue.trim()
  if (!rawQuery || rawQuery.length < 1) return { stops: [], lines: [] }
  
  const query = normalizeText(rawQuery)
  const catalogue = allStops.value || []

  // A number is a stop number; words are a street, under any abbreviation
  // ("camino de miranda" finds "C/mno. Miranda, 55"), with a literal match as the fallback.
  // "parada 41" and "línea 9" too, as they are written everywhere on the site.
  const stopWord = normalizeText(t('search_modal.stop')), lineWord = normalizeText(t('search_modal.line'))
  const numberAfter = (word: string) => query.startsWith(`${word} `) ? query.slice(word.length + 1).trim() : ''
  const stopNumber = numberAfter(stopWord), lineNumber = numberAfter(lineWord)
  const byId = catalogue
    .filter(s => normalizeText(s.id).includes(stopNumber || query))
    .sort((a, b) => a.id.length - b.id.length)
  const byStreet = rankStopsByName(catalogue, rawQuery, MAX_PER_KIND).map(r => r.stop)
  const byText = catalogue.filter(s => normalizeText(s.name).includes(query))
  const stops = [...new Map([...byId, ...byStreet, ...byText].map(s => [s.id, s])).values()].slice(0, MAX_PER_KIND)

  const lines = (allLines.value || [])
    .filter(l => {
      const name = normalizeText(l.name)
      const id = normalizeText(l.id)
      return name.includes(query) || id === query || id === lineNumber // Exact match for ID usually better for lines
    })
    .slice(0, MAX_PER_KIND)

  return { stops, lines }
})

// Streets and places (from OpenStreetMap, on the server) with their nearest stops: the last
// options, for a street that has no stop of its own ("calle Pico de Jálama").
interface NearStop { id: string; name: string; meters: number; lines: string[] }
interface PlaceResult { name: string; kind: string; stops: NearStop[] }
const places = ref<PlaceResult[]>([])
let placesTimer: ReturnType<typeof setTimeout> | undefined
let placesAsked = ''

watch(() => props.modelValue, (value) => {
  clearTimeout(placesTimer)
  const q = value.trim()
  if (q.length < 3 || /^\d+$/.test(q)) {
    places.value = []
    placesAsked = ''
    return
  }
  placesTimer = setTimeout(async () => {
    placesAsked = q
    try {
      const answer = await $fetch<{ places: PlaceResult[] }>('/api/bus/places', { query: { q } })
      // A slower answer to an older query must not replace a newer one.
      if (placesAsked === q) places.value = answer.places ?? []
    } catch {
      if (placesAsked === q) places.value = []
    }
  }, 250)
})

const hasResults = computed(() => 
  results.value.stops.length > 0 || results.value.lines.length > 0 || places.value.length > 0 || pageResults.value.length > 0 || closureResults.value.length > 0
)

function placeIcon(kind: string) {
  if (kind === 'area') return 'i-lucide-map'
  if (kind === 'landmark') return 'i-lucide-landmark'
  return 'i-lucide-signpost'
}

function openSearch() {
  isOpen.value = true
}

watch(isOpen, (open) => {
  if (!open) return
  void mapStore.loadClosures()
  nextTick(() => inputRef.value?.focus())
})

function closeSearch() {
  places.value = []
  isOpen.value = false
  emit('update:modelValue', '')
  emit('close')
}

function goToStop(stop: { id: string; name: string }) {
  storage.addRecent('stop', stop.id, stop.name)
  router.push(localePath(`/stop/${stop.id}`))
  closeSearch()
}

function goToLine(line: { id: string; name: string }) {
  storage.addRecent('line', line.id, line.name)
  router.push(localePath(`/line/${line.id}`))
  closeSearch()
}

function goToPage(path: string) {
  router.push(localePath(path))
  closeSearch()
}

function goToClosure(id: string) {
  // Already on the map there is no page to open: the map just goes there.
  if (mapStore.currentContext === 'map') void mapStore.focusClosure(id)
  else router.push(localePath({ path: '/map', query: { closure: id } }))
  closeSearch()
}

// Keyboard shortcut
onMounted(() => {
  const handler = (e: KeyboardEvent) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
      e.preventDefault()
      openSearch()
    }
    if (e.key === 'Escape' && isOpen.value) {
      closeSearch()
    }
  }
  window.addEventListener('keydown', handler)
  onUnmounted(() => window.removeEventListener('keydown', handler))
})
</script>

<template>
  <div class="relative">
    <!-- Search trigger button -->
    <button
      class="flex items-center gap-2 p-2 px-3 rounded-lg text-gray-600 dark:text-gray-300 hover:text-gray-900 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors text-sm"
      :aria-label="$t('general.search')"
      v-track-click="'open_search_modal'"
      @click="openSearch"
    >
      <UIcon name="i-lucide-search" class="w-5 h-5" />
      <span class="hidden sm:inline font-medium">{{ $t('general.search') }}</span>
      <kbd class="hidden md:inline-flex items-center gap-0.5 px-1.5 py-0.5 border border-gray-200 dark:border-gray-700 bg-gray-100 dark:bg-gray-800 text-gray-500 dark:text-gray-400 rounded text-xs select-none">
        <span class="text-xs">{{ metaSymbol }}</span><span>K</span>
      </kbd>
    </button>

    <!-- Search modal -->
    <Teleport to="body">
      <Transition name="fade">
        <div 
          v-if="isOpen"
          class="fixed inset-0 bg-black/50 backdrop-blur-sm z-50 flex items-start justify-center pt-4 sm:pt-[15vh] px-2 sm:px-0 pb-4"
          @click.self="closeSearch"
        >
          <div 
            class="w-full max-w-lg mx-auto bg-white dark:bg-gray-900 rounded-2xl shadow-2xl flex flex-col max-h-[95dvh] sm:max-h-[80vh] overflow-hidden animate-in slide-in-from-top-4"
            v-track-view="'search_modal'"
          >
            <!-- Search input -->
            <div class="flex items-center gap-3 p-4 border-b border-gray-200 dark:border-gray-800">
              <UIcon name="i-lucide-search" class="w-5 h-5 text-gray-400" />
              <input
                ref="inputRef"
                type="text"
                :value="modelValue"
                :placeholder="$t('search_modal.placeholder')"
                class="flex-1 bg-transparent text-gray-900 dark:text-white placeholder-gray-400 focus:outline-none text-lg"
                @input="emit('update:modelValue', ($event.target as HTMLInputElement).value)"
              />
              <button
                class="p-1 text-gray-400 hover:text-gray-600 dark:hover:text-gray-300"
                @click="closeSearch"
              >
                <UIcon name="i-lucide-x" class="w-5 h-5" />
              </button>
            </div>

            <!-- Results -->
            <div class="flex-1 min-h-0 overflow-y-auto sm:max-h-80">
              <template v-if="hasResults">
                <!-- Pages: all of them until something is typed -->
                <div v-if="pageResults.length > 0" class="p-2">
                  <p class="px-2 py-1 text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">
                    {{ $t('search_modal.pages') }}
                  </p>
                  <button
                    v-for="page in pageResults"
                    :key="`page-${page.path}`"
                    class="flush-row w-full mb-1 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors text-left"
                    v-track-click="{ id: 'search_result_page', data: { path: page.path, query: modelValue } }"
                    @click="goToPage(page.path)"
                  >
                    <div class="flush-badge bg-primary-100 dark:bg-primary-900/50">
                      <UIcon :name="page.icon" class="w-5 h-5 text-primary-600 dark:text-primary-400" />
                    </div>
                    <div class="flush-body">
                      <p class="text-sm font-medium text-gray-900 dark:text-white truncate">{{ page.label }}</p>
                    </div>
                  </button>
                </div>

                <!-- Lines -->
                <div v-if="results.lines.length > 0" class="p-2">
                  <p class="px-2 py-1 text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">
                    {{ $t('search_modal.lines') }}
                  </p>
                  <button
                    v-for="line in results.lines"
                    :key="`line-${line.id}`"
                    class="flush-row w-full mb-1 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors text-left"
                    v-track-click="{ id: 'search_result_line', data: { lineId: line.id, query: modelValue, lineName: line.name } }"
                    @click="goToLine(line)"
                  >
                    <div class="flush-badge text-white" :class="getLineColor(line.id)">{{ line.id }}</div>
                    <div class="flush-body">
                      <p class="text-sm font-medium text-gray-900 dark:text-white truncate">
                        {{ line.name }}
                      </p>
                    </div>
                  </button>
                </div>

                <!-- Stops -->
                <div v-if="results.stops.length > 0" class="p-2">
                  <p class="px-2 py-1 text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">
                    {{ $t('search_modal.stops') }}
                  </p>
                  <button
                    v-for="stop in results.stops"
                    :key="`stop-${stop.id}`"
                    class="flush-row w-full mb-1 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors text-left"
                    v-track-click="{ id: 'search_result_stop', data: { stopId: stop.id, query: modelValue, stopName: stop.name } }"
                    @click="goToStop(stop)"
                  >
                    <div class="flush-badge bg-gray-100 dark:bg-gray-800">
                      <UIcon name="i-lucide-map-pin" class="w-5 h-5 text-gray-500 dark:text-gray-400" />
                    </div>
                    <div class="flush-body">
                      <p class="text-sm font-medium text-gray-900 dark:text-white truncate">
                        {{ stop.name }}
                      </p>
                      <p class="text-xs text-gray-500 dark:text-gray-400">{{ $t('search_modal.stop') }} {{ stop.id }}</p>
                    </div>
                  </button>
                </div>

                <!-- Closed streets -->
                <div v-if="closureResults.length > 0" class="p-2">
                  <p class="px-2 py-1 text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">
                    {{ $t('closures.title') }}
                  </p>
                  <button
                    v-for="closure in closureResults"
                    :key="`closure-${closure.id}`"
                    class="flush-row w-full mb-1 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors text-left"
                    v-track-click="{ id: 'search_result_closure', data: { street: closure.street, query: modelValue } }"
                    @click="goToClosure(closure.id)"
                  >
                    <div class="flush-badge bg-amber-500 text-gray-900">
                      <UIcon name="i-lucide-construction" class="w-5 h-5" />
                    </div>
                    <div class="flush-body">
                      <p class="text-sm font-medium text-gray-900 dark:text-white truncate">{{ closure.street }}</p>
                      <p class="text-xs text-gray-500 dark:text-gray-400">{{ $t('closures.until', { date: formatDay(closure.until) }) }}</p>
                    </div>
                  </button>
                </div>

                <!-- Streets and places: last, with the stops nearest to each -->
                <div v-if="places.length > 0" class="p-2">
                  <p class="px-2 py-1 text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">
                    {{ $t('search_modal.places') }}
                  </p>
                  <div
                    v-for="place in places"
                    :key="`place-${place.name}-${place.stops[0]?.id}`"
                    class="px-3 py-2"
                  >
                    <div class="flex items-center gap-3">
                      <div class="w-10 h-10 bg-amber-50 dark:bg-amber-900/30 rounded-lg flex items-center justify-center shrink-0">
                        <UIcon :name="placeIcon(place.kind)" class="w-5 h-5 text-amber-600 dark:text-amber-400" />
                      </div>
                      <div class="flex-1 min-w-0">
                        <p class="text-sm font-medium text-gray-900 dark:text-white truncate">{{ place.name }}</p>
                        <p class="text-xs text-gray-500 dark:text-gray-400">{{ $t('search_modal.near_place') }}</p>
                      </div>
                    </div>
                    <div class="mt-1 ml-[3.25rem] flex flex-col">
                      <button
                        v-for="near in place.stops"
                        :key="`place-${place.name}-stop-${near.id}`"
                        class="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors text-left"
                        v-track-click="{ id: 'search_result_place_stop', data: { stopId: near.id, query: modelValue, place: place.name, meters: near.meters } }"
                        @click="goToStop(near)"
                      >
                        <UIcon name="i-lucide-map-pin" class="w-4 h-4 text-gray-400 shrink-0" />
                        <span class="flex-1 min-w-0 text-sm text-gray-800 dark:text-gray-200 truncate">{{ near.name }}</span>
                        <span class="text-xs text-gray-500 dark:text-gray-400 shrink-0">{{ $t('search_modal.stop') }} {{ near.id }} · {{ $t('search_modal.meters_away', { m: near.meters }) }}</span>
                      </button>
                    </div>
                  </div>
                </div>
              </template>

              <!-- No results -->
              <div 
                v-else
                class="p-8 text-center text-gray-500 dark:text-gray-400"
              >
                <UIcon name="i-lucide-search-x" class="w-10 h-10 mx-auto mb-2 opacity-50" />
                <p>{{ $t('search_modal.no_results') }}</p>
              </div>
            </div>
          </div>
        </div>
      </Transition>
    </Teleport>
  </div>
</template>

<style>
.animate-in {
  animation: animate-in 0.2s ease-out;
}

.slide-in-from-top-4 {
  --tw-enter-translate-y: -1rem;
}

@keyframes animate-in {
  from {
    opacity: 0;
    transform: translateY(var(--tw-enter-translate-y, 0));
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}
</style>
