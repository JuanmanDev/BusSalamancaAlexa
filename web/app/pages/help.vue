<script setup lang="ts">
definePageMeta({
  layout: 'simple'
})

const router = useRouter()
const localePath = useLocalePath()
const { t } = useI18n()

usePageSeo({ title: () => `${t('help.title')} - ${t('index.title')}`, description: () => t('help.subtitle') })
</script>

<template>
  <div class="max-w-3xl mx-auto p-4 md:p-8 space-y-8 pb-32">
    <!-- Header -->
    <div class="flex items-center gap-4">
      <UButton
        icon="i-lucide-arrow-left"
        color="neutral"
        variant="ghost"
        @click="router.back()"
        class="-ml-2"
        aria-label="Volver"
        v-track-click="'help_back'"
      />
      <div>
        <h1 class="text-3xl font-bold text-gray-900 dark:text-white mb-2">{{ $t('help.title') }}</h1>
        <p class="text-gray-500 dark:text-gray-400">{{ $t('help.subtitle') }}</p>
      </div>
    </div>

    <div class="space-y-6">
      <!-- Estimations -->
      <section class="bg-white dark:bg-gray-800 rounded-2xl p-6 shadow-sm border border-gray-100 dark:border-gray-700">
        <h2 class="text-xl font-semibold text-gray-900 dark:text-white mb-4 flex items-center gap-2">
          <UIcon name="i-lucide-clock" class="w-6 h-6 text-primary-500" />
          {{ $t('help.estimations.title') }}
        </h2>
        <div class="space-y-4 text-gray-600 dark:text-gray-300" v-html="$t('help.estimations.p1')"></div>
        <div class="space-y-4 text-gray-600 dark:text-gray-300 mt-4" v-html="$t('help.estimations.p2')"></div>
        <NuxtLink
          :to="localePath('/estimates')"
          class="mt-4 inline-flex items-center gap-1.5 text-sm font-medium text-primary-600 dark:text-primary-400 hover:underline"
          v-track-click="'help_how_calculated'"
        >
          <UIcon name="i-lucide-info" class="w-4 h-4" aria-hidden="true" />
          {{ $t('arrivals.how_calculated') }}
        </NuxtLink>
      </section>

      <!-- Locations -->
      <section class="bg-white dark:bg-gray-800 rounded-2xl p-6 shadow-sm border border-gray-100 dark:border-gray-700">
        <h2 class="text-xl font-semibold text-gray-900 dark:text-white mb-4 flex items-center gap-2">
          <UIcon name="i-lucide-map-pin" class="w-6 h-6 text-primary-500" />
          {{ $t('help.locations.title') }}
        </h2>
        <div class="space-y-4 text-gray-600 dark:text-gray-300" v-html="$t('help.locations.p1')"></div>
        <div class="space-y-4 text-gray-600 dark:text-gray-300 mt-4" v-html="$t('help.locations.p2')"></div>
        <p class="text-gray-600 dark:text-gray-300 mt-4">{{ $t('help.locations.p3') }}</p>
      </section>

      <!-- Data Source -->
      <section class="bg-white dark:bg-gray-800 rounded-2xl p-6 shadow-sm border border-gray-100 dark:border-gray-700">
        <h2 class="text-xl font-semibold text-gray-900 dark:text-white mb-4 flex items-center gap-2">
          <UIcon name="i-lucide-database" class="w-6 h-6 text-primary-500" />
          {{ $t('help.data.title') }}
        </h2>
        <div class="space-y-4 text-gray-600 dark:text-gray-300" v-html="$t('help.data.p1')"></div>
        <div class="space-y-4 text-gray-600 dark:text-gray-300 mt-4" v-html="$t('help.data.p2')"></div>
        <p class="text-gray-600 dark:text-gray-300 mt-4">
          {{ $t('help.data.map') }}
          <a class="underline" href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a>,
          <a class="underline" href="https://www.openmaptiles.org" target="_blank" rel="noopener">© OpenMapTiles</a>,
          <a class="underline" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap</a>
        </p>
      </section>

      <!-- Refreshing Data -->
      <section class="bg-white dark:bg-gray-800 rounded-2xl p-6 shadow-sm border border-gray-100 dark:border-gray-700">
        <h2 class="text-xl font-semibold text-gray-900 dark:text-white mb-4 flex items-center gap-2">
          <UIcon name="i-lucide-refresh-cw" class="w-6 h-6 text-primary-500" />
          {{ $t('help.refresh.title') }}
        </h2>
        <div class="space-y-4 text-gray-600 dark:text-gray-300" v-html="$t('help.refresh.p1')"></div>
      </section>

      <NuxtLink
        :to="localePath('/mcp')"
        class="flex items-center gap-3 bg-white dark:bg-gray-800 rounded-2xl p-6 shadow-sm border border-gray-100 dark:border-gray-700 font-medium text-gray-900 dark:text-white hover:border-primary-400 transition-colors"
        v-track-click="'help_mcp'"
      >
        <UIcon name="i-lucide-plug" class="w-6 h-6 shrink-0 text-primary-500" aria-hidden="true" />
        <span class="flex-1">{{ $t('mcp.help_link') }}</span>
        <UIcon name="i-lucide-chevron-right" class="w-5 h-5 shrink-0 text-gray-400 rtl:rotate-180" aria-hidden="true" />
      </NuxtLink>

      <!-- Sponsor / support -->
      <SupportProject />
    </div>
  </div>
</template>
