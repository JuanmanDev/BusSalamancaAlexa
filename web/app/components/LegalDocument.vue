<script setup lang="ts">
import { withLinks, type LegalText } from '~/utils/legalTexts'

const props = defineProps<{ texts: Record<'es' | 'en', LegalText> }>()
const { locale } = useI18n()
const lang = computed(() => locale.value === 'es' ? 'es' : 'en')
const text = computed(() => props.texts[lang.value])

usePageSeo({ title: () => `${text.value.title} - Bus Salamanca`, description: () => text.value.description })
</script>

<template>
  <article :lang="lang" :dir="'ltr'" class="p-4 md:py-8 pb-32 space-y-8 text-gray-700 dark:text-gray-300 leading-relaxed">
    <header class="space-y-3">
      <h1 class="text-3xl font-bold text-gray-900 dark:text-white">{{ text.title }}</h1>
      <p class="text-sm text-gray-600 dark:text-gray-400">{{ text.updated }}</p>
      <p v-for="paragraph in text.intro" :key="paragraph">{{ paragraph }}</p>
    </header>
    <section v-for="section in text.sections" :key="section.title" class="space-y-3">
      <h2 class="text-xl font-semibold text-gray-900 dark:text-white">{{ section.title }}</h2>
      <ul v-if="section.items" class="list-disc ps-5 space-y-2">
        <li v-for="item in section.items" :key="item">{{ item }}</li>
      </ul>
      <p v-for="paragraph in section.paragraphs" :key="paragraph" class="break-words">
        <template v-for="(part, i) in withLinks(paragraph)" :key="i"><a v-if="part.href" :href="part.href" class="underline" rel="noopener">{{ part.text }}</a><template v-else>{{ part.text }}</template></template>
      </p>
    </section>
  </article>
</template>
