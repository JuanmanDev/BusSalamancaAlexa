<script setup lang="ts">
import { PRIVACY } from '~/utils/legalTexts'

definePageMeta({ layout: 'simple' })
</script>

<template>
  <LegalDocument :texts="PRIVACY" />
</template>
