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
| 5. Llegadas más reales | **cerrado** (el modelo funciona; con horas de datos iguala a SIRI, aún no lo mejora) |
| 6. Alexa+ | **cerrado** (en local; nada publicado en Amazon) |
| 7. Rendimiento y errores | **cerrado** (lo encontrado al construir y probar) |

Commits de la rama:

| Commit | Qué |
|---|---|
| `a4d1e72` | Trabajo de Alexa+ que había sin commit en el árbol, tal cual |
| `2bdbd5e` | Build: tsconfig de los `.vue` para oxc, y este plan |
| `732dcce` | Punto 1: nunca enseñar llegadas ni buses viejos como en directo |
| `e4ad9c5` | Punto 2: encuadre desde la ventana de la página, paradas siempre encima |
| `f2d2f43` | Punto 3: la home responde "cuándo llega mi bus" de un vistazo |
| `491f2e9` | Punto 4: un solo mapa vivo en todas partes, fuera de la ruta crítica |
| `c57c084` | Punto 5 (web): modelo de error de SIRI, calendario, cortes de tráfico |
| `c9f8c84` | Puntos 5 (voz) y 6: una llegada para skill, widget, Action API y MCP; Alexa+ endurecido |
| `16ac80a` | Punto 7: caché del service worker, campana, avisos del mapa |
| (último) | Este documento, READMEs y las comprobaciones headless en `web/tests/e2e/` |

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

### 5. Llegadas más reales — cerrado

**Una sola llegada.** `presentArrivals()` (`web/server/utils/stopArrivals.ts`) pasa cada llegada
de SIRI por `predict()` (`web/server/utils/arrivalModel.ts`). Es lo único que leen la página y el
API web (`/api/bus/stop/:id/arrivals`). La skill, el widget, `/api/action/stop/:n` y el MCP leen
ese mismo API a través de un cliente compartido (`sharedWebApi`, en
`src/services/ArrivalsService.ts`). Cuando la web no responde:
- la skill, la Action API y el widget van a SIRI directo (SOAP), y la respuesta sale como "aprox.";
- el MCP dice que el servicio no está disponible.

**Cómo aprende, sin inventar nada.**
- Cada lectura de una parada guarda lo que SIRI predijo para cada autobús. Cuando ese autobús
  llega, se conoce la hora real y cada predicción anterior deja un error (real − predicho). Se
  considera que llegó cuando SIRI lo da a ≤30 m o ya pasado (la distancia se vuelve negativa), o
  cuando desaparece de la lista justo cuando tocaba, con una lectura reciente y estando cerca.
- Los errores se agrupan de lo general a lo concreto: horizonte (0–2, 2–5, 5–10, 10–20, 20+ min),
  luego tipo de día, línea, sentido y franja horaria, y por último parada. Cada nivel con ≥5
  muestras aporta su mediana, encogida hacia la del nivel superior (peso 8). Así un puñado de
  muestras en una parada no manda sobre cientos en la línea.
- Límites: corrección máxima ±10 min, 28 días de retención, 160 muestras por grupo, nada a más de
  45 min vista.
- **Señal de hoy**: cuenta cuando, en la última hora, al menos 3 autobuses de la línea llegaron
  más tarde (o antes) de lo que el histórico ya esperaba. Esa deriva se suma escalada por el
  horizonte y encogida (n/(n+3)), con un máximo de ±5 min. Cada autobús cuenta una vez y nunca se
  mira el futuro.
- **Seguimiento.** Para aprender aunque nadie mire la parada cuando llega el bus, el servidor la
  relee una vez justo después de que un bus debiera llegar. Solo lo hace con paradas consultadas
  en los últimos 10 min, con un máximo de 40 pendientes; `ARRIVAL_FOLLOW_UP=0` lo apaga. También
  aprende de las paradas troncales que ya lee para situar los vehículos.
- **Persistencia**: `NUXT_DATA_DIR/arrival-model.json`, con escritura atómica cada 2 min y al
  apagar (plugin Nitro `close`). Las escrituras van en cola, para que dos no se pisen.

