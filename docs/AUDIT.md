# Qué cambió respecto al README anterior

Contraste del README viejo (95 KB) con el código de la rama `framework` (commit `f28d974`). Para revisar y descartar.

## Datos incorrectos que se corrigieron

| README anterior | Realidad en el código |
|---|---|
| La base de datos es **LMDB** (secciones 2, 4.3, 9.2) | HyperDB es "Zero-Native" y **no** usa LMDB (README de `hyper-db`). El propio README decía "V8 Atomic Engine" en la cabecera. |
| `hyperDBAuth.js` guarda un único `session.json` (árbol de directorios) | Usa `node:sqlite` (`session.sqlite`); `session.json` solo se migra. |
| `alwaysOnline: true`, `antiCall: false` | `alwaysOnline: false`, `antiCall: true`. |
| No menciona `humanizer` | Controla si `m.reply` es texto normal o mensaje interactivo. |
| Retraso de escritura `min(len*30, 3000)+rand(500)` | `min(len*25, 2500)+rand(300)`, y solo con `humanizer` activo. |
| Archivos `socketExtensions.js`, `commerceBuilder.js`, `fakeContextBuilder.js`, `interactiveBuilder.js` | `socket.extensions.js`, `commerce.builder.js`, `fakeContext.builder.js`, `interactive.builder.js` (más `aiRich`, `richLink`, `stickerPack`). |
| Node `>= 22.5.0` (README) y `>=18` (`package.json`) | Se contradicen. Con `node:sqlite` hace falta ≥ 22.5, y sin bandera ≥ 22.13. |
| La reconexión ocurre dentro de `waClient.js` (`StartBot({...})`) | `waClient` emite `restart` y `main.js` llama a `mainBot.restart()`. |
| Ejemplo de encuesta con `state.yes++` | `state` es una copia por ejecución (`lodash.cloneDeep`); el conteo no persistía. |
| `ping` con `{ edit: sent.key }` y `setReplyHandler(sent)` | Con `humanizer: false`, `m.reply` devuelve un ID, no un objeto con `key`. |

## Cosas que existían y no estaban documentadas

- Handler `m.reaction.handler.js` (0.13).
- Plugins de reacción (`reaction`, `dbScope`, `dbName`).
- Sub-bots (`global.subbots`, `spawnSubbot`, `baileys-ipc`, base por sub-bot).
- `sock.getJSON`, `sock.resizePhoto`, `sock.loadMessage`, `sock.updateProfilePicture`, `richLink`, `pairedMedia`, `aiRich`.
- `config.iconAI`, `config.humanizer`.
- Caché de metadatos de grupo de 5 minutos y respaldo en `@chat:<id>.savedMetadata`.

## Hallazgos de código (no son errores de documentación)

Documentados como ⚠️ en las guías; conviene decidir si se arreglan:

1. ~~`m.viewonce.cache.js` no terminaba en `.handler.js`~~ (subido por error; ya eliminado del repo).
2. `antiCallWhitelist: [""]` deja pasar a todos los llamantes.
3. Los plugins de reacción corren antes de que exista `m.reply`.
4. Editar builders o `socket.extensions.js` no tiene efecto sin reiniciar.
5. El hot-reload acumula módulos en memoria; `inspectPlugins` reimporta todo en cada llamada.
6. El padre relanza el hijo sin límite ni espera creciente.
7. `config.js` inicializa HyperDB también en el proceso padre.
8. Los errores al guardar la sesión se silencian.

## Sin verificar contra el código

- `docs/builders-reference.md` (secciones 6.0–6.16 del README anterior, migradas tal cual salvo nombres de archivo). Las claves de `sendMessage` sí están verificadas en `socket-api.md`.
- Internos de `baileys-ipc` y de `hyper-db` más allá de lo que usa Aethero.
- Payload de emparejamiento por pin de los sub-bots.

## Actualización: nuevos riches

- `src/library/builders/aiRich.builder.js`: añadidos `addSteps` y `addStepsProgress`; `addProgressStatus` acepta `icon` (por defecto `null`, sin cambio de comportamiento). Documentados en `docs/builders-reference.md`, sección D.
- `addBottomSheet` y `addFullScreenApp` existen en el código y siguen sin documentarse.
- `src/library/builders/audioSticker.builder.js` (nuevo) y su rama en `sendMessage` (`content.audioSticker`). Documentado en `docs/builders-reference.md`, sección 6.17.

### Pruebas realizadas al builder de sticker con audio (offline, con subida simulada)

