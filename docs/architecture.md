# Arquitectura

## Visión general

```
┌──────────────── PROCESO PADRE (index.js) ────────────────┐
│ config.js → CoreI → ForkManager                           │
│   · muestra el menú de vinculación si no hay sesión       │
│   · lanza src/core/main.js con --max-old-space-size=512       │
│   · si el hijo termina (cualquier motivo): espera 2 s     │
│     y lo vuelve a lanzar                                  │
└───────────────────────────┬──────────────────────────────┘
                            │ fork + IPC (JSON)
┌───────────────────────────▼──────────────────────────────┐
│ PROCESO HIJO (src/core/main.js)                               │
│  HyperDB ─ ModuleRegistry (chokidar) ─ MakeClient (Baileys)│
│                                                           │
│  messages.upsert → arma `m` → handlers por priority → plugin│
│  + gestor de sub-bots (workers, ver subbots.md)           │
└──────────────────────────────────────────────────────────┘
```

## Estructura de carpetas

```
Aethero/
├── index.js          Arranque: qué carpetas se registran como módulos
├── config.js         Configuración global
├── package.json      (incluye los alias "imports": #core/*, #lib/*, #handlers/*)
├── plugins/          Tus comandos (vacía en la rama framework)
├── src/              Código del framework
│   ├── core/         Motor: supervisor, conexión, módulos, sesión, sub-bots
│   ├── handlers/     Pipeline de mensajes (orden por priority)
│   └── library/      Extensiones del socket, builders, medios, scrapers
├── scripts/          postinstall (parche de Baileys) y migración de plugins
├── docs/             Documentación, assets/ y AUDIT.md
└── storage/          Sesión, base de datos y temporales (se crea sola, no se versiona)
```

Regla práctica: **lo que tú editas** (`config.js`, `plugins/`) está en la raíz; **lo que es del framework** vive en `src/`.

### Alias de importación para plugins ✅

Un plugin no debe depender de dónde esté el código del framework. `package.json` define:

| Alias | Carpeta |
|---|---|
| `#core/*` | `src/core/*` |
| `#lib/*` | `src/library/*` |
| `#handlers/*` | `src/handlers/*` |

```js
import { safeDownload } from '#core/library/safeUrl.js'
import { videoWebp } from '#lib/media/mediaConverter.js'
```

Si en el futuro se reorganiza `src/`, solo cambia `package.json`. Los plugins escritos con rutas relativas (`../../core/…`, `../../library/…`) se migran con `node scripts/migrate-plugin-imports.mjs` (admite `--dry`). Las rutas del sistema de archivos (`storage/temp`, `plugins`, `package.json`) siguen siendo relativas a la raíz del proyecto, así que no cambian.

## Los dos procesos

**Padre (`index.js` + `src/core/index.js`).** Solo supervisa: pregunta cómo vincular (si hace falta), lanza el hijo y lo relanza tras 2 segundos cuando termina. Recibe del hijo los eventos de conexión (`open`, `close`, `pairing`) y los imprime.

**Hijo (`src/core/main.js`).** Arranca la base de datos, el registro de módulos y el cliente de WhatsApp, y ejecuta el pipeline. Tiene un tope de heap de 512 MB (`--max-old-space-size=512`) ✅.

Consecuencia: un fallo grave en el hijo no tumba al supervisor. Pero ⚠️ el padre relanza **sin límite ni espera creciente**: un error que ocurra siempre al arrancar produce un bucle de reinicios cada 2 s.

## Conexión y reconexión

`src/core/library/waClient.js` clasifica cada cierre de conexión por su `statusCode`:

| Grupo | Códigos de Baileys | Qué ocurre |
|---|---|---|
| Reintentable | `restartRequired`, `connectionLost`, `connectionClosed` (428), `unavailableService`, `timedOut` | Emite `restart`; `main.js` llama a `mainBot.restart()` (espera 2 s y reconecta con la sesión guardada, con las mismas opciones de conexión `connOptions`). |
| Sesión terminada | `loggedOut`, `badSession`, `multideviceMismatch`, `forbidden` | Cierra el socket y **borra `storage/creds`**. Hay que vincular de nuevo. |
| Reemplazada | `connectionReplaced` | Cierra el socket sin borrar credenciales (otra instancia usa la sesión). |
| Otro | cualquier otro código | Emite `error`; si es 428 se reconecta igual que en el primer grupo. |

**Errores no controlados** ✅ (`src/core/main.js`):

