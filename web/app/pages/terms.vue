<script setup lang="ts">
import { TERMS } from '~/utils/legalTexts'

definePageMeta({ layout: 'simple' })
</script>

<template>
  <LegalDocument :texts="TERMS" />
</template>