- Conversión real con ffmpeg: MP3 → Ogg/Opus y JPG → WebP 512×512.
- El mensaje codificado contiene el campo `134`; al decodificarlo, `StickerMessage` (512×512, `image/webp`) y `AudioMessage` (`audio/ogg; codecs=opus`) recuperan sus rutas, tamaños y claves de 32 bytes, y ambos conservan el sub-campo `17`.
- El campo `134` sobrevive cuando el mensaje va anidado en `deviceSentMessage` (envío a los dispositivos propios).
- Dos construcciones en paralelo funcionan; un mensaje normal se codifica idéntico antes y después del parche.
- **No probado:** entrega y renderizado reales en WhatsApp.
- El builder envía **WebP animados sin reconvertir** (se sube el mismo archivo, `isAnimated: true`). Verificado offline: el tamaño subido coincide con el original cifrado. **No probado en WhatsApp:** cómo se muestra un sticker animado con audio.

## Actualización de diciembre de 2026

Revisión de la documentación contra los commits del 25 de noviembre al 19 de diciembre.

### Documentación añadida o reescrita

- `docs/muse.md` (nuevo): `AIMuse` (`src/library/builders/aiMuse.builder.js`), adjuntos y conversión de Markdown.
- `docs/pairing.md` (nuevo): flujo del código de 8 dígitos (`src/core/library/pairing.js`), `config.platform` y `scripts/patch-baileys.mjs`.
- `docs/subbots.md` (reescrito): la API antigua (`spawnSubbot({ connectType, phoneNumber })`, `InstancesActive`, `getInstance`, `destroyInstance`) ya no existe; ahora es el `Manager` de `baileys-ipc-rewrite` con `auth: { mode }`. Payloads de eventos contrastados con su código fuente.
- `docs/builders-reference.md`: AIRich con `addMap`, `addAlert`, `addAudioPlayer`, `addPriceCarousel`, `addLabel`, `addEmbeddedScreen`, `set*`; resaltado `==texto==` (ya sin llaves); sección 6.17 reescrita (Ogg al estilo WhatsApp, `maxSeconds`, `videoWebp` con `seconds`/`maxBytes` y perfiles); 6.18 Muse.
- `docs/architecture.md`: errores no controlados (`unhandledRejection` solo se registra; `uncaughtException` y 428/774 terminan el hijo), `GroupCache`, `ownEcho`, `safeUrl`.
- `docs/handlers.md`, `message-object.md`, `storage-and-auth.md`, `configuration.md`, `getting-started.md`, `troubleshooting.md`, `socket-api.md`, README y índice actualizados.

### Datos que estaban desactualizados

| Documentación anterior | Realidad |
|---|---|
| Resaltado `=={texto}==` | `==texto==` (sin llaves), comprobado con un mensaje real de WhatsApp. |
| `spawnSubbot(id, { connectType, phoneNumber })` | `spawnSubbot(id, { auth: { mode: 'qr' \| 'pairing', phone } })`. |
| El recolector de basura vacía `storage/temp` cada 60 s | Revisa cada 60 s y borra solo archivos de más de 10 min. |
| Un error no capturado en una promesa termina el hijo (`Tumba la casa mami`) | `unhandledRejection` solo se registra; 428/774 llaman a `process.exit(1)`. |
| `videoWebp` corta a 5 s | `seconds` configurable (10 por defecto) y compresión adaptativa. |
| `audioSticker`: conversión Opus 64 kbps | Opus 40 kbps con paquetes de 120 ms y reempaquetado Ogg al estilo WhatsApp. |
| Metadatos de grupo: caché simple de 5 min | `GroupCache`: 5 min frescos, 15 min utilizables, refresco en segundo plano. |
| Baileys en `latest` / `^7.2.1` | Recomendado fijar versión exacta (`7.2.4`). |
| Node ≥ 22.5 | ≥ 22.13 (`engines` de `package.json` dice ≥ 23.13.0, ver hallazgos). |

### Nuevos hallazgos de código (decidir si se arreglan)

9. `package.json` declara `engines.node >= 23.13.0`, pero la descripción y el README dicen 22.13 y `node:sqlite` funciona desde 22.13.
10. `@whiskeysockets/baileys` sigue con rango `^7.2.1`; una versión nueva puede cambiar el emparejamiento (ya ocurrió con 7.2.4).
11. `config.js` incluye un número real en `userRoles` y `platform: 'android'` por defecto.
12. ~~`@napi-rs/canvas` no carga en Termux de 32 bits y el bot no arrancaba.~~ Resuelto: carga perezosa (`canvasLoader.js`), capacidades y respaldo de ffmpeg para stickers de imagen. Pendiente: migrar a `loadCanvas()` los plugins que importan canvas directamente.
13. `src/core/library/safeUrl.js` está implementado pero ningún archivo del framework lo usa todavía.
14. `AIMuse` no sobrescribe `buildEdit`/`sendEdit` de AIRich.
15. El comentario de `src/library/media/mediaConverter.js` aún dice que `storage/temp` se vacía cada 60 s (ya no es así).

