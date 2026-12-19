# Mejora radical — plan y estado

Rama: `mejora-radical` (local, sin push). Base: `f976da5` + el trabajo de Alexa+ que había sin
commit en el árbol, guardado tal cual en el primer commit de la rama (`a4d1e72`).

Este documento se escribió antes de tocar código y se va actualizando punto a punto. Cada punto
se cierra (código + comprobación) antes de abrir el siguiente.

## Lo que encontré al leer el código

- **Build de la web rojo en un checkout limpio.** `nuxt build` falla con
  `TSCONFIG_ERROR Failed to load tsconfig '@tsconfig/node22/tsconfig.json'`. Oxc (Vite 8) busca el
  tsconfig de cada `.vue`; los `include` que genera Nuxt (`../**/*`) solo casan con `.ts`, así que
  sube de directorio hasta el `tsconfig.json` de la raíz (el de la skill), cuyo `extends` solo
  resuelve si se instalaron las dependencias de la raíz. En Docker no pasa porque ese fichero no
  se copia. Comprobado con un script mínimo sobre `rolldown/utils`.
- **Datos viejos.** `minutesRemaining` se calcula en el servidor en el momento de la consulta y la
  pantalla lo pinta tal cual hasta la siguiente consulta. Los intervalos siguen vivos en segundo
  plano y no hay ningún manejador de `visibilitychange`/`pageshow`/`focus`. La tarjeta de parada del
  mapa (`BaseMap.vue`) pide llegadas una vez y no las refresca nunca.
- **Carrera al pedir llegadas.** `fetchArrivalsForStop` no comprueba que la respuesta sea de la
  parada actual: una respuesta lenta de la parada anterior puede pisar la nueva.
- **Encuadre.** El "arreglo" de `BaseMap.vue` calcula la cámara con `padding = deseado − actual`
  y luego hace `flyTo` con el padding deseado. El zoom sale bien, pero el centro queda desplazado
  la mitad de esa diferencia, porque `cameraForBounds` ya desplaza el centro por el padding de la
  opción y `flyTo` lo vuelve a desplazar al aplicar el padding nuevo. Además: si el padding no
  cabe se pone a 0 (encuadre a pantalla completa detrás de los paneles), y si el mapa mide 0 al
  primer intento el encuadre se pierde.
- **Orden de capas.** Paradas y autobuses son marcadores DOM; los autobuses se montan después, así
  que tapan las paradas.
- **Rendimiento del mapa.** ~390 `StopMarker` + ~60 `VehicleMarker` como componentes Vue, cada
  autobús con su propio bucle `requestAnimationFrame`, y un `useNow` de 1 s que re-renderiza todos
  los autobuses cada segundo.
- **Catálogo pedido una y otra vez.** Cada cambio de contexto del mapa vuelve a descargar
  `/api/bus/stops`; `useBusStops` además lo refresca entero nada más hidratar.
- **Cuatro estimaciones distintas.** La web usa la API JSON con interpolación en servidor y otra
  distinta en el cliente; la skill clásica y `/api/action` llaman a SIRI SOAP directamente y usan
  la hora *programada* (`AimedArrivalTime`), no la prevista; MCP y widget usan la API de la web.
- **Skill.** Un número de parada que no existe acaba en "el servicio no responde". "uno nueve
  nueve" se interpreta como 19. Los tests (`test:local`) exigen un servidor levantado y SIRI real.
- 4 claves de traducción faltan en 11 de los 13 idiomas (`route.instruction_*`,
  `route_results.from`, `route_results.to_stop`).

## Plan

### 1. Datos viejos al volver
- Plugin cliente que escucha `visibilitychange`, `pageshow` (también `persisted`/bfcache), `focus`
  y `online`, agrupa los avisos que llegan juntos y emite un único "resume" con el tiempo oculto.
- Store de llegadas por parada (Pinia) con suscripciones: guarda `observedAt` (cuándo se vio el
  dato en SIRI), número de petición para descartar respuestas fuera de orden, pausa el sondeo con
  la pestaña oculta y al volver invalida todo y pide de nuevo.
- Los minutos se recalculan cada segundo desde la hora prevista y la hora del servidor (cabecera
  `Date`), no se pinta el número congelado. Dato con edad: se dice ("hace 2 min"); dato demasiado
  viejo: se descarta y se muestra "actualizando".
- Vehículos: mismo tratamiento; al volver no se pintan posiciones viejas como si fueran en vivo.