**Incertidumbre dicha, no escondida.**
- El modelo mira la dispersión (p10–p90) de los errores pasados en el grupo más concreto que tenga
  ≥12 muestras: desde 2 min dice "aprox."; desde 4 min da un rango ("5–9 min").
- Sin histórico, lo que está a ≥10 min se dice "aprox.". Un bus sin GPS (hora de horario) es
  siempre "aprox.".
- En voz se oye "llega en unos 12 minutos" o "llega en 5 a 9 minutos" (`src/utils/ArrivalSpeech.ts`).

**Calendario** (`web/server/utils/serviceCalendar.ts`): laborable, sábado y domingo/festivo. Usa
una tabla estática 2026–2027 de festivos nacionales, de Castilla y León y locales de Salamanca, y
calcula la Semana Santa. En 2026, Todos los Santos y la Constitución pasan al lunes (2 nov y 7 dic).
Los festivos locales de 2027 (12 jun y 8 sep) están marcados `verified: false` porque el
Ayuntamiento aún no los ha publicado. Fuentes:
- [Decreto 7/2026 (CyL 2027)](https://vlex.es/vid/decreto-7-2026-26-1115454523)
- [Diario de León, calendario 2027](https://www.diariodeleon.es/economia/260326/2079973/calendario-laboral-2027-castilla-leon-conocen-12-dias-festivos.html)
- [Diario de León, traslados de 2026](https://www.diariodeleon.es/leon/250529/2049544/castilla-leon-consejo-calendario-laboral-2026-pasa-lunes-2-noviembre-santos-7-diciembre-constitucion.html)
- [Artículo 14, calendario 2026](https://www.articulo14.es/espana-por-la-igualdad/castilla-y-leon/calendario-laboral-de-castilla-y-leon-en-2026-5-puentes-y-14-festivos-20250926.html)
- [Cuestiones Laborales, Salamanca 2027](https://www.cuestioneslaborales.es/calendario-laboral/2027/castilla-y-leon/salamanca/)

**Saturación y eventos.** Busqué una fuente usable sin clave nueva y no hay ninguna para Salamanca:
- el catálogo de datos abiertos del Ayuntamiento no da resultados para tráfico en tiempo real,
  agenda ni eventos;
- el conjunto de "observaciones de tráfico en tiempo real" de datos.gob.es es de otro municipio
  (código l01150780).

No se inventa ningún dato. Lo que sí existe son los **cortes de tráfico** del Ayuntamiento
([conjunto](https://opendata.aytosalamanca.es/datosabiertos/catalogo/dataset/mapa-cortes-trafico),
GeoJSON abierto que se actualiza a diario). Está conectado como primer `ContextSignalProvider`:
- Un corte cuenta para una línea si el corte está activo hoy y va a lo largo de su recorrido: ≥40 %
  de la calle cortada a ≤30 m del trazado entre sus paradas.
- Las llegadas de esa línea salen "aprox." con el aviso "Corte de tráfico en X hasta el D: puede
  haber desvíos". En la web va en los 13 idiomas, con un icono en la fila; la voz y el MCP lo dicen
  al final.
- **No mueve el minuto**: no hay datos de cuánto retrasa un corte.

Otras fuentes se enchufan con `registerContextSignalProvider` (`contextSignals.ts`).
`TRAFFIC_CLOSURES=0` lo apaga. `GET /api/bus/prediction-stats` enseña:
- lo aprendido: muestras, error de SIRI frente al del modelo, deriva de hoy;
- el tipo de día;
- los cortes que se aplican hoy.

**Cómo se comprobó.**
- 42 tests unitarios en `web/` (`npm test`):
  - modelo, 19: detección de llegada, encogimiento, rango, señal de hoy, persistencia;
  - calendario, 5;
  - cortes, 6: paralela, perpendicular, sentido;
  - cámara, 12.
- **Datos reales.** El sábado 19-12-2026 de 15:40 a 16:05, en local: 74 lecturas de 8 paradas más
  las troncales, que dieron 112 muestras de error (cada predicción de SIRI frente a la llegada
  real). En evaluación prequential (cada predicción se
  puntúa antes de aprender de ella) el error medio absoluto fue de 63 s para SIRI y 64 s para el
  modelo, con un rango que acierta el 71 %. Más tarde, con 131 predicciones: 60 s frente a 60 s y
  75 %. **Lectura honesta**: con horas de historia el modelo iguala a SIRI y aún no lo mejora.
  Necesita días, y de distintos tipos, para que los grupos concretos tengan muestras.
- Lo que ya enseña ese primer día, el error de SIRI según lo lejos que esté el bus:

  | horizonte | n | error medio | mediana | error medio absoluto |
  |---|---|---|---|---|
  | 0–2 min | 31 | +11 s | +13 s | 27 s |
  | 2–5 min | 30 | −5 s | +0,5 s | 31 s |
  | 5–10 min | 25 | +22 s | −18 s | 104 s |
  | 10–20 min | 19 | +40 s | +8 s | 124 s |

  SIRI acierta ±30 s a menos de 5 min y falla unos 2 min entre 5 y 20. Justo ahí la app dice ahora
  "aprox." o un rango.
- Tras un reinicio el modelo se recarga del disco (117 muestras). Con SIGTERM el fichero se
  escribe en el mismo segundo.
- **Cortes con datos del día**: C/ Carolina Coronado toca las líneas 1, 11 y 92; las calles
  residenciales (Diego Losada, Guzmán de Alfarache, Regato del Anís) no tocan ninguna. En
  `/stop/10` se ve el aviso y las filas de la 1 y la 11 llevan el icono (`p7-checks.mjs`).
- **Misma llegada en todas partes**: los tests de la skill y del HTTP comprueban que voz, Action
  API y MCP dicen los minutos y rangos del API web. En vivo, `/api/action/stop/41` leyendo la web
  local dijo: "Línea 9 llega en unos 8 minutos. Línea 13 llega en 11 a 16 minutos."

### 6. Alexa+ — cerrado (nada publicado en Amazon)

Qué cambió:
- **Una fuente para la voz.** `ArrivalsService` (skill y Action API) pide primero a la web y, si
  falla, va a SIRI directo con lo que quede de 6,5 s (Alexa corta a los 8 s). El widget y el MCP
  leen el mismo cliente web (`sharedWebApi`). Eso supone un catálogo de paradas compartido,
  peticiones simultáneas agrupadas en una y el catálogo precargado al arrancar. El MCP no tiene
  reserva: tras 4 s sin web dice que el servicio no está disponible.
- **Frases.** "Línea 4 llega en 3 minutos", "llega en unos 12 minutos", "llega en 5 a 9 minutos",
  "está llegando". Como mucho 4 buses en voz; el corte de tráfico, al final.
- **Número de parada.** Se entiende en cifras, en palabras ("ciento noventa y nueve"), dígito a
  dígito ("uno nueve nueve", "1 9 9", "1, 9, 9") y con relleno ("la parada número 199 por favor").
  "La 199 a las 8" sigue siendo la 199.
- **Parada que no existe**: "No encuentro la parada N…". Antes decía "no hay autobuses". Con SIRI
  caído se dice que el servicio no está disponible, nunca "no hay autobuses".
- **Intents que Alexa+ se inventa**: ya caían en la ayuda. Ahora, si traen un número de parada en
  cualquier slot, se responde esa parada. CanFulfill sigue diciendo YES con los slots de más que
  mete Alexa+ (ciudad, hora) y nunca llama a los servicios.
- **MCP.**
  - El primer bloque es exactamente el resumen corto, sin flechas ni símbolos; el detalle solo
    aparece con más de 3 buses.
  - Busca la parada por nombre de calle y pregunta cuál si hay varias.
  - Sus instrucciones piden repetir "unos 12" o "5 a 9" tal cual.
  - El esquema de salida lleva `minutesLow`, `minutesHigh`, `approximate` y `closures`.
- **Estructura.**
  - `src/app.ts` monta Express sin efectos al importar; `src/server.ts` solo arranca y apaga.
  - `createSkill(storage)` recibe el almacenamiento.
  - `MemoryStorage` (`STORAGE=memory`) existe, y sqlite3 solo se carga si se usa. Así los tests no
    necesitan el módulo nativo, que no se compila con `ignore-scripts`.
- **BusService** usa `ExpectedArrivalTime` o, si falta, `AimedArrivalTime`, y resta horas teniendo
  en cuenta la zona horaria.

Cómo se comprobó:
- `npm test` en la raíz pasa 92 tests en proceso, con una web y un SIRI falsos en puertos locales,
  sin red ni credenciales:
  - skill, 31: arranque, intents con cifras, palabras y dígitos, intents de Alexa+, CanFulfill;
  - MCP, 18;
  - HTTP, 11: endpoint Alexa y `/alexa`, sobre de más de 100 KB aceptado, más de 2 MB → 413, Action
    API con 404 y 503, MCP Streamable HTTP sin estado;
  - parser, 25;
  - frases, 7.
- `npx tsc --noEmit` sale limpio.
- Contra un servidor local (`STORAGE=memory`, leyendo la web local), `npm run test:local` pasa 15/15.
- Nada publicado en la consola de Amazon y ningún `ask smapi`.

### 7. Rendimiento general y errores — cerrado (lo encontrado)

Errores reales que salieron al construir y probar:

- **Build**: oxc no encontraba el tsconfig de los `.vue` dentro de `web/` (`2bdbd5e`).
- **PWA**: el service worker no guardaba nada en caché durante el uso. Fallaban dos cosas:
  1. Las reglas eran RegExp del tipo `^\/api…`, que Workbox compara con la URL completa: nunca
     coincidían. Además apuntaban a openstreetmap.org, y las teselas vienen de openfreemap.
  2. La ruta de navegación por defecto (`createHandlerBoundToURL('/')`) lanzaba
     `non-precached-url` al arrancar el worker (con SSR, "/" no está precacheado). Eso cortaba el
     registro de todas las rutas que venían detrás.

  Ahora:
  - catálogo de paradas y líneas: `StaleWhileRevalidate`;
  - estilo del mapa: `StaleWhileRevalidate`;
  - teselas, fuentes y sprites: `CacheFirst` (1500 entradas, 30 días);
  - llegadas y posiciones: nunca en caché.

  En headless, al volver a la página las 6 teselas pedidas salieron del service worker (6/6).
- **Campana de aviso de llegada**: identificaba el bus por su hora exacta. Cuando SIRI movía la
  hora en el siguiente sondeo, la campana se apagaba y otro toque creaba un segundo aviso del mismo
  bus. Ahora lo identifica por vehículo y, si no lo hay, por hora ±4 min. Además cada lista de
  llegadas registraba sus propios oyentes globales, duplicados; ahora solo escuchan los layouts.
  Comprobado moviendo SIRI 50 s entre sondeos: la campana sigue encendida y un toque la apaga.
- **Modelo de llegadas**: se guarda al apagar, y las escrituras van en cola.
- **Skill**: usa una sola conexión SQLite compartida. El catálogo agrupa las peticiones
  simultáneas; antes, N peticiones a la vez eran N descargas.
- **Mapa**: los iconos de puntos de interés que faltan en el estilo base se atienden desde que se
  crea el mapa. Antes se atendían desde `load` y salían 14 avisos por carga.
- **Traducciones**: claves nuevas traducidas de verdad en los 13 idiomas; los 13 tienen las mismas
  219 claves.

**No tocado a propósito.** El aviso de consola "Expected value to be of type number, but found
null instead" (3 por carga) viene de los filtros `rank` del estilo de openfreemap: sale también con
todas nuestras capas quitadas. Quitarlo obligaría a descargar y reescribir el estilo nosotros, o a
reprocesar todas las teselas tras cargar, y eso cuesta más que el aviso.

**Regresión de 1–4 con todo junto**, sobre el build final: p1 9/9 y 5/5, p2 17/17, p3 10/10,
p4 11/11, p7 12/12. Los scripts están en `web/tests/e2e/`, con un README para repetirlos.

## Qué queda fuera

- **Saturación y eventos**: no hay fuente abierta usable para Salamanca. La interfaz está lista y
  no se inventa nada.
- **El modelo aún no mejora a SIRI**: hoy lo iguala. Conviene revisar `/api/bus/prediction-stats`
  (`evaluation.siriMeanAbsErrorS` frente a `modelMeanAbsErrorS`) tras una o dos semanas en
  producción. Si no baja, el modelo se limita a decir "aprox." y rangos, que ya es honesto.
- **Los cortes no mueven el minuto.** El cruce calle-recorrido es geométrico, contra el trazado
  entre paradas y no contra la calle exacta por la que va el bus: puede haber algún falso positivo
  o negativo.
- **Festivos locales de Salamanca de 2027**: pendientes de verificar.
- **Registro del add-on MCP en Alexa+ y recertificación de la skill**: solo los puede hacer el
  dueño (ALEXA_PLUS.md §4–5).
- **Pruebas headless**: no van en `npm test` porque necesitan servidor, navegador y buses en la
  calle.
- **Aviso de consola del estilo base**: ver el punto 7.

## Cómo arrancar en local

Web:

```bash
cd web
npm ci
npm test                       # 42 tests unitarios
npm run dev                    # http://localhost:3000, o en producción:
npm run build && PORT=3000 NUXT_DATA_DIR=./data node .output/server/index.mjs
```

Skill y MCP:

```bash
npm ci
npm test                       # 92 tests en proceso, sin servidor ni credenciales
STORAGE=memory VERIFY_SIGNATURE=false PORT=3001 WEB_API_URL=http://localhost:3000 npm run dev
TEST_URL=http://localhost:3001/ npm run test:local   # 15 casos contra ese servidor
```

## Riesgos antes de desplegar

- **Desplegar es fusionar.** Watchtower trae `:latest` solo: fusionar en `main` despliega en minutos
  (DEPLOY.md).
- **Volumen `/data` de la web.** Ahora guarda también `arrival-model.json`. Sin volumen, el modelo
  empieza de cero en cada despliegue. En el compose actual ya está montado.
- **La skill depende de la web.** Hay que poner `WEB_API_URL=http://web:3000` en el servicio
  `alexa`; si no, lee la web pública, que funciona pero da una vuelta por Traefik. Si la web cae,
  la skill va a SIRI directo con el tiempo que quede: más lento y sin corrección.
- **Más carga a SIRI.** Las relecturas de seguimiento suben algo las peticiones a SIRI (como mucho
  40 pendientes, y solo para paradas consultadas en los últimos 10 min). `ARRIVAL_FOLLOW_UP=0` las
  apaga.
- **Cortes de tráfico.** El servidor pide cada hora el GeoJSON al portal del Ayuntamiento. Si falla,
  se queda con la última lista buena. `TRAFFIC_CLOSURES=0` lo apaga.
- **Caché del service worker.** Las teselas ocupan hasta 1500 entradas en el móvil; se purgan si
  falta espacio. Los usuarios con el worker antiguo pasan al nuevo solos (`autoUpdate`).
- **Compresión.** `nitro.compressPublicAssets` sirve brotli/gzip precomprimidos. Si Traefik también
  comprime, no pasa nada, pero esa parte de la mejora no se notará.
- **Mapa diferido.** El mapa se carga después de la primera pintura, a propósito. Conviene revisar
  en un móvil real que el hueco del mapa no salte.
- **sqlite3.** La imagen Docker de la skill sigue necesitando el módulo nativo compilado, igual que
  antes. `STORAGE=memory` es solo para local y tests.
- **Copia principal del repo.** El trabajo de Alexa+ que había sin commit está en el primer commit
  de la rama (`a4d1e72`) y también sigue sin commit en la copia principal. Antes de cambiar a esta
  rama allí hay que descartar esa copia (`git checkout -- ALEXA_PLUS.md README.md src/handlers/index.ts src/mcp/server.ts`)
  y quitar el worktree (`git worktree remove .claude/worktrees/mejora-radical`).
