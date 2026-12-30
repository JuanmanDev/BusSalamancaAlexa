<script setup lang="ts">
definePageMeta({ layout: 'simple' })

/** For those who want the buses in their AI assistant. Reached from the search and the help page. */
const router = useRouter()
const localePath = useLocalePath()
const { t } = useI18n()

// Not in the locale files: the same in every language, and braces mean something there.
const ENDPOINT = 'https://mcp.bussalamanca.juanman.tech/mcp'
const CLAUDE_CODE = `claude mcp add --transport http bus-salamanca ${ENDPOINT}`
const EDITORS = [
  { app: 'VS Code', file: '.vscode/mcp.json', config: { servers: { 'bus-salamanca': { type: 'http', url: ENDPOINT } } } },
  { app: 'Cursor', file: '.cursor/mcp.json', config: { mcpServers: { 'bus-salamanca': { url: ENDPOINT } } } },
].map(e => ({ ...e, text: JSON.stringify(e.config, null, 2) }))
const FLAG = 'chrome://flags/#enable-webmcp-testing'
const TOOLS = ['get_stop_arrivals', 'search_stops', 'nearby_stops', 'list_lines', 'get_line_stops'] as const
const LINKS = [
  { key: 'source', href: 'https://github.com/JuanmanDev/BusSalamancaAlexa', icon: 'i-lucide-code' },
  { key: 'docs_mcp', href: 'https://modelcontextprotocol.io', icon: 'i-lucide-book-open' },
  { key: 'docs_webmcp', href: 'https://developer.chrome.com/docs/ai/webmcp', icon: 'i-lucide-book-open' },
] as const

usePageSeo({ title: () => t('seo.mcp_title'), description: () => t('seo.mcp_description'), image: '/og/mcp.jpg' })
useBreadcrumbs(computed(() => [
  { name: t('nav.home'), path: localePath('/') },
  { name: t('help.title'), path: localePath('/help') },
  { name: t('mcp.title') },
]))
const siteUrl = (useRuntimeConfig().public.site as { url?: string } | undefined)?.url ?? 'https://bussalamanca.juanman.tech'
useHead({
  script: [{
    type: 'application/ld+json',
    innerHTML: computed(() => JSON.stringify({
      '@context': 'https://schema.org',
      '@type': 'WebAPI',
      name: 'Bus Salamanca MCP',
      description: t('seo.mcp_description'),
      url: ENDPOINT,
      documentation: `${siteUrl}${localePath('/mcp')}`,
      areaServed: { '@type': 'City', name: 'Salamanca', containedInPlace: { '@type': 'Country', name: 'ES' } },
      provider: { '@type': 'Person', name: 'JuanmanDev', url: 'https://github.com/JuanmanDev' },
      offers: { '@type': 'Offer', price: 0, priceCurrency: 'EUR' },
    })),
  }],
})
</script>

