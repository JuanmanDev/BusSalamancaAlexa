<script setup lang="ts">
/**
 * What the map page shows, in one searchable list: the kinds of things (the same switches as the
 * checkboxes beside it) and each line, closed street, bus and stop. Picking some of a kind shows
 * only those; picking none, all of them.
 */
interface Option {
  label: string
  value: string
  /** A heading, which cannot be picked. */
  type?: 'label'
  icon?: string
  /** The line whose colour marks the option. */
  line?: string
  /** Other ways of asking for it. */
  search?: string[]
}

const { t } = useI18n()
const mapStore = useMapStore()
const { data: allLines } = await useBusLines()

const LAYERS = {
  stops: { icon: 'i-lucide-map-pin', label: 'map.stops', on: () => mapStore.showStops, set: mapStore.toggleShowStops },
  buses: { icon: 'i-lucide-bus', label: 'map.buses', on: () => mapStore.showVehicles, set: mapStore.toggleShowVehicles },
  routes: { icon: 'i-lucide-route', label: 'map.routes', on: () => mapStore.showRoutes, set: mapStore.toggleShowRoutes },
  closures: { icon: 'i-lucide-construction', label: 'closures.title', on: () => mapStore.showClosures, set: (on: boolean) => { mapStore.showClosures = on } },
} as const
const layerIds = Object.keys(LAYERS) as (keyof typeof LAYERS)[]

// With every line picked none is ticked, so that choosing one shows that one instead of taking it away.
const picked = computed(() => [
  ...(mapStore.allLinesPicked ? [] : mapStore.filterLineIds).map(id => `line:${id}`),
  ...mapStore.pickedClosureIds.map(id => `closure:${id}`),
  ...mapStore.pickedVehicleIds.map(id => `bus:${id}`),
  ...mapStore.pickedStopIds.map(id => `stop:${id}`),
])

const byNumber = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true })
const lineOptions = computed<Option[]>(() => (allLines.value ?? []).map(line => ({
  value: `line:${line.id}`, label: line.name, line: line.id, search: [line.id, t('map.line_single', { id: line.id })],
})))
const closureOptions = computed<Option[]>(() => mapStore.closures.map(c => ({
  value: `closure:${c.id}`, label: c.street, icon: 'i-lucide-construction', search: [t('closures.title')],
})))
const busOptions = computed<Option[]>(() => [...mapStore.rawVehicles]
  .sort((a, b) => byNumber(a.lineId, b.lineId) || byNumber(a.id, b.id))
  .map(v => ({
    value: `bus:${v.id}`,
    label: `${t('map_card.bus_number', { id: v.id })} · ${t('map.line_single', { id: v.lineId })}`,
    line: v.lineId,
  })))
const stopOptions = computed<Option[]>(() => mapStore.allStops.map(s => ({
  value: `stop:${s.id}`, label: `${s.id} · ${s.name}`, icon: 'i-lucide-map-pin', search: [`${t('search_modal.stop')} ${s.id}`],
})))

// What is already picked goes first, to be found again among hundreds; settled on opening, so that
// nothing moves under the finger.
const first = ref<string[]>([])
const isOpen = ref(false)
watch(isOpen, (open) => { if (open) first.value = picked.value })

const groups = computed(() => {
  // Hundreds of options nobody is looking at would be built again with each answer of the buses.
  if (!isOpen.value) return []
  const top = new Set(first.value)
  const all = [...lineOptions.value, ...closureOptions.value, ...busOptions.value, ...stopOptions.value]
  // A bus that has left the service since it was picked: listed all the same, to be unpicked.
  const known = new Set(all.map(o => o.value))
  const gone = first.value.filter(v => !known.has(v)).map((value): Option => {
    const [kind, id = ''] = value.split(':')
    return { value, label: kind === 'bus' ? t('map_card.bus_number', { id }) : id, icon: kind === 'bus' ? 'i-lucide-bus' : 'i-lucide-map-pin' }
  })
  const group = (label: string, options: Option[]): Option[][] => options.length ? [[{ type: 'label', label, value: `title:${label}` }, ...options]] : []
  const rest = (options: Option[]) => options.filter(o => !top.has(o.value))
  return [
    ...group(t('map.show'), layerIds.map(id => ({ value: `layer:${id}`, label: t(LAYERS[id].label), icon: LAYERS[id].icon }))),
    ...group(t('map.picked'), [...all.filter(o => top.has(o.value)), ...gone]),
    ...group(t('nav.lines'), rest(lineOptions.value)),
    ...group(t('closures.short'), rest(closureOptions.value)),
    ...group(t('map.buses'), rest(busOptions.value)),
    ...group(t('nav.stops'), rest(stopOptions.value)),
  ]
})

const selected = computed<string[]>({
  get: () => [...layerIds.filter(id => LAYERS[id].on()).map(id => `layer:${id}`), ...picked.value],
  set(values) {
    const of = (kind: string) => values.filter(v => v.startsWith(`${kind}:`)).map(v => v.slice(kind.length + 1))
    const layers = of('layer')
    const changed = layerIds.filter(id => LAYERS[id].on() !== layers.includes(id))
    if (changed.length) return changed.forEach(id => LAYERS[id].set(layers.includes(id)))
    mapStore.setPicks({ lines: of('line'), closures: of('closure'), vehicles: of('bus'), stops: of('stop') })
  },
})

// The text shown on the filter, which is also its accessible name
const summary = computed(() => {
  const lines = mapStore.filterLineIds
  if (mapStore.allLinesPicked && !picked.value.length) return t('map.lines_count', { count: lines.length })
  if (!picked.value.length) return t('map.choose')
  if (picked.value.length !== lines.length) return t('map.picked_count', { count: picked.value.length })
  return lines.length === 1 ? t('map.line_single', { id: lines[0] }) : t('map.lines_count', { count: lines.length })
})
</script>

<template>
  <USelectMenu
    v-model="selected"
    v-model:open="isOpen"
    :items="groups"
    value-key="value"
    :filter-fields="['label', 'search']"
    :search-input="{ placeholder: $t('map.search_items') }"
    :reset-search-term-on-select="false"
    :aria-label="summary"
    icon="i-lucide-search"
    virtualize
    multiple
    variant="ghost"
    class="w-full"
    :ui="{ content: 'min-w-72 max-h-[min(26rem,60dvh)]' }"
  >
    <template #default>
      <span class="truncate" :class="{ 'text-gray-500 dark:text-gray-400': !picked.length }">{{ summary }}</span>
    </template>
    <template #item-leading="{ item }">
      <span v-if="item.line" class="min-w-6 h-5 px-1 rounded text-white text-[11px] font-bold flex items-center justify-center shrink-0" :class="getLineColor(item.line)">{{ item.line }}</span>
      <UIcon v-else-if="item.icon" :name="item.icon" class="w-5 h-5 shrink-0 text-gray-500 dark:text-gray-400" />
    </template>
  </USelectMenu>
</template>
