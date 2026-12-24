<script setup lang="ts">
/**
 * Shown where the map will be until it is drawn: some of the city's own lines, simplified, drawing
 * themselves. Rendered by the server and moved by CSS alone, so it is there from the first paint.
 */
const LINES = [
  { color: '#EC4899', d: 'M226 318L213 332L242 360L245 396L270 405L315 437L388 513L329 596L377 629L478 645L497 634L500 614L510 605L569 471L582 496L579 533L637 535L755 445L855 393L837 360L851 352L882 348L881 357L894 359L898 373L938 357L938 373L956 367' },
  { color: '#A855F7', d: 'M632 288L610 268L628 250L682 258L743 368L655 424L569 462L511 601L489 587L486 637L450 727L422 735L386 700L336 721L28 724L-115 713L-115 723' },
  { color: '#22C55E', d: 'M804 605L772 595L705 642L690 626L725 587L637 533L579 533L583 503L569 462L511 601L489 587L484 641L412 637L381 630L359 615L329 660L286 673L256 666L252 696L262 696L260 731L165 827L175 843L236 788L256 808L226 842' },
  { color: '#3B82F6', d: 'M358 301L375 307L388 222L447 220L449 261L503 265L511 321L502 386L638 426L652 459L682 459L693 492L639 533L579 533L556 621L538 660L482 646L452 724L407 736L402 823L500 823L510 833L536 808L569 831L535 863L567 925L571 957L615 954L619 1014L450 1035L460 1109L498 1101L499 1062' },
  { color: '#A855F7', d: 'M328 585L303 572L263 531L257 516L263 502L347 433L331 415L377 375L469 377L505 387L512 331L530 313L569 324L676 378L690 400L746 369L786 422L693 492L722 552L678 608' },
  { color: '#14B8A6', d: 'M543 197L529 255L559 248L583 253L525 314L511 318L506 380L484 435L371 530L332 589L296 566L252 520L235 696L262 696L260 731L161 831L143 815L152 805L114 772' },
  { color: '#EC4899', d: 'M953 368L938 373L938 389L917 395L908 410L866 416L869 443L742 459L667 459L646 443L646 426L569 462L501 429L478 437L371 530L328 591L356 621L322 663L314 732L280 728L255 758L271 763L245 797L256 808L249 817' },
  { color: '#22C55E', d: 'M317 240L320 296L363 343L396 364L385 374L374 373L386 380L433 471L479 438L505 434L549 449L570 467L537 537' },
  { color: '#A855F7', d: 'M113 566L127 560L123 550L162 529L209 478L226 520L258 527L285 454L379 374L436 474L484 437L506 434L549 449L573 471L583 507L563 598L536 662L525 711L523 769L535 805L510 833L531 853' },
  { color: '#F97316', d: 'M444 154L450 351L441 376L502 386L484 437L506 434L543 446L570 467L511 601L489 587L486 637L452 724L407 736L401 808L405 853L373 857L384 950' },
]
const STOPS = [[329, 596], [882, 348], [743, 368], [386, 700], [579, 533], [262, 696], [638, 426], [535, 863], [347, 433], [746, 369], [525, 314], [260, 731], [869, 443], [314, 732], [396, 364], [505, 434], [226, 520], [536, 662], [484, 437], [407, 736]]
</script>

<template>
  <div class="map-loader absolute inset-0 z-10 pointer-events-none bg-gray-50 dark:bg-gray-900" aria-hidden="true">
    <svg viewBox="0 0 1000 1000" preserveAspectRatio="xMidYMid slice" class="w-full h-full">
      <path v-for="(line, i) in LINES" :key="i" :d="line.d" :stroke="line.color" :style="{ animationDelay: `${i * 90}ms` }" pathLength="1" />
      <circle v-for="([x, y], i) in STOPS" :key="i" :cx="x" :cy="y" r="6" :stroke="LINES[i >> 1]!.color" :style="{ animationDelay: `${(i >> 1) * 90 + (i % 2 ? 900 : 300)}ms` }" />
    </svg>
  </div>
</template>

<style scoped>
path {
  fill: none;
  stroke-width: 5;
  stroke-linecap: round;
  stroke-linejoin: round;
  stroke-dasharray: 1 1.1;
  animation: map-loader-draw 3s cubic-bezier(0.4, 0, 0.2, 1) infinite backwards;
}

circle {
  fill: white;
  stroke-width: 3;
  transform-box: fill-box;
  transform-origin: center;
  animation: map-loader-stop 3s ease-out infinite backwards;
}

/* Drawn from one end, and then wiped away from the same one. */
@keyframes map-loader-draw {
  0% { stroke-dashoffset: 1.05; }
  50%, 65% { stroke-dashoffset: 0; }
  100% { stroke-dashoffset: -1.05; }
}

@keyframes map-loader-stop {
  0% { scale: 0; }
  10% { scale: 1.25; }
  15%, 50% { scale: 1; }
  60%, 100% { scale: 0; }
}

@media (prefers-reduced-motion: reduce) {
  path,
  circle {
    animation: none;
    opacity: 0.6;
  }
}
</style>
