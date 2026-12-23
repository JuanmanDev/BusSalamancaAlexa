<script setup lang="ts">
const { t } = useI18n()

usePageSeo({ title: () => t('seo.closures_title'), description: () => t('seo.closures_description') })

const mapStore = useMapStore()
const { data: closures, status, error, refresh } = await useRoadClosures()

const onLines = computed(() => closures.value.filter(c => c.lines.length))
const elsewhere = computed(() => closures.value.filter(c => !c.lines.length))

onMounted(() => {
  void mapStore.setContextToLinesListPage()
  void mapStore.loadClosures()
  // The city's list may just have been late.
  if (error.value) setTimeout(refresh, 3000)
})
</script>

<template>
  <div class="md:flex md:min-h-full relative" v-track-view="'closures_page'">
    <!-- MapPreview: hidden on mobile, left sticky on desktop -->
    <div class="hidden md:block md:flex-1 md:sticky md:top-16 md:h-[calc(100vh-4rem)] shrink-0 md:order-first z-0">
      <MapPreview height="h-[50vh] md:h-full" />
    </div>

    <div class="w-full md:w-[400px] lg:w-[450px] shrink-0 px-2.5 py-2.5 md:px-4 md:py-6 space-y-2.5 md:space-y-4 pointer-events-auto relative z-10 page-column">
      <div class="glass-card p-3 md:p-5">
        <h1 class="text-xl md:text-2xl font-bold text-gray-900 dark:text-white mb-1">{{ $t('closures.title') }}</h1>
        <p v-if="closures.length" class="text-gray-600 dark:text-gray-400">{{ $t('closures.on_lines', { count: onLines.length }) }}</p>
        <p v-else-if="error" class="text-gray-600 dark:text-gray-400">{{ $t('closures.unavailable') }}</p>
        <p v-else-if="status === 'success'" class="text-gray-600 dark:text-gray-400">{{ $t('closures.none') }}</p>
      </div>

      <section v-if="onLines.length" class="glass-card p-3 md:p-4" aria-labelledby="closures-on-lines">
        <h2 id="closures-on-lines" class="font-semibold text-gray-900 dark:text-white mb-2">{{ $t('closures.with_lines') }}</h2>
        <ClosureList :closures="onLines" />
        <p class="mt-3 text-xs text-gray-600 dark:text-gray-400">{{ $t('closures.detours') }}</p>
      </section>

      <section v-if="elsewhere.length" class="glass-card p-3 md:p-4" aria-labelledby="closures-elsewhere">
        <h2 id="closures-elsewhere" class="font-semibold text-gray-900 dark:text-white mb-2">{{ $t('closures.without_lines') }}</h2>
        <ClosureList :closures="elsewhere" />
      </section>
    </div>
  </div>
</template>