| Situación | Qué ocurre |
|---|---|
| `unhandledRejection` | Se registra (`[unhandledRejection]`) y el proceso **sigue**. Ya no termina el hijo. |
| `uncaughtException` | Se registra y el hijo termina con `process.exit(1)`; el padre lo relanza. |
| El pipeline lanza un error con `statusCode 774` o `output.statusCode 428` | `main.js` registra `conexion perdida (428/774)` y llama a `process.exit(1)` (antes lanzaba `Error('Tumba la casa mami')`). El padre relanza el hijo. |
| Cualquier otro error del pipeline | Se registra (`main.js …`) y se pasa al siguiente mensaje. |

## Cachés y protecciones del núcleo ✅

Piezas pequeñas de `src/core/library/` que evitan trabajo repetido o bucles:

| Archivo | Qué hace |
|---|---|
| `groupCache.js` | `GroupCache`: caché de metadatos de grupo por socket. **Fresca 5 min**, **utilizable hasta 15 min** (pasado ese tiempo se descarta), máx. 500 grupos, y las cargas simultáneas del mismo grupo se unifican. `waClient.js` la entrega a Baileys como `cachedGroupMetadata` (solo datos frescos), para que enviar a un grupo no consulte a WhatsApp cada vez. |
| `ownEcho.js` | Recuerda 5 min (máx. 5000) los IDs de mensajes que envió el propio bot (`markSent`). `isOwnEcho(id)` permite ignorar su eco; `isStale(timestamp, 120)` descarta mensajes atrasados. Los usan el pipeline principal y el de sub-bots. |
| `safeUrl.js` | Descargas seguras (`assertPublicUrl`, `safeDownload`, `isPrivateIp`): solo `http(s)`, sin credenciales en la URL, rechaza `localhost`, redes privadas, CGNAT, link-local y metadatos cloud, **también tras resolver DNS y en cada redirección** (máx. 3), con tope de tamaño (25 MB) y de tiempo (20 s). Úsalo en tus plugins para URLs que escribe el usuario (evita SSRF); el framework no lo llama por sí mismo. |
| `pairing.js` | Código de 8 dígitos robusto. Ver [Vinculación](pairing.md). |
| `subbotManager.js` | `Manager` de `baileys-ipc` + pipeline de sub-bots. Ver [Sub-bots](subbots.md). |

La versión de WhatsApp Web que usa el socket se resuelve al arrancar con `fetchLatestWaWebVersion()`; si falla, se usa `fetchLatestBaileysVersion()`.

## Registro de módulos y hot-reload

`ModuleRegistry` (`src/core/library/modules.js`) vigila con `chokidar` las carpetas de `MODULEREGISTRY` ✅:

1. Un archivo nuevo o modificado se re-importa con `import(url + '?update=' + Date.now())` tras un debounce de 300 ms.
2. Si su nombre termina con el sufijo de la carpeta (`.plugin.js`, `.handler.js`…), se registra como módulo: se le aplican los valores por defecto y se guarda en memoria.
3. Si se borra, se elimina del registro.

Los plugins y handlers se **consultan en cada mensaje**, por lo que una recarga se nota de inmediato.

### Límites del hot-reload

- ⚠️ **Memoria.** Node no libera los módulos ESM cargados con URLs distintas: cada recarga deja la versión anterior en memoria hasta que el proceso termina. Con muchas ediciones en una sesión larga conviene reiniciar.
- ⚠️ **Dependencias.** Solo se recarga el archivo que cambió; los módulos que ese archivo importa (`import x from '../library/...'`) siguen en caché.
- ⚠️ **Extensiones del socket y builders.** `src/library/socket.extensions.js` se aplica una vez, al abrir la conexión, e importa los builders de forma estática. Editarlos **no tiene efecto hasta reiniciar el bot**.
- Los scrapers (`scrapers.file(...)`/`scrapers.import(...)`) y los plugins sí reflejan los cambios al instante.

## Pipeline de mensajes

El bot principal (`src/core/main.js`) y los sub-bots (`src/core/library/subbotManager.js`) comparten el mismo núcleo, `src/core/library/pipeline.js` ✅. Para cada mensaje entrante:

1. `shouldIgnore(raw, tipo)` descarta el eco de mensajes propios (`ownEcho`) y los atrasados de tipo `append`.
2. `buildMessage(raw, { sock, loadQuoted })` resuelve los envoltorios (`viewOnce`, `ephemeral`, `edited`…) y construye `m` (`key`, `message`, `type`, `category`, `contextInfo`…). Si el mensaje cita otro, arma `m.quoted`; con `loadQuoted` lo completa desde el historial. El bot principal pasa `loadQuoted` (si `saveHistory` está activo); los sub-bots no.
3. `sortHandlers(handlers)` ordena por `priority` ascendente (sin prioridad = al final) y `runHandlers(m, { handlers, getSock, args })` los ejecuta **en serie** con `handler.script.call(m, { sock, control, ...args })`.
4. Se detiene si un handler pone `control.end = true` o si `getSock()` devuelve `null` (el socket puede desaparecer a mitad de camino al reconectar).

