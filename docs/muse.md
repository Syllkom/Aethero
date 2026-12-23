# Muse (`sock.AIMuse`)

`AIMuse` es una variante de [`AIRich`](builders-reference.md#614-suite-interactiva-meta-ai--genai-sockairich) que genera mensajes estilo **Meta AI "Muse / Jarvis"**: el mismo `botForwardedMessage` + `richResponseMessage`, pero con un sobre (`passthrough_payload`) propio y con **archivos adjuntos** (audio, imagen, video, documento) subidos a WhatsApp.

Archivo: `src/library/builders/aiMuse.builder.js`. Extiende `AIRich`, así que **todo lo de AIRich sigue disponible** (`addCode`, `addTable`, `addImage`, `addSuggest`, `addMap`…).

> Estado: documentado a partir del código ✅. No se probó el renderizado en WhatsApp durante este repaso ⚠️; depende de la versión del destinatario y del formato de los volcados con los que se escribió el builder.

## Uso básico

```js
const muse = new sock.AIMuse()
    .addText('**Hola**, esto es un mensaje *Muse*.')
    .addCode('javascript', 'console.log("hola")')

await muse.send(m.chat.id)
```

También se puede enviar con `sendMessage`; las tres formas son equivalentes ✅:

```js
await sock.sendMessage(m.chat.id, muse)                  // instancia de AIMuse
await sock.sendMessage(m.chat.id, { aiMuse: muse })      // clave aiMuse
await muse.send(m.chat.id, { quoted: m.raw })            // directo
```

## Constructor

```js
new sock.AIMuse({ botJid, payloadType, folder = 'jarvis', ...opcionesDeAIRich })
```

| Opción | Por defecto | Descripción |
|---|---|---|
| `botJid` | `1807055946647697@bot` | JID del bot que aparece en `forwardedAiBotMessageInfo`. |
| `payloadType` | automático | `__typename` del `passthrough_payload`. Por defecto: `XMSGGenAIJarvisPayload` sin adjuntos, `iEnzCommandTestAuthJobFetch` con adjuntos. |
| `folder` | `'jarvis'` | Carpeta lógica (`sandbox://workspace/<folder>/<archivo>`) con la que se nombran los adjuntos. |
| resto | | Se pasan a `AIRich` (`dynamic`, etc.). `unsupportedTypeAlert` se fuerza a `false`. |

## Métodos propios

| Método | Descripción |
|---|---|
| `addText(texto, { markdown = true, ...opts })` | Como el de AIRich, pero convierte Markdown a formato WhatsApp (ver abajo) y desactiva por defecto `hyperlink`, `citation` y `latex`. Con `markdown: false` el texto va tal cual. |
| `addCode(lenguaje, codigo, opts)` | Bloque de código; además lo añade como bloque ```` ``` ```` al `display_text` del sobre. |
| `attach(media, { type, mimetype, filename, title, alt })` | Registra un adjunto. `type`: `audio`, `image`, `video` o `document` (por defecto `document`). Cualquier otro lanza `TypeError`. |
| `attachAudio(media, opts)` · `attachImage` · `attachVideo` · `attachDocument` | Atajos de `attach` con el tipo fijado. |
| `send(jid, opts)` / `build(jid, opts)` | Envía / construye el mensaje. Opciones: `forwarded = true`, `includesSubmessages = true`, `quoted`, `quotedParticipant`, `messageId`, `additionalNodes`. |

`media` puede ser un `Buffer`, una URL `http(s)` o una cadena base64. Los adjuntos se **suben al enviar** (en `build`) con `prepareWAMessageMedia`; si la subida falla o el archivo está vacío se lanza un `Error` con el número del adjunto ✅.

### Conversión de Markdown (`markdownToWhatsApp`)

Exportada también como función suelta. Respeta los bloques de código (```` ``` ```` y `` ` ``) sin tocarlos:

| Entrada | Salida |
|---|---|
| `**negrita**`, `__negrita__` | `*negrita*` |
| `*cursiva*` | `_cursiva_` |
| `~~tachado~~` | `~tachado~` |

## Adjuntos

```js
const muse = new sock.AIMuse()
    .addText('Aquí tienes el audio y una foto.')
    .attachAudio(bufferMp3, { title: 'Demo' })
    .attachImage('https://ejemplo.com/foto.jpg', { title: 'Foto', alt: 'Una foto' })
    .attachDocument(bufferPdf, { mimetype: 'application/pdf', filename: 'informe.pdf' })

await muse.send(m.chat.id)
```

| Campo | Por defecto | Descripción |
|---|---|---|
| `type` | `'document'` | `audio`, `image`, `video`, `document`. |
| `mimetype` | detectado | Se detecta por la cabecera del archivo (JPEG, PNG, WebP, MP3, Ogg, MP4/M4A); si no, `audio/mpeg`, `image/jpeg`, `video/mp4` o `application/octet-stream`. |
| `filename` | `<tipo>-<fecha>-<n>.<ext>` | Nombre lógico; también define la ruta `sandbox://workspace/<folder>/<filename>`. |
| `title` | `filename` | Texto que se muestra: `Audio: <título>`, `Photo: …`, `Video: …`, `File: …`. |
| `alt` | `title` | Texto alternativo de la imagen Markdown del `display_text`. |

Con adjuntos, el builder:

- añade una línea por archivo (`Audio: …`) y una nota final *"Media in this message can be viewed in WhatsApp on a device that supports it."*;
- rellena `file_metadata` en el sobre y `unifiedResponseMutation.mediaDetailsMetadataList` en `botMetadata` con las claves de cada archivo;
- quita los `submessages` de texto de respaldo (sin adjuntos pone uno `Response`);
- usa `forwardingScore: 2`, `forwardOrigin: 5` y `botMessageSharingInfo` (sin adjuntos: puntuación 1 y origen 4).

## Qué hereda de AIRich

Todo lo de [AIRich](builders-reference.md#614-suite-interactiva-meta-ai--genai-sockairich): `addTable`, `addImage`, `addSuggest`, `addMap`, `setBotMetadata`, `setMessageContextInfo`, `setUnifiedExtra`, edición en vivo (`id`/`replace`)…

⚠️ La **edición en vivo** (`sendEdit`) es de AIRich y no se ha comprobado con Muse: `AIMuse` sobrescribe `build` y `send`, pero no `buildEdit`/`sendEdit`.

## Notas

- Cada `build` genera identificadores nuevos (`message_id`, `session_id`…) y un `messageSecret` aleatorio.
- `send` devuelve el mensaje construido (con `key`), no solo el ID, y guarda `_lastMessageKey`.
- Editar `aiMuse.builder.js` requiere reiniciar el bot ([hot-reload](architecture.md#límites-del-hot-reload)).
