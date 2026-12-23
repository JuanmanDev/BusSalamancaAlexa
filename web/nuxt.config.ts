import pkg from './package.json'

// https://nuxt.com/docs/api/configuration/nuxt-config
export default defineNuxtConfig({
  compatibilityDate: '2025-07-15',
  devtools: { enabled: true },
  telemetry: false,

  runtimeConfig: {
    public: {
      version: pkg.version,
      // Chrome and Edge origin trial of WebMCP (NUXT_PUBLIC_WEBMCP_TRIAL_TOKEN). Without it the
      // tools are only there in browsers with the feature switched on by hand.
      webmcpTrialToken: '',
    }
  },

  modules: [
    '@nuxt/ui',
    '@vueuse/nuxt',
    '@nuxt/icon',
    '@pinia/nuxt',
    '@vite-pwa/nuxt',
    '@nuxtjs/i18n',
    '@nuxtjs/sitemap',
    '@nuxtjs/robots',
    'nuxt-umami'
  ],

  // ===== SEO =====
  // Public site config shared by @nuxtjs/sitemap, @nuxtjs/robots and the canonical/og tags.
  // Override with NUXT_SITE_URL / NUXT_SITE_INDEXABLE on staging deployments.
  site: {
    url: process.env.NUXT_SITE_URL || 'https://bussalamanca.juanman.tech',
    name: 'Bus Salamanca',
    description: 'Consulta en tiempo real cuándo llega el autobús a tu parada en Salamanca',
    defaultLocale: 'es',
    indexable: process.env.NUXT_SITE_INDEXABLE !== 'false',
  },

  sitemap: {
    // Static pages come from the router; dynamic stop/line pages from this endpoint (per locale)
    sources: ['/api/__sitemap__/urls'],
    exclude: ['/settings', '/notifications', '/route/results', '/**/settings', '/**/notifications', '/**/route/results'],
    // Stop and line URLs carry a lastmod of their own, from the last time that entity's
    // content actually changed — see server/api/__sitemap__/urls.get.ts. The handful of static
    // pages have none: `defaults.lastmod` is not applied to router-sourced URLs, and the
    // module's `autoLastmod` stamps today's date on everything, which is the habit that makes
    // search engines stop trusting the field.
    defaults: { changefreq: 'daily', priority: 0.7 },
  },

  robots: {
    // Only the picture maps of the Echo Show. The rest of the API stays open so that Google can
    // render the pages with their data, and carries `noindex` (routeRules). Settings,
    // notifications and route results are not blocked here either: a crawler has to be able to
    // read a page to see its `noindex`.
    disallow: ['/api/alexa/'],
  },

  routeRules: {
    '/api/**': { headers: { 'x-robots-tag': 'noindex' } },
  },

  i18n: {
    strategy: 'prefix_and_default',
    // Salamanca is a Spanish city → Spanish is what people search for. `/` serves Spanish,
    // every other language keeps its prefix. Browser language detection still redirects on `/`.
    defaultLocale: 'es',
    baseUrl: process.env.NUXT_SITE_URL || 'https://bussalamanca.juanman.tech',
    lazy: true,
    restructureDir: ".",
    langDir: 'app/i18n/locales/',
    detectBrowserLanguage: {
      useCookie: true,
      cookieKey: 'i18n_redirected',
      redirectOn: 'root',
      fallbackLocale: 'es',
    },
    locales: [
      { code: 'es', language: 'es-ES', file: 'es.json', name: 'Español' },
      { code: 'en', language: 'en-US', file: 'en.json', name: 'English' },
      { code: 'it', language: 'it-IT', file: 'it.json', name: 'Italiano' },
      { code: 'fr', language: 'fr-FR', file: 'fr.json', name: 'Français' },
      { code: 'pt', language: 'pt-PT', file: 'pt.json', name: 'Português' },
      { code: 'de', language: 'de-DE', file: 'de.json', name: 'Deutsch' },
      { code: 'zh', language: 'zh-CN', file: 'zh.json', name: '中文 (Mandarin)' },
      { code: 'ja', language: 'ja-JP', file: 'ja.json', name: '日本語' },
      { code: 'ko', language: 'ko-KR', file: 'ko.json', name: '한국어' },
      { code: 'nl', language: 'nl-NL', file: 'nl.json', name: 'Nederlands' },
      { code: 'pl', language: 'pl-PL', file: 'pl.json', name: 'Polski' },
      { code: 'ro', language: 'ro-RO', file: 'ro.json', name: 'Română' },
      { code: 'ar', language: 'ar', file: 'ar.json', name: 'العربية', dir: 'rtl' }
    ]
  },

  umami: {
    host: process.env.NUXT_UMAMI_HOST || 'https://umami.juanman.tech/',
    id: process.env.NUXT_UMAMI_ID || '26610ee2-4a1e-4dac-977a-86ae1a261bf4',
    autoTrack: true,
    ignoreLocalhost: true,
  },

  pwa: {
    registerType: 'autoUpdate',
    manifest: {
      name: 'Bus Salamanca',
      short_name: 'BusSalamanca',
      description: 'Autobuses urbanos de Salamanca en tiempo real',
      id: '/',
      start_url: '/',
      lang: 'es',
      categories: ['travel', 'navigation'],
      theme_color: '#15803d',
      background_color: '#ffffff',
      display: 'standalone',
      icons: [
        { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
        { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
        { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        { src: '/favicon.svg', sizes: 'any', type: 'image/svg+xml' },
      ]
    },
    workbox: {
      globPatterns: ['**/*.{js,css,html,png,svg,ico}'],
      // Pictures for the Alexa skill and its store: no page shows them.
      globIgnores: ['**/widget-*', '**/alexa-icon-*'],
      // Taps, buttons and dismissals of arrival-alert notifications. The generated worker stays
      // (its caching is all configuration); this small classic script only adds the
      // notificationclick/notificationclose listeners. The version in the URL changes sw.js on
      // every release, and keeps an HTTP-cached copy of the old script from being imported.
      importScripts: [`/notification-sw.js?v=${pkg.version}`],
      // Pages are rendered on the server, so there is no precached "/" to fall back to. The default
      // fallback route threw while the worker started (non-precached-url), and that stopped every
      // route registered after it: none of the runtime caching below was ever active.
      navigateFallback: null,
      // Workbox tests a RegExp against the full URL (https://…), so the old `^\/api\/…` patterns
      // never matched, and the map's tiles come from openfreemap, not openstreetmap.org: none of
      // these rules ever applied. Functions on the parsed URL say exactly what is meant. Live data
      // (arrivals, vehicle positions) is deliberately absent: it must always come from the network.
      runtimeCaching: [
        {
          // Stop and line catalogues, and the line shapes: shown at once from the cache, refreshed behind.
          urlPattern: ({ url, sameOrigin }) => sameOrigin && ['/api/bus/stops', '/api/bus/lines', '/api/bus/all-lines-geometry'].includes(url.pathname),
          handler: 'StaleWhileRevalidate',
          options: {
            cacheName: 'api-catalogue',
            expiration: { maxEntries: 60, maxAgeSeconds: 60 * 60 * 24 * 7 },
            cacheableResponse: { statuses: [200] },
          },
        },
        {
          // Map styles and the tile index: they point at the current tile build, so refresh them.
          urlPattern: ({ url }) => url.hostname === 'tiles.openfreemap.org' && (url.pathname.startsWith('/styles/') || url.pathname === '/planet'),
          handler: 'StaleWhileRevalidate',
          options: {
            cacheName: 'map-style',
            expiration: { maxEntries: 10, maxAgeSeconds: 60 * 60 * 24 * 7 },
            cacheableResponse: { statuses: [0, 200] },
          },
        },
        {
          // Tiles (versioned paths), fonts and sprites never change under the same URL.
          urlPattern: ({ url }) => url.hostname === 'tiles.openfreemap.org',
          handler: 'CacheFirst',
          options: {
            cacheName: 'map-tiles',
            expiration: { maxEntries: 1500, maxAgeSeconds: 60 * 60 * 24 * 30, purgeOnQuotaError: true },
            cacheableResponse: { statuses: [0, 200] },
          },
        },
      ]
    },
    devOptions: {
      enabled: true,
      type: 'module',
    },
  },

  // Vite 8 transpiles each <script lang="ts"> with oxc, which picks the tsconfig whose `include`
  // matches the file. Nuxt's generated `../**/*` only matches .ts/.tsx, so for a .vue file oxc
  // kept walking up and landed on the repository's root tsconfig.json — the skill's, whose
  // `extends: @tsconfig/node22` only resolves after installing the root dependencies. The build
  // then failed with TSCONFIG_ERROR on any machine (or worktree) without them. Naming the .vue
  // files explicitly keeps the lookup inside web/.
  typescript: {
    tsConfig: {
      include: ['../app/**/*.vue'],
    },
  },

  css: ['~/assets/css/main.css'],

  app: {
    buildAssetsDir: '/_nuxt/',
    head: {
      title: 'Bus Salamanca',
      meta: [
        { name: 'viewport', content: 'width=device-width, initial-scale=1, interactive-widget=resizes-content' },
        { name: 'theme-color', content: '#15803d' },
        ...(process.env.NUXT_PUBLIC_GSC_VERIFICATION ? [{ name: 'google-site-verification', content: process.env.NUXT_PUBLIC_GSC_VERIFICATION }] : []),
        ...(process.env.NUXT_PUBLIC_BING_VERIFICATION ? [{ name: 'msvalidate.01', content: process.env.NUXT_PUBLIC_BING_VERIFICATION }] : []),
      ],
      link: [
        { rel: 'icon', type: 'image/svg+xml', href: '/favicon.svg' },
        { rel: 'alternate icon', href: '/favicon.ico' },
        { rel: 'apple-touch-icon', href: '/apple-touch-icon.png' },
        // Map style, tiles, glyphs and sprites all come from here: open the connection early.
        { rel: 'preconnect', href: 'https://tiles.openfreemap.org', crossorigin: '' },
      ],
    },
  },

  // The browser's own view transition only. A Vue transition on top of it made every navigation
  // wait for the old page to fade out before the new one was even created. It belongs here and not
  // in `app`: only this one makes Nuxt load the plugin that runs them.
  experimental: { viewTransition: true },

  // Alias to use the siri service from root
  alias: {
    '@siri': '../siri',
  },

  ssr: true,

  // No prerendering. Every page here is driven by the live stop and line catalogue, and
  // prerendering baked whatever SIRI happened to be serving at build time into static files:
  // the sitemaps were written to .output/public/__sitemap__/*.xml with 12 URLs instead of ~390
  // because the build ran while SIRI was returning an empty catalogue, and they stayed that way
  // until the next deploy. Rendering per request costs little and is always current.
  nitro: {
    // Serve pre-compressed (brotli/gzip) JS and CSS: the map chunk alone is ~1 MB raw.
    compressPublicAssets: true,
  }
})
