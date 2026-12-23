import { defineNuxtPlugin } from '#app';
import { useAnalytics } from '../composables/useAnalytics';

export default defineNuxtPlugin((nuxtApp) => {
  const analytics = useAnalytics();

  // Directive to track clicks
  nuxtApp.vueApp.directive('track-click', {
    mounted(el, binding) {
      el._trackClickValue = binding.value;
      el._trackClickHandler = () => {
        const value = el._trackClickValue;
        if (typeof value === 'string') {
          analytics.trackClick(value);
        } else if (typeof value === 'object' && value !== null) {
          analytics.trackClick(value.id || 'unknown_element', value.data);
        }
      };
      el.addEventListener('click', el._trackClickHandler);
    },
    // What is sent follows what is shown (a favourite just added, another bus in the same row).
    updated(el, binding) {
      el._trackClickValue = binding.value;
    },
    unmounted(el) {
      if (el._trackClickHandler) {
        el.removeEventListener('click', el._trackClickHandler);
      }
    }
  });

  // Directive to track when an element becomes visible (data views)
  nuxtApp.vueApp.directive('track-view', {
    mounted(el, binding) {
      if (!import.meta.client || !window.IntersectionObserver) return;

      const observer = new IntersectionObserver((entries) => {
        entries.forEach((entry) => {
          // Half of it, or half of the screen: a list longer than two screens never shows half of itself.
          const screen = entry.rootBounds?.height ?? window.innerHeight;
          if (entry.isIntersecting && (entry.intersectionRatio >= 0.5 || entry.intersectionRect.height >= screen / 2)) {
            const value = binding.value;
            if (typeof value === 'string') {
              analytics.trackView(value);
            } else if (typeof value === 'object' && value !== null) {
              analytics.trackView(value.id || 'unknown_view', value.data);
            }
            // Disconnect after tracking the view once
            observer.disconnect();
          }
        });
      }, { threshold: Array.from({ length: 51 }, (_, i) => i / 100) });

      observer.observe(el);
      el._trackViewObserver = observer;
    },
    unmounted(el) {
      if (el._trackViewObserver) {
        el._trackViewObserver.disconnect();
      }
    }
  });
});