Los errores **no** se capturan en `pipeline.js`: cada llamador decide. `main.js` termina el proceso con 428/774; el sub-bot solo registra el error.

Cada handler enriquece `m`; el último (`Infinity`) interpreta el comando y llama al plugin. Tabla completa en [Handlers](handlers.md).

⚠️ Como la ejecución es en serie y con `await`, un plugin lento retrasa el procesamiento de los mensajes que vienen detrás en el mismo lote.

### Base de datos por sub-bot ✅

`global.db` es un `Proxy` (`hyperDBAdapter.js`) que resuelve el store **en cada acceso** mediante `AsyncLocalStorage` (`dbStorage`). El pipeline de un sub-bot corre dentro de `dbStorage.run(subDb, …)`, así que `global.db` apunta a su store solo dentro de ese mensaje; fuera, al principal. Dos mensajes de sub-bots distintos procesándose a la vez **no se mezclan**. Se puede guardar la referencia a `global.db`; lo que no se puede es usarla tras salir del flujo del mensaje (temporizadores sueltos, `setTimeout` creados fuera del `await` del handler), porque ahí no hay scope y apunta al store principal.

## Registro de builders ✅

`sock.sendMessage(jid, content, options)` ya no tiene una cadena de `if`. Cada builder (`invoice`, `catalog`, `audioSticker`, `aiRich`…) está registrado en `src/library/builderRegistry.js` con las claves de `content` que lo activan. Los de Aethero se registran en `src/library/builders/defaults.js`, **en el mismo orden de prioridad de siempre**.

```js
sock.builders.list()          // [{ name, kind, keys, description }, …] en orden de prioridad
sock.builders.unregister('x')

// Builder "relay": devuelve { message, nodes }; el registro lo envía con relayMessage
sock.builders.register({
    name: 'miFactura',
    keys: 'miFactura',                       // content.miFactura
    build: async (sock, jid, data, options) => ({ message: { /* proto */ }, nodes: [] })
})

// Builder "custom": decide cómo enviar
sock.builders.register({
    name: 'saludo',
    keys: ['saludo', 'hola'],
    kind: 'custom',
    run: async ({ sock, jid, data, options }) => sock.sendMessage(jid, { text: `Hola ${data}` })
})

await sock.sendMessage(m.chat.id, { saludo: 'Ana' })
```

- Gana el primer builder cuyo `match` acepte el contenido; registrar un nombre existente lo **reemplaza** conservando su posición.
- `match: (content) => ({ data }) | null` sustituye a `keys` si necesitas, por ejemplo, un `instanceof`.
- En `run` recibes `{ sock, jid, data, content, options, msgId, globalNodes, mergeNodes }`. `mergeNodes(nodes)` añade los nodos globales (p. ej. el icono de IA con `config.iconAI`).
- El registro es **global al proceso** (lo comparten el bot principal y los sub-bots) y vive en memoria: un builder registrado desde un plugin desaparece al reiniciar y hay que registrarlo de nuevo al cargar el plugin.
- ⚠️ `src/library/builders/*` y `socket.extensions.js` no se recargan en caliente.

## Capacidades opcionales ✅

Ninguna dependencia nativa u opcional debe impedir que el bot arranque. `src/core/library/capabilities.js` las consulta bajo demanda y las cachea:

```js
import { has, need, missing, report } from '../core/library/capabilities.js'

await has('canvas')                       // boolean
const { Canvas } = await need('canvas')   // módulo, o lanza CapabilityError (code 'CAPABILITY_MISSING')
await missing(['canvas', 'ffmpeg'])       // ['canvas']
```

De serie: `canvas` (`@napi-rs/canvas`) y `ffmpeg`. Al arrancar, la consola muestra una línea `capacidades: canvas ✓  ffmpeg ✓`. Puedes definir las tuyas con `defineCapability(nombre, sonda, { hint })`.

- `src/library/media/canvasLoader.js` (`loadCanvas()`) carga canvas bajo demanda. **Un equipo sin canvas (Termux de 32 bits) ya no falla al arrancar**; solo fallan las funciones que lo necesitan.
- `imageWebp` (imagen → sticker) usa ffmpeg si no hay canvas, con el mismo resultado visual ✅ (probado). `richLink` sí necesita canvas y devuelve un error claro.
- Un plugin puede declararlo: `requires: ['canvas']`. Si falta algo, `func.plugins.handler.js` responde *"Este comando necesita canvas…"* y **no** ejecuta el plugin.
- Plugins con `import` estático de canvas: se migran con `node scripts/migrate-canvas-imports.mjs [carpeta]` (idempotente, `--dry` para ver). Cada plugin queda con
  ```js
  import { canvasOrStub } from '#lib/media/canvasLoader.js'
  const { Canvas, loadImage, GlobalFonts, Path2D } = await canvasOrStub()
  ```
  Con canvas, es el módulo real. Sin canvas, un stub: **el plugin carga** (incluido `new Path2D(…)` al nivel superior) y solo al dibujar lanza `CapabilityError`, que `func.plugins.handler.js` convierte en el aviso *"necesita canvas"*. Los usos dentro de `try/catch` (fuentes, iconos del menú) siguen funcionando con su respaldo. Añade `requires: ['canvas']` solo a comandos donde dibujar es todo lo que hacen; no lo pongas en `menu` o `ping`.