<template>
  <div class="max-w-3xl mx-auto p-4 md:p-8 space-y-8 pb-32" v-track-view="'mcp_page'">
    <div class="flex items-center gap-4">
      <UButton icon="i-lucide-arrow-left" color="neutral" variant="ghost" class="-ms-2 rtl:rotate-180" :aria-label="$t('estimates.back')" v-track-click="'mcp_back'" @click="router.back()" />
      <div>
        <h1 class="text-3xl font-bold text-gray-900 dark:text-white mb-2">{{ $t('mcp.title') }}</h1>
        <p class="text-gray-600 dark:text-gray-400">{{ $t('mcp.subtitle') }}</p>
      </div>
    </div>

    <div class="mcp space-y-6 text-gray-700 dark:text-gray-300">
      <section>
        <h2><UIcon name="i-lucide-sparkles" aria-hidden="true" />{{ $t('mcp.what_title') }}</h2>
        <p>{{ $t('mcp.what_text') }}</p>
        <p class="font-medium text-gray-900 dark:text-white">{{ $t('mcp.free') }}</p>
      </section>

      <section>
        <h2><UIcon name="i-lucide-plug" aria-hidden="true" />{{ $t('mcp.connect_title') }}</h2>
        <CopyBlock :text="ENDPOINT" :label="$t('mcp.address')" track="mcp_copy_address" />
        <p>{{ $t('mcp.apps_text') }}</p>
        <p>{{ $t('mcp.code_text') }}</p>
        <CopyBlock :text="CLAUDE_CODE" label="Claude Code" track="mcp_copy_claude_code" />
        <template v-for="editor in EDITORS" :key="editor.app">
          <p>{{ $t('mcp.editor_text', { app: editor.app, file: editor.file }) }}</p>
          <CopyBlock :text="editor.text" :label="editor.app" :track="`mcp_copy_${editor.app.toLowerCase().replace(' ', '_')}`" />
        </template>
      </section>

      <section>
        <h2><UIcon name="i-lucide-wrench" aria-hidden="true" />{{ $t('mcp.tools_title') }}</h2>
        <dl class="space-y-3">
          <div v-for="tool in TOOLS" :key="tool">
            <dt><code dir="ltr" class="text-sm font-semibold text-gray-900 dark:text-white">{{ tool }}</code></dt>
            <dd>{{ $t(`mcp.tool_${tool}`) }}</dd>
          </div>
        </dl>
      </section>

      <section>
        <h2><UIcon name="i-lucide-message-circle" aria-hidden="true" />{{ $t('mcp.ask_title') }}</h2>
        <ul class="space-y-2">
          <li v-for="n in 3" :key="n" class="w-fit max-w-full rounded-2xl rounded-ss-sm bg-primary-50 dark:bg-primary-900/30 px-4 py-2 text-gray-900 dark:text-white">{{ $t(`mcp.ask_${n}`) }}</li>
        </ul>
        <p class="text-sm">{{ $t('mcp.spanish_note') }}</p>
      </section>

      <section id="webmcp">
        <h2><UIcon name="i-lucide-globe" aria-hidden="true" />{{ $t('mcp.web_title') }}</h2>
        <p>{{ $t('mcp.web_text') }}</p>
        <ul class="list-disc ps-5 space-y-1">
          <li v-for="n in 5" :key="n">{{ $t(`mcp.web_${n}`) }}</li>
        </ul>
        <p>{{ $t('mcp.web_state') }}</p>
        <!-- To copy: a page cannot link to chrome:// addresses. -->
        <CopyBlock :text="FLAG" label="Chrome" track="mcp_copy_flag" />
      </section>

      <section>
        <h2><UIcon name="i-lucide-shield-alert" aria-hidden="true" />{{ $t('mcp.limits_title') }}</h2>
        <p>{{ $t('mcp.limits_text') }}</p>
        <ul class="flex flex-wrap gap-x-6 gap-y-3">
          <li v-for="link in LINKS" :key="link.key">
            <a :href="link.href" target="_blank" rel="noopener" class="inline-flex items-center gap-1.5 text-sm font-medium text-primary-700 dark:text-primary-400 hover:underline" v-track-click="`mcp_link_${link.key}`">
              <UIcon :name="link.icon" class="w-4 h-4" aria-hidden="true" />{{ $t(`mcp.${link.key}`) }}
            </a>
          </li>
        </ul>
      </section>
    </div>
  </div>
</template>

<style scoped>
@reference "tailwindcss";

.mcp > section {
  @apply bg-white dark:bg-gray-800 rounded-2xl p-5 md:p-6 shadow-sm border border-gray-100 dark:border-gray-700 space-y-4;
}
.mcp h2 {
  @apply text-xl font-semibold text-gray-900 dark:text-white flex items-center gap-2;
}
.mcp h2 > :first-child {
  @apply w-6 h-6 shrink-0;
  color: var(--ui-primary);
}
</style>
