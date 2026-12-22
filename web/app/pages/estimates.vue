<script setup lang="ts">
definePageMeta({
  layout: 'simple'
})

const { t, locale } = useI18n()
const router = useRouter()

useSeoMeta({
  title: computed(() => `${t('estimates.title')} - ${t('index.title')}`),
  description: computed(() => t('estimates.description')),
  ogTitle: computed(() => t('estimates.title')),
  ogDescription: computed(() => t('estimates.description')),
})

// How well the model has done so far, measured by the server on real arrivals. Loaded in the
// browser only: it is a live figure, not content for search engines, and the page works without it.
interface PredictionStats {
  model: {
    evaluation: {
      arrivalsSince: string
      predictions: number
      siriMeanAbsErrorS: number
      modelMeanAbsErrorS: number
      rangeCoverage: number | null
    } | null
  }
}
const { data: stats } = useFetch<PredictionStats>('/api/bus/prediction-stats', {
  server: false,
  lazy: true,
  default: () => null as unknown as PredictionStats,
})

/** Shown only once there are enough measured arrivals for an average to mean something. */
const MIN_PREDICTIONS = 50
const evaluation = computed(() => {
  const ev = stats.value?.model?.evaluation
  return ev && ev.predictions >= MIN_PREDICTIONS ? ev : null
})

function minutes(seconds: number): string {
  return new Intl.NumberFormat(locale.value, { maximumFractionDigits: 1 }).format(seconds / 60)
}
const since = computed(() => evaluation.value
  ? new Intl.DateTimeFormat(locale.value, { day: 'numeric', month: 'long', year: 'numeric' }).format(Date.parse(evaluation.value.arrivalsSince))
  : '')

const sections = [
  { key: 'source', icon: 'i-lucide-database' },
  { key: 'history', icon: 'i-lucide-history' },
  { key: 'range', icon: 'i-lucide-arrow-left-right' },
] as const
const afterApprox = [
  { key: 'jumps', icon: 'i-lucide-activity' },
  { key: 'fresh', icon: 'i-lucide-refresh-cw' },
  { key: 'limits', icon: 'i-lucide-shield-alert' },
] as const
const approxReasons = ['spread', 'far', 'closure', 'estimate', 'doubtful', 'lost'] as const
</script>

<template>
  <div class="max-w-3xl mx-auto p-4 md:p-8 space-y-8 pb-32">
    <div class="flex items-center gap-4">
      <UButton
        icon="i-lucide-arrow-left"
        color="neutral"
        variant="ghost"
        class="-ml-2"
        :aria-label="$t('estimates.back')"
        v-track-click="'estimates_back'"
        @click="router.back()"
      />
      <div>
        <h1 class="text-3xl font-bold text-gray-900 dark:text-white mb-2">{{ $t('estimates.title') }}</h1>
        <p class="text-gray-500 dark:text-gray-400">{{ $t('estimates.subtitle') }}</p>
      </div>
    </div>

    <div class="space-y-6">
      <section
        v-for="s in sections"
        :key="s.key"
        class="bg-white dark:bg-gray-800 rounded-2xl p-6 shadow-sm border border-gray-100 dark:border-gray-700"
      >
        <h2 class="text-xl font-semibold text-gray-900 dark:text-white mb-4 flex items-center gap-2">
          <UIcon :name="s.icon" class="w-6 h-6 text-primary-500" />
          {{ $t(`estimates.${s.key}_title`) }}
        </h2>
        <p class="text-gray-600 dark:text-gray-300">{{ $t(`estimates.${s.key}_text`) }}</p>
      </section>

      <section class="bg-white dark:bg-gray-800 rounded-2xl p-6 shadow-sm border border-gray-100 dark:border-gray-700">
        <h2 class="text-xl font-semibold text-gray-900 dark:text-white mb-4 flex items-center gap-2">
          <UIcon name="i-lucide-circle-help" class="w-6 h-6 text-primary-500" />
          {{ $t('estimates.approx_title') }}
        </h2>
        <p class="text-gray-600 dark:text-gray-300">{{ $t('estimates.approx_intro') }}</p>
        <ul class="mt-3 list-disc ps-5 space-y-2 text-gray-600 dark:text-gray-300">
          <li v-for="r in approxReasons" :key="r">{{ $t(`estimates.approx_${r}`) }}</li>
        </ul>
      </section>

      <section
        v-for="s in afterApprox"
        :key="s.key"
        class="bg-white dark:bg-gray-800 rounded-2xl p-6 shadow-sm border border-gray-100 dark:border-gray-700"
      >
        <h2 class="text-xl font-semibold text-gray-900 dark:text-white mb-4 flex items-center gap-2">
          <UIcon :name="s.icon" class="w-6 h-6 text-primary-500" />
          {{ $t(`estimates.${s.key}_title`) }}
        </h2>
        <p class="text-gray-600 dark:text-gray-300">{{ $t(`estimates.${s.key}_text`) }}</p>
      </section>

      <section
        v-if="evaluation"
        class="bg-white dark:bg-gray-800 rounded-2xl p-6 shadow-sm border border-gray-100 dark:border-gray-700"
      >
        <h2 class="text-xl font-semibold text-gray-900 dark:text-white mb-4 flex items-center gap-2">
          <UIcon name="i-lucide-chart-no-axes-column" class="w-6 h-6 text-primary-500" />
          {{ $t('estimates.stats_title') }}
        </h2>
        <div class="space-y-2 text-gray-600 dark:text-gray-300">
          <p>{{ $t('estimates.stats_intro', { date: since, n: evaluation.predictions.toLocaleString(locale) }) }}</p>
          <ul class="list-disc ps-5 space-y-1">
            <li>{{ $t('estimates.stats_siri', { min: minutes(evaluation.siriMeanAbsErrorS) }) }}</li>
            <li>{{ $t('estimates.stats_app', { min: minutes(evaluation.modelMeanAbsErrorS) }) }}</li>
            <li v-if="evaluation.rangeCoverage !== null">
              {{ $t('estimates.stats_range', { pct: Math.round(evaluation.rangeCoverage * 100) }) }}
            </li>
          </ul>
          <p class="text-sm text-gray-500 dark:text-gray-400">{{ $t('estimates.stats_note') }}</p>
        </div>
      </section>
    </div>
  </div>
</template>