### 2. Mapa: encuadre y orden
- Módulo puro `utils/mapCamera.ts`: zoom y centro calculados a mano (Mercator, rumbo, todos los
  puntos), independientes del padding persistente de MapLibre. El centro se coloca con `padding`
  y el zoom se calcula para la ventana del mapa. Padding que no cabe se recorta proporcionalmente.
- La intención de encuadre (puntos, tipo, zoom) se guarda; si el mapa mide 0 se aplaza; al rotar,
  abrir un panel o volver a la pestaña se vuelve a aplicar, salvo que la persona haya movido el
  mapa desde el último encuadre.
- Paradas siempre por encima de los autobuses.
- Comprobación: tests del módulo + Chromium headless sobre la app real midiendo con
  `map.project()` que todos los puntos caen dentro de la ventana y que el orden de capas es el
  correcto, en tamaño móvil y escritorio, tras rotar, tras abrir panel y con contenedor 0.

### 3. Pantalla principal en el móvil
- Orden: favoritas (con próximas llegadas en la propia tarjeta) → cercanas (con llegadas) → mapa →
  recientes, líneas favoritas, accesos rápidos. La búsqueda sigue en la cabecera.
- Llegadas visibles sin tocar nada; un toque lleva a la ficha.

### 4. El mismo mapa en todas partes
- Paradas, autobuses, usuario y líneas pasan a capas de MapLibre (GeoJSON + iconos generados en
  canvas). Sin marcadores DOM para cientos de elementos. Selección y estados por datos.
- Orden de capas fijo: líneas < autobuses < usuario < paradas.
- La ventana del mapa sigue al scroll (el centro se recoloca con padding), así que el mapa puede ir
  en mitad de la página en el móvil.
- Catálogo de paradas cargado una vez y compartido; geometrías en `requestIdleCallback`.

### 5. Llegadas más reales
- Una sola función en el servidor (`server/utils/arrivalModel.ts`) que produce la llegada que
  enseñan web, API, skill, MCP y widget. La skill y `/api/action` dejan de llamar a SIRI por su
  cuenta.
- Histórico propio: cada predicción de SIRI se sigue hasta que el autobús desaparece de la parada;
  la hora real se acota entre la última vez visto y la primera ausencia. El error se guarda por
  línea, parada, sentido, tipo de día, hora y horizonte, con retroceso jerárquico cuando hay pocos
  datos y persistencia en disco (`NUXT_DATA_DIR`).
- Calendario estático: laborable, sábado, domingo y festivos (nacionales, Castilla y León y
  Salamanca) con fuentes citadas.
- Saturación/eventos: interfaz `ContextSignalProvider` vacía por defecto si no hay fuente usable
  sin clave. Sí se usa una señal real propia: el retraso medido en la última hora en la misma línea.
- Incertidumbre alta → rango o "aprox.", en la web y en voz.

### 6. Alexa+
- Terminar el MCP del árbol: respuestas cortas en español hablado, número en cifras o palabras
  (también dígito a dígito), parada inexistente bien explicada, timeouts cortos.
- Skill clásica: misma fuente de llegadas, intents extra de Alexa+, peticiones de sistema sin voz.
- Tests en proceso (sin servidor externo ni credenciales): skill, CanFulfill, MCP y el endpoint HTTP.

### 7. Rendimiento y errores
- Arreglo del build, splash que retrasa el contenido, peticiones duplicadas, mapa a tamaño 0,
  estados vacíos, claves de traducción que faltan.

## Estado

| Punto | Estado |
|---|---|
| 1. Datos viejos | **cerrado** |
| 2. Mapa: encuadre y orden | **cerrado** |
| 3. Home móvil | **cerrado** |
| 4. Mismo mapa, capas | **cerrado** |
| 5. Llegadas más reales | pendiente |
| 6. Alexa+ | pendiente |
| 7. Rendimiento y errores | pendiente |

## Resultado

### 1. Datos viejos al volver — cerrado

Qué cambió:
- `composables/useAppLifecycle.ts` (+ `plugins/lifecycle.client.ts`): escucha `visibilitychange`,
  `pageshow` con `persisted` (bfcache), `focus`/`blur`, `online`, `freeze`/`resume` (Page Lifecycle
  de Chrome/Android) y un latido que detecta que los temporizadores estuvieron parados. Los agrupa
  en un único "resume" con el tiempo fuera. Da además un reloj único (`now`, 1 s) que se para con
  la página oculta.
