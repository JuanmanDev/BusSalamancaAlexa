// Going to a stop: ask for its arrivals at once, while its page is still being put together.
export default defineNuxtPlugin(() => {
    useRouter().beforeEach((to, from) => {
        const id = /\/stop\/(\d{1,6})\/?$/.exec(to.path)?.[1]
        if (id && to.path !== from.path) useArrivalsStore().prefetch(id)
    })
})
