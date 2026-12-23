/** "2026-12-31" → "31 de diciembre", in the page's language. */
export function useFormatDay() {
  const { locale } = useI18n()
  const format = computed(() => new Intl.DateTimeFormat(locale.value, { day: 'numeric', month: 'long' }))
  return (day: string) => format.value.format(Date.parse(`${day}T12:00:00`))
}