- `server/utils/stopArrivals.ts`: una sola función de llegadas por parada para todas las rutas
  (caché de 8 s compartida, peticiones en vuelo compartidas, respaldo de como mucho 5 min si SIRI
  falla) con `observedAt` = cuándo se leyó de SIRI. `presentArrivals()` recalcula los minutos en
  el momento de responder y quita los autobuses que ya pasaron.
- `GET /api/bus/arrivals?stops=41,103`: llegadas de varias paradas en una petición, cada una con
  su `observedAt` (o su error), y `serverTime` para corregir el reloj del móvil. La ruta de una
  parada sigue igual (array) y añade `X-Observed-At`. Llegadas y posiciones van con `no-store`.
- `stores/arrivals.ts`: un sondeo para todas las paradas en pantalla (12 s, solo con la página
  visible), número de petición para descartar respuestas fuera de orden, `AbortController` para
  tirar lo que estaba en vuelo al volver, y petición inmediata en cada "resume".
- `utils/liveArrivals.ts`: los minutos se calculan cada segundo desde la hora prevista y la hora del
  servidor; no se guarda ningún "faltan N min". Edad < 45 s: "En directo". 45 s – 3 min: se
  muestra con "Actualizado hace X" en ámbar y los números atenuados. ≥ 3 min: no se muestran
  minutos; se dice "No hay datos recientes de esta parada" con botón de reintentar.
- Se quitó del store del mapa la mezcla de llegadas en el cliente que restaba minutos a datos viejos
  y los mostraba como estimación, y el intervalo de 10 s que seguía vivo en segundo plano.
- Posiciones de autobuses: sondeo de 3 s que se para con la página oculta y pide al volver;
  respuestas fuera de orden descartadas; si la última posición buena tiene más de 30 s no se
  dibuja ningún autobús (antes, 10 minutos).
- La tarjeta de parada del mapa usa la misma suscripción en vivo (antes pedía una vez y no
  refrescaba nunca).
- Textos nuevos en los 13 idiomas: `arrivals.live`, `arrivals.updating`, `arrivals.updated_ago`,
  `arrivals.approx`, `arrivals.no_recent_data`. La edad se formatea con `Intl.RelativeTimeFormat`
  en el idioma de la página.

Cómo se comprobó (Chromium headless contra el build de producción, datos reales de SIRI):
- 9/9: carga en directo; con la página oculta no hay peticiones en 14 s; al volver
  (`visibilitychange`) hay petición en ~75 ms; igual con `pageshow persisted` y con
  `freeze`/`resume`; un dato de 2 min se muestra como "Actualizado hace 2 min" y nunca como
  "En directo"; uno de 4 min no enseña minutos; con SIRI caído se explica el fallo en vez de decir
  "no hay llegadas".
- 5/5 en el mapa: sondeo de posiciones solo con la página visible, petición inmediata al volver, y
  sin posiciones nuevas durante más de 30 s no queda ningún autobús dibujado.
- Límite: Chromium headless no congela una página visible por CDP, así que `freeze`/`resume` se
  probaron despachando los eventos, no con un Android real.

### 2. Mapa: encuadre y orden — cerrado

La causa del mal encuadre, leída en el código de MapLibre 5.24 (`cameraForBoxAndBearing`): el
zoom se calcula restando el padding persistente que dejó el movimiento anterior *más* el padding
pedido, y el centro se desplaza solo por el padding pedido. El "arreglo" anterior pedía la
diferencia de paddings: el zoom salía bien pero el centro quedaba corrido la mitad de esa
diferencia (225 px al pasar de la ficha en escritorio a pantalla completa, por ejemplo), y si un
`flyTo` seguía en vuelo leía un padding a medio animar.

Qué cambió:
- `utils/mapCamera.ts`: la cámara (centro, zoom y padding) se calcula a mano a partir de la
  ventana del mapa de la página, en Mercator, con rumbo, sin depender de lo que hizo el mapa antes.
  El padding nunca es negativo (MapLibre lanza "Invalid value for edge-insets") y, si no cabe, se
  reduce en proporción en vez de ponerse a 0. Con la ventana medio fuera de pantalla, el zoom se
  calcula para la ventana entera.
