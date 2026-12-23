<script setup lang="ts">
// Tools for browser agents (WebMCP), only loaded where the browser has them.
const hasAgentTools = ref(false)
onMounted(() => {
  hasAgentTools.value = 'modelContext' in document
  if (import.meta.dev && !hasAgentTools.value) {
    console.info(window.isSecureContext
      ? '[webmcp] This browser has no document.modelContext. Turn on chrome://flags/#enable-webmcp-testing and restart it.'
      : `[webmcp] ${location.origin} is not a secure context, so there is no document.modelContext. Open http://localhost:${location.port} instead.`)
  }
})

// ===== SEO =====
// <html lang/dir>, canonical + hreflang alternates for every locale (from @nuxtjs/i18n)
const i18nHead = useLocaleHead({ dir: true, lang: true, seo: true })
const { t, locale } = useI18n()
const config = useRuntimeConfig()
const siteUrl = (config.public.site as { url?: string } | undefined)?.url ?? 'https://bussalamanca.juanman.tech'
const route = useRoute()
const switchLocalePath = useSwitchLocalePath()

// Canonical: same page in the current locale, WITHOUT the redundant default-locale prefix
// (`/es/stops` and `/stops` both exist with `prefix_and_default`; `/stops` is canonical) and without query.
const canonicalUrl = computed(() => {
  const path = switchLocalePath(locale.value as any) || route.path
  const clean = path.split('?')[0]!.replace(/\/+$/, '')
  return `${siteUrl}${clean || '/'}`.replace(/([^:])\/\//g, '$1/')
})

useHead({
  htmlAttrs: computed(() => i18nHead.value.htmlAttrs ?? {}),
  link: computed(() => [
    ...(i18nHead.value.link ?? []).filter((l: any) => l.rel !== 'canonical'),
    { rel: 'canonical', href: canonicalUrl.value },
  ]),
  meta: computed(() => [
    ...(i18nHead.value.meta ?? []),
    ...(config.public.webmcpTrialToken ? [{ 'http-equiv': 'origin-trial' as any, content: config.public.webmcpTrialToken }] : []),
  ]),
  script: [
    {
      type: 'application/ld+json',
      innerHTML: computed(() => JSON.stringify({
        '@context': 'https://schema.org',
        '@graph': [
          {
            '@type': 'WebSite',
            '@id': `${siteUrl}/#website`,
            url: siteUrl,
            name: 'Bus Salamanca',
            description: t('seo.description'),
            inLanguage: locale.value,
            publisher: { '@id': `${siteUrl}/#person` },
          },
          {
            '@type': 'WebApplication',
            '@id': `${siteUrl}/#app`,
            name: 'Bus Salamanca',
            url: siteUrl,
            applicationCategory: 'TravelApplication',
            operatingSystem: 'Any',
            browserRequirements: 'Requires JavaScript',
            offers: { '@type': 'Offer', price: '0', priceCurrency: 'EUR' },
            description: t('seo.description'),
            image: `${siteUrl}/og/home.jpg`,
            areaServed: { '@type': 'City', name: 'Salamanca', address: { '@type': 'PostalAddress', addressLocality: 'Salamanca', addressCountry: 'ES' } },
          },
          {
            '@type': 'Person',
            '@id': `${siteUrl}/#person`,
            name: 'Juan Manuel Bécares',
            url: 'https://juanman.tech/',
            sameAs: ['https://github.com/JuanmanDev'],
          },
        ],
      })),
    },
  ],
})

// Default Open Graph / Twitter tags. Pages override title/description via useSeoMeta.
useSeoMeta({
  ogType: 'website',
  ogSiteName: 'Bus Salamanca',
  ogLocale: computed(() => i18nHead.value.meta?.find((m: any) => m.property === 'og:locale')?.content ?? locale.value),
  // Every page can name its own (usePageSeo); all of them are this size.
  ogImage: `${siteUrl}/og/home.jpg`,
  ogImageWidth: 1200,
  ogImageHeight: 630,
  ogImageType: 'image/jpeg',
  ogImageAlt: 'Bus Salamanca',
  twitterCard: 'summary_large_image',
  twitterImage: `${siteUrl}/og/home.jpg`,
  // Sensible defaults if a page forgets to set them
  title: computed(() => t('seo.title')),
  description: computed(() => t('seo.description')),
  ogTitle: computed(() => t('seo.title')),
  ogDescription: computed(() => t('seo.description')),
  ogUrl: canonicalUrl,
})
</script>

<template>
  <UApp>
    <NuxtLayout>
      <NuxtPage />
    </NuxtLayout>
    <LazyWebMcpTools v-if="hasAgentTools" />
  </UApp>
</template>