## Bus de eventos ✅

`src/core/library/bus.js` (`global.bus`) deja que varias piezas reaccionen a lo que ocurre sin editar `main.js`. Es **aditivo**: los handlers y plugins funcionan igual. Los nombres están registrados; `on`/`emit` con un nombre desconocido lanza error (un typo no pasa callado). Un listener que falla nunca rompe a quien emite: se informa en `bus.error`.

| Evento | Payload |
|---|---|
| `bot.open` / `bot.close` | `{ sock }` / `{ update }` |
| `message.received` | `{ m }` (ya construido, antes de los handlers; no se espera) |
| `call.offer` | `{ id, from }` |
| `plugin.error` | `{ plugin, error, m }` |
| `subbot.open` / `subbot.close` | `{ id }` / `{ id, statusCode, loggedOut }` |
| `bus.error` | `{ event, error, owner }` |

```js
const off = global.bus.on('call.offer', ({ from }) => console.log('llamada de', from), { owner: 'mi-plugin' })
global.bus.offAll('mi-plugin')   // al recargar en caliente, para no duplicar listeners
```

⚠️ Los eventos de mensajes/llamadas se emiten desde `main.js`; los mensajes de sub-bots no emiten `message.received` (sí `subbot.open/close`).

## Tareas pesadas y cola de salida ✅

`src/core/library/queue.js` es una cola con claves (`KeyedQueue`): dentro de una clave las tareas empiezan **en orden**, entre claves se reparte **por turnos**, se puede limitar la concurrencia por clave y global, y separar los inicios con `minIntervalMs`. Un error no frena la cola y se entrega a quien pidió la tarea. `createLimiter(n)` es el caso de una sola clave.

**Límite de ffmpeg (siempre activo).** `src/library/media/ffmpegPool.js` (`withFFmpeg(tarea)`) limita cuántos procesos de ffmpeg corren a la vez: `config.ffmpegConcurrency`, o **1 en Termux y 2 en el resto** si vale `0`. Lo usan `mediaConverter.js` (imagen/video → sticker), `giftConverter.js` y `audioSticker.builder.js`. Medido con procesos reales: 8 conversiones simultáneas → máximo 2 ffmpeg a la vez (1 con `PREFIX` de Termux). Si escribes tu propio uso de ffmpeg, envuélvelo igual y crea el proceso **dentro** de la función, para que su `timeout` cuente desde que empieza de verdad.

**Cola de salida (desactivada por defecto).** `src/core/library/outbox.js`:

```js
// config.js
outbox: { enabled: true, perChat: 1, global: 10, minIntervalMs: 0 }
```

Con ella los envíos a un mismo chat salen en el orden en que se pidieron aunque el plugin no use `await`, y el total de envíos simultáneos queda limitado (`sock.outbox.stats()` muestra `running`/`pending`). `sendMessage → builder → relayMessage` solo se encola una vez (si no, un chat se bloquearía a sí mismo; hay una prueba).

- Contrapartida: un envío lento (subir un video grande) retrasa los siguientes **del mismo chat**.
- `minIntervalMs` espacia los envíos de un chat. ⚠️ No hay datos de que WhatsApp penalice las ráfagas, así que el valor por defecto es `0`; úsalo solo si observas problemas.
- Se lee al conectar: cambiarla exige reiniciar.

## Llamadas

Si `antiCall` está activo, cada oferta de llamada se rechaza salvo que el número esté en `antiCallWhitelist`. Ver el aviso sobre el valor por defecto en [Configuración](configuration.md).

## Sub-bots

Cada sub-bot corre en un worker (`worker_threads`) propio con su sesión y base de datos, y ejecuta **el mismo pipeline** con su propio `sock`. Ver [Sub-bots](subbots.md).

## Observación sobre la base de datos

`config.js` importa el adaptador de la base de datos, y `config.js` se carga tanto en el padre como en el hijo. ⚠️ Eso significa que el adaptador (y por tanto una instancia de HyperDB sobre `storage/store`) se inicializa en **los dos procesos**. Hoy solo el hijo la usa activamente; evita leer o escribir `global.db` desde el padre.
