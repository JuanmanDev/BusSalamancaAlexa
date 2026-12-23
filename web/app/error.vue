<script setup lang="ts">
import type { NuxtError } from '#app'

const props = defineProps<{ error: NuxtError }>()

const { t } = useI18n()
const localePath = useLocalePath()
const { track } = useAnalytics()

const isMissing = computed(() => props.error.statusCode === 404)
const title = computed(() => isMissing.value ? t('seo.not_found_title') : t('errors.service_unavailable'))

useHead({ title: () => `${title.value} - Bus Salamanca`, meta: [{ name: 'robots', content: 'noindex, follow' }] })
onMounted(() => track('error_page', { status: props.error.statusCode, path: window.location.pathname }))

const links = [
  { to: '/', icon: 'i-lucide-home', label: 'nav.home' },
  { to: '/stops', icon: 'i-lucide-map-pin', label: 'nav.stops' },
  { to: '/lines', icon: 'i-lucide-list', label: 'nav.lines' },
] as const

function go(path: string) {
  track('error_page_link', { to: path })
  void clearError({ redirect: localePath(path) })
}
</script>

<template>
  <UApp>
    <main class="min-h-dvh flex flex-col items-center justify-center gap-4 p-6 text-center bg-gray-50 dark:bg-gray-950">
      <UIcon name="i-lucide-bus" class="w-14 h-14 text-primary-600 dark:text-primary-400" />
      <h1 class="text-2xl font-bold text-gray-900 dark:text-white">{{ title }}</h1>
      <p v-if="isMissing" class="max-w-md text-gray-600 dark:text-gray-300">{{ $t('seo.not_found_text') }}</p>
      <nav class="flex flex-wrap justify-center gap-2">
        <a
          v-for="link in links"
          :key="link.to"
          :href="localePath(link.to)"
          class="inline-flex items-center gap-2 rounded-xl px-4 py-2.5 bg-white dark:bg-gray-800 text-gray-900 dark:text-white shadow-sm"
          @click.prevent="go(link.to)"
        >
          <UIcon :name="link.icon" class="w-5 h-5 text-primary-600 dark:text-primary-400" />
          {{ $t(link.label) }}
        </a>
      </nav>
    </main>
  </UApp>
</template>
