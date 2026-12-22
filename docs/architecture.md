# Arquitectura

## Visión general

```
┌──────────────── PROCESO PADRE (index.js) ────────────────┐
│ config.js → CoreI → ForkManager                           │
│   · muestra el menú de vinculación si no hay sesión       │
│   · lanza core/main.js con --max-old-space-size=512       │
│   · si el hijo termina (cualquier motivo): espera 2 s     │
│     y lo vuelve a lanzar                                  │
└───────────────────────────┬──────────────────────────────┘
                            │ fork + IPC (JSON)
┌───────────────────────────▼──────────────────────────────┐
│ PROCESO HIJO (core/main.js)                               │
│  HyperDB ─ ModuleRegistry (chokidar) ─ MakeClient (Baileys)│
│                                                           │
│  messages.upsert → arma `m` → handlers por priority → plugin│
│  + gestor de sub-bots (workers, ver subbots.md)           │
└──────────────────────────────────────────────────────────┘
```

## Los dos procesos

**Padre (`index.js` + `core/index.js`).** Solo supervisa: pregunta cómo vincular (si hace falta), lanza el hijo y lo relanza tras 2 segundos cuando termina. Recibe del hijo los eventos de conexión (`open`, `close`, `pairing`) y los imprime.

**Hijo (`core/main.js`).** Arranca la base de datos, el registro de módulos y el cliente de WhatsApp, y ejecuta el pipeline. Tiene un tope de heap de 512 MB (`--max-old-space-size=512`) ✅.

Consecuencia: un fallo grave en el hijo no tumba al supervisor. Pero ⚠️ el padre relanza **sin límite ni espera creciente**: un error que ocurra siempre al arrancar produce un bucle de reinicios cada 2 s.

## Conexión y reconexión

`core/library/waClient.js` clasifica cada cierre de conexión por su `statusCode`:

| Grupo | Códigos de Baileys | Qué ocurre |
|---|---|---|
| Reintentable | `restartRequired`, `connectionLost`, `connectionClosed` (428), `unavailableService`, `timedOut` | Emite `restart`; `main.js` llama a `mainBot.restart()` (espera 2 s y reconecta con la sesión guardada, con las mismas opciones de conexión `connOptions`). |
| Sesión terminada | `loggedOut`, `badSession`, `multideviceMismatch`, `forbidden` | Cierra el socket y **borra `storage/creds`**. Hay que vincular de nuevo. |
| Reemplazada | `connectionReplaced` | Cierra el socket sin borrar credenciales (otra instancia usa la sesión). |
| Otro | cualquier otro código | Emite `error`; si es 428 se reconecta igual que en el primer grupo. |

**Errores no controlados** ✅ (`core/main.js`):

| Situación | Qué ocurre |
|---|---|
| `unhandledRejection` | Se registra (`[unhandledRejection]`) y el proceso **sigue**. Ya no termina el hijo. |
| `uncaughtException` | Se registra y el hijo termina con `process.exit(1)`; el padre lo relanza. |
| El pipeline lanza un error con `statusCode 774` o `output.statusCode 428` | `main.js` registra `conexion perdida (428/774)` y llama a `process.exit(1)` (antes lanzaba `Error('Tumba la casa mami')`). El padre relanza el hijo. |
| Cualquier otro error del pipeline | Se registra (`main.js …`) y se pasa al siguiente mensaje. |

## Cachés y protecciones del núcleo ✅

Piezas pequeñas de `core/library/` que evitan trabajo repetido o bucles:

| Archivo | Qué hace |
|---|---|
| `groupCache.js` | `GroupCache`: caché de metadatos de grupo por socket. **Fresca 5 min**, **utilizable hasta 15 min** (pasado ese tiempo se descarta), máx. 500 grupos, y las cargas simultáneas del mismo grupo se unifican. `waClient.js` la entrega a Baileys como `cachedGroupMetadata` (solo datos frescos), para que enviar a un grupo no consulte a WhatsApp cada vez. |
| `ownEcho.js` | Recuerda 5 min (máx. 5000) los IDs de mensajes que envió el propio bot (`markSent`). `isOwnEcho(id)` permite ignorar su eco; `isStale(timestamp, 120)` descarta mensajes atrasados. Los usan el pipeline principal y el de sub-bots. |
| `safeUrl.js` | Descargas seguras (`assertPublicUrl`, `safeDownload`, `isPrivateIp`): solo `http(s)`, sin credenciales en la URL, rechaza `localhost`, redes privadas, CGNAT, link-local y metadatos cloud, **también tras resolver DNS y en cada redirección** (máx. 3), con tope de tamaño (25 MB) y de tiempo (20 s). Úsalo en tus plugins para URLs que escribe el usuario (evita SSRF); el framework no lo llama por sí mismo. |
| `pairing.js` | Código de 8 dígitos robusto. Ver [Vinculación](pairing.md). |
| `subbotManager.js` | `Manager` de `baileys-ipc` + pipeline de sub-bots. Ver [Sub-bots](subbots.md). |

La versión de WhatsApp Web que usa el socket se resuelve al arrancar con `fetchLatestWaWebVersion()`; si falla, se usa `fetchLatestBaileysVersion()`.

## Registro de módulos y hot-reload

`ModuleRegistry` (`core/library/modules.js`) vigila con `chokidar` las carpetas de `MODULEREGISTRY` ✅:

1. Un archivo nuevo o modificado se re-importa con `import(url + '?update=' + Date.now())` tras un debounce de 300 ms.
2. Si su nombre termina con el sufijo de la carpeta (`.plugin.js`, `.handler.js`…), se registra como módulo: se le aplican los valores por defecto y se guarda en memoria.
3. Si se borra, se elimina del registro.

Los plugins y handlers se **consultan en cada mensaje**, por lo que una recarga se nota de inmediato.

### Límites del hot-reload

- ⚠️ **Memoria.** Node no libera los módulos ESM cargados con URLs distintas: cada recarga deja la versión anterior en memoria hasta que el proceso termina. Con muchas ediciones en una sesión larga conviene reiniciar.
- ⚠️ **Dependencias.** Solo se recarga el archivo que cambió; los módulos que ese archivo importa (`import x from '../library/...'`) siguen en caché.
- ⚠️ **Extensiones del socket y builders.** `library/socket.extensions.js` se aplica una vez, al abrir la conexión, e importa los builders de forma estática. Editarlos **no tiene efecto hasta reiniciar el bot**.
- Los scrapers (`scrapers.file(...)`/`scrapers.import(...)`) y los plugins sí reflejan los cambios al instante.

## Pipeline de mensajes

Para cada mensaje entrante, `main.js`:

1. Resuelve los envoltorios (`viewOnce`, `ephemeral`, `edited`…) con `resolveMessage`.
2. Construye `m` con `key`, `message`, `type`, `category`, `contextInfo`, etc. Si cita otro mensaje, construye `m.quoted` (completándolo desde el historial si `saveHistory` está activo).
3. Ordena los handlers habilitados por `priority` ascendente y los ejecuta **en serie** con `handler.script.call(m, { sock, control, modules })`.
4. Se detiene si algún handler pone `control.end = true`.

Cada handler enriquece `m`; el último (`Infinity`) interpreta el comando y llama al plugin. Tabla completa en [Handlers](handlers.md).

⚠️ Como la ejecución es en serie y con `await`, un plugin lento retrasa el procesamiento de los mensajes que vienen detrás en el mismo lote.

## Llamadas

Si `antiCall` está activo, cada oferta de llamada se rechaza salvo que el número esté en `antiCallWhitelist`. Ver el aviso sobre el valor por defecto en [Configuración](configuration.md).

## Sub-bots

Cada sub-bot corre en un worker (`worker_threads`) propio con su sesión y base de datos, y ejecuta **el mismo pipeline** con su propio `sock`. Ver [Sub-bots](subbots.md).

## Observación sobre la base de datos

`config.js` importa el adaptador de la base de datos, y `config.js` se carga tanto en el padre como en el hijo. ⚠️ Eso significa que el adaptador (y por tanto una instancia de HyperDB sobre `storage/store`) se inicializa en **los dos procesos**. Hoy solo el hijo la usa activamente; evita leer o escribir `global.db` desde el padre.
