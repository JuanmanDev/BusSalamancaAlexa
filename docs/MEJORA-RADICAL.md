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
| 2. Mapa: encuadre y orden | pendiente |
| 3. Home móvil | pendiente |
| 4. Mismo mapa, capas | pendiente |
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
