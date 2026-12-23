import type { MaybeRefOrGetter } from 'vue'

interface PageSeo {
    title: MaybeRefOrGetter<string>
    description: MaybeRefOrGetter<string>
    /** Path of the share picture (server/routes/og); the network map when left out. */
    image?: MaybeRefOrGetter<string>
    imageAlt?: MaybeRefOrGetter<string>
}

/** Title, description and share card of a page, always in step with each other. */
export function usePageSeo({ title, description, image, imageAlt }: PageSeo) {
    const siteUrl = (useRuntimeConfig().public.site as { url?: string } | undefined)?.url
        ?? 'https://bussalamanca.juanman.tech'
    const picture = () => `${siteUrl}${toValue(image) ?? '/og/home.jpg'}`
    useSeoMeta({
        title: () => toValue(title),
        description: () => toValue(description),
        ogTitle: () => toValue(title),
        ogDescription: () => toValue(description),
        ogImage: picture,
        ogImageAlt: () => toValue(imageAlt) ?? toValue(title),
        twitterTitle: () => toValue(title),
        twitterDescription: () => toValue(description),
        twitterImage: picture,
        twitterImageAlt: () => toValue(imageAlt) ?? toValue(title),
    })
}