- `BaseMap.vue`: cada evento de posición es una *intención* ("encuadra esta parada / esta línea /
  al usuario con sus paradas cercanas") que se guarda. Se vuelve a aplicar al girar el móvil, al
  cambiar el tamaño, al abrir o cerrar la pantalla completa, al volver a la pestaña y cuando el
  contenedor medía 0 px la primera vez (queda pendiente hasta que mide algo). Si la persona ha
  movido el mapa con el dedo o con los botones, se respeta su vista y solo se recoloca el padding.
  Al hacer scroll, el centro sigue a la ventana. Margen de 28 px y una franja inferior de 44 px
  para que los botones de zoom y pantalla completa no tapen paradas.
- Se quitó el retraso de 800 ms de las peticiones de posición: las que llegan juntas se funden en
  la última.
- Home: encuadra al usuario junto con sus 4 paradas más cercanas (antes, solo al usuario a zoom 15).
- Paradas, autobuses, usuario y líneas pasan de marcadores DOM a capas de MapLibre
  (`utils/mapLayers.ts`, iconos dibujados en canvas con los mismos colores y forma). Orden fijo de
  abajo arriba: líneas, halo de buses, buses, **paradas**, usuario. Un autobús ya no puede tapar
  una parada. Al tocar, gana el elemento más cercano al dedo y, en empate, la parada.
- Se borraron `StopMarker.vue`, `VehicleMarker.vue`, `UserLocationMarker.vue`,
  `RouteLinesLayer.vue` y el generador SVG que ya no usaba nadie.

Cómo se comprobó:
- `web/tests/mapCamera.test.ts` (12 casos, `npm test` en `web/`): parada centrada, línea entera
  dentro y ajustada en móvil y escritorio, ventana parcial o totalmente fuera de pantalla, padding
  que no cabe, contenedor a 0, puntos inválidos, mapa girado 30/−45/90/180°.
- Chromium headless contra el build de producción, midiendo con `map.project()` dónde cae cada
  punto respecto a la ventana real de la página (17/17): parada centrada en móvil; tras girar a
  horizontal; al abrir y al cerrar pantalla completa; línea 12 (63 paradas) dentro y ajustada en
  móvil y escritorio tras haber estado en pantalla completa (el caso del fallo); al volver a la
  pestaña con otro tamaño; con el contenedor a 0 px en el primer intento; escritorio con panel
  lateral y tras redimensionar; home con usuario + paradas cercanas. Orden: en el estilo la capa
  de paradas va por encima de la de buses; con un bus colocado exactamente encima de la parada 41,
  `queryRenderedFeatures` devuelve primero la parada, la captura lo confirma, y tocar ahí abre la
  parada.

### 3. Pantalla principal del móvil — cerrado

Qué cambió (`pages/index.vue`, `components/HomeStopCard.vue`):
- Orden nuevo: **favoritas** (cada parada con sus próximas llegadas ya visibles, en directo),
  **cercanas** (las 4 más próximas en 500 m que no sean ya favoritas, con distancia y llegadas),
  la **búsqueda** (una barra que abre el buscador global con el cursor puesto), y después el mapa,
  los recientes y los accesos. En escritorio, lo mismo en la columna derecha con el mapa a la
  izquierda.
- Cero toques para ver las llegadas de tus paradas y de las cercanas; un toque en la tarjeta abre
  la ficha completa. Las líneas favoritas quedan como accesos compactos bajo las paradas.
- Todas las llegadas de la home se piden en una sola petición por lote (`/api/bus/arrivals`) y solo
  mientras la página está visible; hasta 8 favoritas y 4 cercanas en directo, el resto como enlace.
- La gran cabecera "Bus Salamanca" pasa a un `h1` solo para lectores de pantalla y buscadores (la
  barra superior ya lleva la marca). Arreglado de paso: el radio de "cercanas" era de 2000 km (la
  función recibe kilómetros) aunque el texto dice 500 m; el aviso "Ubicación lejana" estaba en
  español fijo en los 13 idiomas; el buscador global navegaba fuera del idioma elegido.
- La home vuelve a encuadrar al usuario con sus paradas cercanas cada vez que se entra (antes solo
  la primera vez; al volver se quedaba el encuadre de la página anterior).
- Textos nuevos en los 13 idiomas: pista para marcar favoritas y etiquetas del botón de favorito.

Cómo se comprobó (Chromium headless, 390×844, build de producción, datos reales):
favoritas primer bloque (y = 80 px); llegadas de la primera favorita visibles a los ~2,7 s sin
tocar nada; cercanas justo después y sin repetir favoritas; mapa y accesos detrás; llegadas solo
por lotes (`stops=41,103` y luego `stops=151,160,34,139` cuando llega la ubicación); la barra de
búsqueda abre el buscador con el foco en el campo; un toque en la tarjeta abre `/stop/41`;
primera visita sin favoritas ni ubicación: lo primero es "Activa tu ubicación". 10/10. Capturas
en claro, oscuro y escritorio revisadas a ojo.

### 4. El mismo mapa en todas partes, rápido — cerrado

Ya había un único mapa global (`layouts/default.vue`) detrás de las "ventanas" de cada página; lo
que lo hacía pesado eran ~400 marcadores DOM de Vue (349 paradas + ~50 buses) y que MapLibre
viajaba en el paquete de entrada. Qué cambió:
- Paradas, buses, usuario y líneas son capas de MapLibre (punto 2). HTML solo para la tarjeta de lo
  seleccionado.
- El componente del mapa se carga en diferido (`LazyBaseMap`): ~1 MB de JS fuera de la ruta
  crítica; Nuxt deja un `prefetch` para que se descargue en paralelo. `preconnect` al servidor de
  teselas.
- Activos estáticos precomprimidos (brotli/gzip, `nitro.compressPublicAssets`): el chunk del mapa
  baja de 1,07 MB a 231 KB transferidos.
- Animación de los buses: se escribía la capa a 30 fps; ahora unas ~1 escritura por píxel que se
  mueve el bus más rápido en pantalla (80–800 ms), nada mientras el mapa se arrastra, y los buses
  fuera de pantalla o que se mueven menos de un píxel se colocan sin animar. Además la lista de
  buses activos se recalculaba cada segundo (reloj de 1 s) y reescribía la capa sin posiciones
  nuevas: ahora conserva la misma lista mientras no cambie.
- El catálogo de paradas y líneas se pedía y se parseaba en cada cambio de página: en cliente se
  guarda 10 min y se comparte. Las geometrías de todas las líneas (1,35 MB de JSON, más el parseo
  desde localStorage) se precargaban al arrancar: ahora 8 s después, en tiempo ocioso, y nunca con
  ahorro de datos o 2G/3G (la ficha de línea pide la suya si hace falta). `shallowRef` para esas
  geometrías (miles de puntos que no necesitan proxies reactivos).

Cómo se comprobó. Antes = commit `732dcce` (punto 1 hecho, mapa aún con marcadores DOM), después =
esta rama; los dos construidos en producción y servidos en local con los mismos datos en vivo.
Chromium headless a 390×844, CPU ×4 y 4G rápida emuladas, visita sin caché, mediana de 3:

| | antes | después |
|---|---|---|
| `/stop/41` hidratada | 2641 ms | 988 ms |
| `/stop/41` llegadas en pantalla | 2964 ms | 1063 ms |
| `/stop/41` mapa con paradas pintado | 5676 ms | 5256 ms |
| `/map` hidratada | 2470 ms | 1017 ms |
| `/map` mapa con paradas pintado | 5043 ms | 4584 ms |
| nodos DOM (`/stop/41`) | 4290 | 397 |
| tareas largas al arrastrar 3 s (`/stop/41`) | 366 ms | 0 ms |
| hilo principal en 15 s de reposo con buses vivos (`/stop/41`) | 8840 ms | 2322 ms |

Matices honestos: parte de la mejora de carga es la compresión; si en producción ya hay un proxy
que comprime, esa parte no se notará (la del mapa diferido sí). Los fotogramas por segundo al
arrastrar salen más bajos en headless (63 → 40 en `/stop/41`) porque allí la GPU se emula en CPU y
los iconos pasan a dibujarse con WebGL; en un móvil real eso lo hace la GPU, y lo que bloqueaba el
dedo (las tareas largas) desaparece. El tiempo de script en reposo sube (281 → 1636 ms) aunque el
total del hilo principal baje un 74 %: ya no hay recálculo de estilos de 400 elementos, pero sí
mensajes con el worker del mapa.

Funcional (11/11, móvil): home, `/map`, `/stop/41` y `/line/4` usan la misma instancia de mapa
(marcada al cargar y comprobada en cada página), con las 349 paradas y los ~49 buses en vivo; la
ficha de línea resalta sus 48 paradas y solo sus buses; volver atrás reutiliza el mapa.
