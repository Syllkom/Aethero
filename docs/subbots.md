# Sub-bots

Un sub-bot es una **segunda (o enésima) cuenta de WhatsApp** ejecutada dentro del mismo proceso, cada una en su propio `worker_threads` con sesión y base de datos separadas. Reutiliza tus plugins y handlers. El motor es [`baileys-ipc-rewrite`](https://github.com/Orwyth/baileys-ipc-rewrite) (paquete `baileys-ipc`), reescritura de Orwyth cuya idea nace del IPC original de Zeppth.

> Cambio importante: la API antigua (`spawnSubbot(id, { connectType, phoneNumber })`, `InstancesActive()`, `getInstance()`, `destroyInstance()`…) **ya no existe**. Ahora `global.subbots` es un `Manager` de `baileys-ipc`.

## Gestor ✅

`global.subbots` se crea al abrir la conexión principal (`src/core/library/subbotManager.js`), con el almacenamiento en `storage/subs`:

```js
const manager = global.subbots

// Crear y arrancar (Aethero añade spawnSubbot sobre manager.create)
const qr  = await manager.spawnSubbot('cliente1', { auth: { mode: 'qr' } })
const pin = await manager.spawnSubbot('cliente2', { auth: { mode: 'pairing', phone: '51999999999' } })

manager.list()          // sesiones activas (objetos Session)
manager.get('cliente1') // Session | undefined
manager.has('cliente1')
manager.stored()        // ids guardados en disco
manager.hasStored('cliente1')
await manager.remove('cliente1')   // cierra sesión en WhatsApp y borra sus datos
await manager.closeAll()           // detiene todo y conserva las sesiones
```

- `id` único y no vacío; si ya existe, lanza `ALREADY_EXISTS`.
- `auth.mode: 'pairing'` exige `auth.phone`.
- `spawnSubbot` hace `create` + enlazar extensiones + conectar el pipeline + `start()` y devuelve la `Session`.
- Al arrancar el bot principal se **restauran** las sesiones guardadas (`manager.stored()`), arrancándolas en modo `qr`; como ya tienen credenciales no piden QR.

Opciones de sesión (`manager.create(id, options)`), las de `baileys-ipc`:

| Opción | Por defecto | |
|---|---|---|
| `auth` | `{ mode: 'qr' }` | o `{ mode: 'pairing', phone, code? }` |
| `browser` | macOS (qr) / Ubuntu (pairing) | `'ubuntu' \| 'macos' \| 'windows' \| [a, b, c]` |
| `socket` | — | opciones de `makeWASocket` (solo datos, sin funciones) |
| `requestTimeout` | 30 000 ms | `null` = sin límite |
| `restartDelay` | 5000 ms | se duplica en cada caída seguida (máx. 60 s) |
| `maxRestarts` | 10 | caídas seguidas antes de pasar a `failed` |
| `ctx` | `{}` | tus datos |

## Eventos de una sesión

```js
const s = await manager.spawnSubbot('cliente2', { auth: { mode: 'pairing', phone: '51999999999' } })

s.on('pairing', ({ code }) => console.log('Código:', code))
s.on('qr', ({ qr, image, text }) => console.log(text))   // image/text solo si qrcode/qrcode-terminal están instalados
s.on('open', ({ user }) => console.log('Conectado', user.id))
s.on('close', ({ statusCode, loggedOut, willRestart }) => {})
s.on('error', (e) => console.error(e.code, e.message))
s.on('baileys:messages.upsert', (data) => {})   // cualquier evento de Baileys con prefijo baileys:
```

Estados: `idle → starting → qr | pairing → open → restarting → … → stopped | closed | failed`. `closed` = WhatsApp cerró la sesión (se borran las credenciales y el `Manager` la olvida); `failed` = se cayó más de `maxRestarts` veces seguidas.

Eventos del `Manager`: `session:created`, `session:state`, `session:open`, `session:close`, `session:error`, `session:removed`.

Los payloads (`pairing` → `{ code }`, `qr` → `{ qr, image?, text? }`, `close` → `{ statusCode, willRestart, loggedOut }`) están contrastados con el código de `baileys-ipc-rewrite` ✅. ⚠️ Aethero no imprime nada por sí mismo al vincular un sub-bot: tienes que escuchar `pairing`/`qr` y mostrar el código tú.

Errores (`IPCError`) con `code`: `TIMEOUT`, `WORKER_STOPPED`, `WORKER_CRASHED`, `SOCKET_ERROR`, `NOT_FOUND`, `INVALID_ARGUMENT`, `STREAM_ERROR`, `ALREADY_EXISTS`. Una llamada al socket sin `await` que falle no tumba el proceso.

## Qué cambia respecto al bot principal

| Aspecto | Sub-bot |
|---|---|
| Pipeline | El mismo, con los mismos handlers y plugins. |
| `sock` | Proxy hacia el worker (`session.mutableSock`): las llamadas viajan por IPC y son asíncronas. `sock.isSubbot === true`. |
| `m.sock` y `conn` | Disponibles (`m.sock` solo existe aquí). |
| Extensiones | Se aplican `socket.extensions.js` (builders, `sock.AIRich`, `sock.AIMuse`…) igual que al principal. |
| `global.db` | Dentro del pipeline de ese sub-bot apunta a `storage/subs/<id>/store` (proxy con `AsyncLocalStorage`; ver [Arquitectura](architecture.md#base-de-datos-por-sub-bot-)). |
| `m.quoted` | Se construye solo con lo que trae la cita; **no** se completa desde el historial. |
| Foto de perfil | Se delega en el socket del bot principal; si falla, una imagen por defecto. |
| Subida de medios | Usa `waUploadToServer` del socket principal. |
| Eco propio | Se descartan los mensajes propios que el bot acaba de enviar (`ownEcho`) y los atrasados (>120 s) de tipo `append`. |

`global.db` se resuelve en cada acceso, así que es seguro con mensajes concurrentes de varios sub-bots. Úsalo siempre dentro del flujo del mensaje (`await` del `script`): en un `setTimeout` o tarea suelta no hay contexto y apunta al store del bot principal.

## Almacenamiento

```
storage/subs/
├── data.db           Sesiones y credenciales de todos los sub-bots (node:sqlite, gestionado por baileys-ipc)
└── <id>/store/       Base de datos HyperDB de ese sub-bot
```

Los errores del pipeline de un sub-bot se registran como `[SubBot:<id>] Error en pipeline:` y no afectan al resto.
