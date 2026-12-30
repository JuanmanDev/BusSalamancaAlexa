<script setup lang="ts">
/** A piece of text to paste elsewhere, with its button to copy it. */
const props = defineProps<{ text: string, label: string, track: string }>()
const { t } = useI18n()

const state = ref<'' | 'copied' | 'failed'>('')
const message = ref('')
let last = ''
let timer: ReturnType<typeof setTimeout> | undefined
onBeforeUnmount(() => clearTimeout(timer))

async function copy() {
  // Refused by the browser, or not there at all outside https: said, not swallowed.
  const ok = await (async () => navigator.clipboard.writeText(props.text))().then(() => true, () => false)
  clearTimeout(timer)
  state.value = ok ? 'copied' : 'failed'
  // The same words twice in a row are not read aloud again: a space that is not heard tells them apart.
  const text = t(ok ? 'mcp.copied' : 'mcp.copy_failed')
  last = message.value = text === last ? `${text}\u00A0` : text
  timer = setTimeout(() => { state.value = ''; message.value = '' }, 2500)
}
</script>

<template>
  <div class="rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900">
    <div class="flex items-center justify-between gap-2 ps-4 pe-2 pt-2">
      <span class="text-xs font-medium text-gray-600 dark:text-gray-400 truncate">{{ label }}</span>
      <span class="flex items-center gap-2 shrink-0">
        <!-- Outside the button: a live region inside one is not read reliably. -->
        <span role="status" class="text-xs font-medium transition-opacity" :class="[message ? 'opacity-100' : 'opacity-0', state === 'failed' ? 'text-red-700 dark:text-red-400' : 'text-green-700 dark:text-green-400']">{{ message }}</span>
        <UButton
          type="button"
          size="sm"
          color="neutral"
          variant="outline"
          :icon="state === 'copied' ? 'i-lucide-check' : 'i-lucide-copy'"
          :aria-label="`${$t('mcp.copy')}: ${label}`"
          v-track-click="track"
          @click="copy"
        >
          {{ $t('mcp.copy') }}
        </UButton>
      </span>
    </div>
    <pre dir="ltr" tabindex="0" class="overflow-x-auto px-4 pb-4 pt-2 text-sm text-gray-900 dark:text-gray-100"><code>{{ text }}</code></pre>
  </div>
</template>
