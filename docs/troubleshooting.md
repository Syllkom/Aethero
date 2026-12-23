# Solución de problemas

## Mi plugin no responde

Revisa en orden:

1. El archivo termina en **`.plugin.js`** y está bajo `plugins/`.
2. Si el archivo tiene un error de sintaxis o de importación, se imprime `Error de importación (<ruta>)` en consola. Si no aparece nada, el sufijo o la carpeta son incorrectos (la recarga correcta **no** imprime aviso).
3. Tiene **`command: true`** y un `case`.
4. `usePrefix` coincide con cómo escribes: `.ping` necesita `usePrefix: true`; `ping` (sin prefijo) necesita `false`.
5. El prefijo que usas está en `global.config.prefixes`.

## `sock.setReplyHandler: key.id required`

`m.reply` devolvió un ID de texto (modo `humanizer: false`). Extrae el ID y pasa `{ key: { id } }`. Ver [Flujos de respuesta](reply-flows.md#registrar).

## `m.reply is not a function` dentro de un plugin de reacción

Los plugins de reacción corren antes del handler que añade `m.reply` (0.13 < 0.15). Usa `sock.sendMessage`. Ver [Plugins](plugins.md#reacción).

## `this` es `undefined` en mi handler

Escribiste el `script` como función flecha. Debe ser `async function () {}`. Ver [Handlers](handlers.md#escribir-un-handler).

## No arranca: `ERR_UNKNOWN_BUILTIN_MODULE: node:sqlite` o pide `--experimental-sqlite`

Tu Node es demasiado antiguo. Usa 22.13 o superior (`node -v`); la sesión necesita `node:sqlite`. ⚠️ `package.json` declara `engines.node >= 23.13.0`, que es más estricto que lo necesario: con Node 22.13+ npm solo avisa. Si quieres evitar el aviso, baja el valor a `>=22.13.0`.

## El bot se reinicia cada 2 segundos

El proceso hijo termina nada más arrancar y el padre lo relanza sin límite. Mira el error justo antes del reinicio. Causas habituales: error de sintaxis en `config.js`, carpeta de `MODULEREGISTRY` inexistente (`Folder not found`), `STORAGE missing`, o falta de permisos sobre `storage/`.

## Pedía QR y ahora no pregunta nada / quiero vincular otro número

El menú solo aparece si **no existe** sesión (`storage/creds/main/session.sqlite`, `session.json` o `creds.json`). Detén el bot y borra `storage/creds`.

## Me desvinculó y perdí la sesión

Al recibir `loggedOut`, `badSession`, `multideviceMismatch` o `forbidden` el framework borra `storage/creds`. Vincula de nuevo. Si quieres un respaldo, copia `session.sqlite` mientras el bot está detenido.

## `Bad MAC`, mensajes que no se descifran

Suele indicar claves Signal que no se pudieron guardar. Los errores de escritura de la sesión se silencian, así que verifica espacio en disco y permisos de `storage/creds`. Si persiste, vuelve a vincular.

## `antiCall` no rechaza llamadas

Con `antiCallWhitelist: [""]` (el valor por defecto) **todo** llamante queda permitido. Déjala en `[]` o con números reales. Ver [Configuración](configuration.md).

## Edité un builder o `socket.extensions.js` y no cambia nada

Se aplican una sola vez al conectar y los builders se importan de forma estática. Reinicia el bot. Ver [Arquitectura](architecture.md#límites-del-hot-reload).

## El consumo de memoria sube con el tiempo

Cada recarga en caliente deja el módulo anterior en memoria, y `inspectPlugins()` reimporta todos los plugins en cada llamada. Reinicia tras muchas ediciones y cachea el resultado de `inspectPlugins`.

## No puedo recuperar un mensaje "ver una vez"

El framework no guarda caché de estos mensajes y el historial de Baileys tampoco conserva el contenido. Solo es posible leerlo cuando alguien **cita** el mensaje original (el medio llega dentro de la cita). Ver [`m.getQuotedMedia()`](message-object.md).

## Stickers o conversión de video fallan

Falta ffmpeg. Comprueba `ffmpeg -version` o reinstala la dependencia opcional `ffmpeg-static`.

## El sticker con audio dice "No se pudo reproducir el sonido del sticker"

El audio debe ser un Ogg/Opus con la forma de una nota de voz de WhatsApp; el que crea ffmpeg a secas no lo es. El builder actual lo reempaqueta solo ([6.17](builders-reference.md#617-sticker-con-audio-contentaudiosticker--experimental)). Si ves el error, comprueba que tienes la versión reciente de `src/library/builders/audioSticker.builder.js` (debe exportar `normalizeOpusOgg`). Un video sin audio falla antes, con un error de ffmpeg.

## Mi sticker de video dura 5 s o pesa demasiado

`videoWebp` antes cortaba a 5 s. Ahora acepta `seconds` (10 por defecto) y ajusta calidad y fps hasta caber en 500 KB (`maxBytes`). Ver [6.17](builders-reference.md#617-sticker-con-audio-contentaudiosticker--experimental).

## `npm install` falla

`@syllkom/hyper-db` y `baileys-ipc` se instalan desde GitHub: necesitas `git`, internet y el `.npmrc` del repo (`allow-git=root`; npm 12 lo exige). Si el error aparece en el `postinstall` (`scripts/patch-baileys.mjs`), mira la sección siguiente.

## `Cannot find module '…/scripts/patch-baileys.mjs'` en `postinstall`

El script `postinstall` de `package.json` (`node scripts/patch-baileys.mjs`) no encuentra el archivo. Casos reales: la carpeta se llama `scripts ` (con espacio) o `scripts` no se copió al clonar/descomprimir. Comprueba que existe `scripts/patch-baileys.mjs` y repite `npm install`. El script es opcional salvo que uses `platform: 'android'`; si te estorba, puedes instalar con `npm install --ignore-scripts`.

## `Cannot find module '@napi-rs/canvas-android-arm-eabi'` (o `canvas` no carga) en Termux

`@napi-rs/canvas` solo publica binario para Android **arm64**. Un Termux de 32 bits (`getprop ro.product.cpu.abi` → `armeabi-v7a`, aunque `uname -m` diga `armv8l`) no puede cargarlo. No es un fallo de Aethero.

Con la versión actual del framework el bot **arranca igualmente** (carga perezosa, ver [Capacidades](architecture.md#capacidades-opcionales-)): el log mostrará `capacidades: canvas ✗  ffmpeg ✓`. Qué funciona sin canvas:

- Stickers de imagen: sí, con respaldo de ffmpeg ✅.
- Stickers de video, audio, menús, mapas: no usan canvas.
- `richLink` y los plugins que dibujan imágenes: no. Si el plugin declara `requires: ['canvas']`, responde que no está disponible; si no lo declara y aún importa canvas arriba del archivo, ese plugin no se carga (el log muestra `Error de importación`) y el resto sigue funcionando.

Si el error aparece en `npm install`, ver la entrada del `postinstall` más arriba. Para tener canvas completo: Android/Termux de 64 bits u otro equipo.

## Se queda en "Iniciando sesión…" o "No se pudo vincular el dispositivo"

Pasa con conexiones lentas y con versiones nuevas de Baileys. Orden de pruebas:

1. Actualiza el repo (`git pull`) para tener el flujo de [Vinculación](pairing.md) con código reutilizable.
2. Fija Baileys a una versión exacta (por ejemplo `"@whiskeysockets/baileys": "7.2.4"`) y ejecuta `npm install`.
3. Detén el bot, borra `storage/creds` y arranca de nuevo.
4. Elige **código de 8 dígitos**, escribe el número con código de país y sin `+`, y teclea el código **tal como sale en consola** (sin cerrar WhatsApp). Si ves `pin code (el mismo de antes)`, es el mismo: no hace falta rehacerlo.
5. Mira la consola: `[pairing] El teléfono aceptó el código…` indica que WhatsApp lo validó y la vinculación está terminando; `[pairing] No se pudo pedir el código…` apunta a la conexión del servidor.

Con `platform: 'android'` comprueba además que el parche se aplicó (`npm install` sin errores de `patch-baileys`).

## `addMap` o `addAlert` no existen / `==texto==` sale con los signos

Tu copia de `src/library/builders/aiRich.builder.js` es anterior. Actualiza el archivo y reinicia el bot (los builders no se recargan en caliente). El amarillo es `==texto==`, sin llaves.

## En el evento de grupo `even` sale `undefined` / no encuentro `event`

El nombre real de la propiedad es `even`. Ver [Plugins](plugins.md#evento-de-grupo-stubtype).