### Sin verificar contra WhatsApp real

- Que el sticker con audio de **video** se reproduzca con el Ogg reempaquetado (verificado offline: CRC, duración y PCM decodificado idénticos a una nota de voz real).
- Mapas con coordenadas arbitrarias y lugares sin horario (el formato coincide con un volcado real, pero con otros datos no se ha probado).
- Todo `AIMuse` (documentado desde el código).
- `setMemberLabel`, `addBottomSheet`, `addFullScreenApp`.

## Refactor de arquitectura (diciembre de 2026)

Cambios sin alterar el comportamiento externo, cada uno verificado con pruebas durante el desarrollo (el repositorio ya no las incluye):

- `src/core/library/pipeline.js`: el armado de `m` y el bucle de handlers estaban **duplicados** en `src/core/main.js` y `src/core/library/subbotManager.js`. Ahora hay una sola implementación. Comparado con el código anterior sobre 7 casos (mensaje plano, citas con y sin historial, cita al bot, `lid`, envoltorio efímero): resultados idénticos.
- `src/library/builderRegistry.js` + `src/library/builders/defaults.js`: `sock.sendMessage` deja de ser una cadena de ~20 `if`. Comparado con el `sendMessage` anterior sobre 24 combinaciones (6 contenidos × privado/grupo × `iconAI` activado/desactivado): salidas idénticas.
- `src/core/library/capabilities.js` + `src/library/media/canvasLoader.js`: capacidades opcionales y `requires` en plugins.
- `src/core/library/queue.js`, `src/core/library/outbox.js`, `src/library/media/ffmpegPool.js`: cola con claves, límite de ffmpeg (activo) y cola de salida (desactivada por defecto).
- Estructura: `core/`, `handlers/` y `library/` pasan a `src/`; `assets/` y este archivo a `docs/`. Alias `#core/*`, `#lib/*`, `#handlers/*` para plugins y `scripts/migrate-plugin-imports.mjs` (probado sobre los 101 archivos de `plugins/` y scrapers de la rama `main`: 13 imports reescritos, todos resuelven).
- `src/library/media/canvasLoader.js`: `canvasOrStub()` para plugins con `import` estático de canvas, más `scripts/migrate-canvas-imports.mjs` (codemod idempotente que conserva CRLF). Sobre los 91 plugins de `main`: 20 migrados; con canvas bloqueado los 91 cargan y el bot arranca (antes, los 20 impedían el arranque). Dibujar sin canvas lanza `CapabilityError` y el handler responde "este comando necesita *canvas*".
- `src/core/library/bus.js`: bus de eventos con nombres registrados (`global.bus`), ver [architecture.md](architecture.md#bus-de-eventos).

Hallazgos nuevos:

16. En `buildMessage` (antes inline en `main.js` y `subbotManager.js`), `m.quoted.key.fromMe` se calcula con `participant.split(':')[0] === botId`. Si el participante es un JID **sin** sufijo de dispositivo (`5199…@s.whatsapp.net`, lo habitual al citar un mensaje del bot) se compara `'5199…@s.whatsapp.net'` con `'5199…'` y da `false`. Solo da `true` con sufijo de dispositivo o con `lid`. **Corregido**: `buildMessage` compara ahora el usuario del JID (sin `:dispositivo`, y `c.us` = `s.whatsapp.net`) contra `sock.user.id` y `sock.user.lid`, verificado con JID sin sufijo, `c.us`, `lid` y usuarios con prefijo parecido (estos dan `false`). ⚠️ Es un cambio de comportamiento: `m.quoted.key.fromMe` pasa a ser `true` cuando antes era `false`. No lo probé en WhatsApp.
17. `global.db` ya estaba aislado por sub-bot con `AsyncLocalStorage` (la versión anterior de esta documentación sugería lo contrario; corregido).
18. `src/library/media/mediaConverter.js` y `src/library/builders/richLink.builder.js` importaban canvas de forma estática (el bot no arrancaba sin canvas). Corregido.

19. No hay evidencia en el repositorio de que WhatsApp penalice ráfagas de mensajes; por eso la cola de salida con espaciado nace **desactivada** y con `minIntervalMs: 0`. La parte con beneficio medido es el límite de ffmpeg.
20. `KeyedQueue` tenía dos defectos que las pruebas detectaron antes de entregar: avisaba a quien pidió la tarea antes de liberar el turno (estadísticas desactualizadas) y su temporizador de espera usaba `unref()` (el proceso podía terminar con tareas pendientes). Corregidos.
