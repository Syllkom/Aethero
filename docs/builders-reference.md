# Referencia de builders

> **Estado: migrado del README anterior (secciones 6.0–6.16), pendiente de verificar contra el código.** La lista de claves que `sock.sendMessage` reconoce SÍ está verificada en [socket-api.md](socket-api.md). Los nombres de archivo de esta página usaban el formato antiguo (`interactive.builder.js`); hoy son `src/library/builders/*.builder.js`.

## Builders y extensiones del socket

Todas las extensiones descritas en esta sección se inyectan sobre el objeto `sock` de Baileys en `src/library/socket.extensions.js`, ejecutado una vez en `src/core/main.js` justo después de que la conexión abre: `await socketExtensions(sock)`. A partir de ahí, `sock.sendMessage(jid, content, options)` reconoce automáticamente un conjunto de claves especiales en `content` y despacha al *builder* correspondiente — **no es necesario llamar a los builders directamente**, basta con usar `sock.sendMessage` normalmente.

### 6.0. Sistema Avanzado de Botones, Íconos Nativos y Layouts Inline (`mapButtons`)

Todos los menús interactivos (`orderStatusMenu`, `mediaMenu`, `productMenu`, `interactiveMenu`, `locationMenu`) procesan su array `buttons` a través de `mapButtons()` (`src/library/builders/interactive.builder.js`). Este transformador soporta tanto botones convencionales como combinaciones avanzadas de **íconos nativos**, **botones compactos (`iconOnly`)** y **alineación horizontal (`inline`)**.

---

#### A. Tipos de Botones Base (`type`)

| `type` | Botón Nativo (Protocolo) | Parámetros Clave |
|---|---|---|
| `'url'` / `'url_icon'` | `cta_url` | `text`, `url` |
| `'call'` / `'call_icon'` | `cta_call` | `text`, `phone` (o `id`) |
| `'copy'` / `'copy_icon'` | `cta_copy` | `text`, `payload` (código a copiar) |
| `'view_catalog'` / `'catalog_store'` | `automated_greeting_message_view_catalog` | `phone` (o `number`), `productId` (opcional) |
| `'list'` / `'list_icon'` | `single_select` | `text` (título), `sections` (`title`, `rows`) |
| `'reminder'` / `'cancel_reminder'` | `cta_reminder` / `cta_cancel_reminder` | `text`, `id` |
| `'address'` / `'location'` | `address_message` / `send_location` | `text`, `id` |
| `'vcard'` | `vcard_message` | `text`, `vcard` |
| `'galaxy'` / `'flow'` | `galaxy_message` | `flowId`, `text`, `action`, `payload`, `token`, `metadata` |
| `'signup'` / `'contact'` | `inapp_signup` / `request_contact_info` | — |
| `'order_status'` | `order_status` | `referenceId`, `status`, `price`, `currency` |
| *(sin type / `'reply'`)* | `quick_reply` | `text`, `id` |

---

#### B. Íconos Nativos y "Ocultos" (`icon`)

WhatsApp permite asociar íconos nativos a cualquier botón (`quick_reply`, listas o acciones) inyectando la propiedad `icon`.

| Identificador de Ícono (`icon`) | Representación Visual | Descripción |
|---|---|---|
| `'review'` | 👍 *(Like / Pulgar arriba)* | Ideal para calificaciones, feedback o botones de Me Gusta. |
| `'promotion'` | 🏷️ *(Etiqueta de descuento)* | Perfecto para ofertas, códigos promocionales y descuentos. |
| `'default'` | 📄 *(Documento / Hoja)* | Icono estándar de archivo, opciones o lista de texto. |
| `'location'` | 📍 *(Marcador de mapa)* | Para acciones de geolocalización o sucursales. |

Existen dos formas de aplicar estos íconos:
1. **Vía propiedad `icon` directa:**
   ```js
   { type: 'reply', text: 'Me Gusta', id: '.like', icon: 'review' }
   { type: 'reply', text: 'Promoción', id: '.oferta', icon: 'promotion' }
   ```
2. **Vía sufijo `_icon` en el `type`:**
   ```js
   { type: 'list_icon', text: 'Opciones', sections: [...] }
   { type: 'url_icon', text: 'Visitar', url: 'https://...' }
   { type: 'copy_icon', text: 'Copiar', payload: 'CÓDIGO' }
   ```

---

#### C. Modo Solo Ícono (`iconOnly: true`)

Si activas `iconOnly: true` en un botón, el framework sustituye automáticamente el texto visible por un carácter invisible (`\u0000` o `" "`), haciendo que el botón se renderice de forma compacta mostrando únicamente el icono nativo de su acción (como el carrito de catálogo, copiar código o llamada).

```js
// Botón compacto que solo muestra el icono de Catálogo
{ type: 'view_catalog', iconOnly: true, phone: '51999999999' }

// Botón compacto que solo muestra el icono de Copiar
{ type: 'copy', iconOnly: true, payload: 'CÓDIGO123' }
```

---

#### D. Reglas de Distribución Horizontal (`inline`)

WhatsApp cuenta con reglas estrictas de diseño para colocar botones en una sola fila horizontal:

1. **2 Botones en una línea:** Puedes alinear horizontalmente **2 botones de cualquier tipo** (texto normal, URL, reply, etc.) activando `inline: true` en el menú o en los botones.
2. **Hasta 3 Botones en una línea:** WhatsApp **solo** permite agrupar **3 botones en una misma línea** si **todos** ellos tienen `iconOnly: true`. Si alguno contiene texto visible, la interfaz colapsará los botones a disposición vertical.

---

#### E. Ejemplos de Implementación

##### 1. Menú con Flows (Galaxy), Like con ícono y Promoción
```js
await sock.sendMessage(m.chat.id, {
    mediaMenu: {
        image: "https://files.catbox.moe/obz4b4.jpg",
        body: "*🧪 Test de Íconos Nativos*\n\n- Catálogo: type 'view_catalog' 🛍️\n- Me Gusta: icon 'review' 👍\n- Promoción: icon 'promotion' 🏷️",
        footer: "Aethero Engine",
        buttons: [
            { type: 'galaxy', text: 'Abrir Flow / Galaxy', flowId: '1307913409923914' },
            { type: 'reply', text: 'Me Gusta', id: '.like', icon: 'review' },
            { type: 'reply', text: 'Promoción Especial', id: '.oferta', icon: 'promotion' }
        ]
    }
}, { quoted: m.raw })
```

##### 2. Menú con Botón Solo Ícono (`default` tipo hoja) + Promoción
```js
await sock.sendMessage(m.chat.id, {
    mediaMenu: {
        image: "https://files.catbox.moe/obz4b4.jpg",
        body: "Selecciona una de las opciones interactivas:",
        footer: "Aethero Engine",
        buttons: [
            { type: 'galaxy', text: 'Abrir Flow', flowId: '1307913409923914' },
            { type: 'default', iconOnly: true, text: 'Me Gusta', id: '.like', icon: 'default' },
            { type: 'reply', text: 'Promoción Especial', id: '.oferta', icon: 'promotion' }
        ]
    }
}, { quoted: m.raw })
```

##### 3. Menú Completo: URL, Catálogo IconOnly, Copiar IconOnly y Menú Desplegable (List) con Oferta
```js
await sock.sendMessage(m.chat.id, {
    mediaMenu: {
        image: "https://files.catbox.moe/obz4b4.jpg",
        title: "Aethero Store",
        body: "Catálogo interactivo con botones combinados.",
        footer: "Aethero Engine",
        offer: {
            text: "Aethero Latest Version",
            code: "AETHERO2026",
            url: "https://github.com/Syllkom"
        },
        buttons: [
            { type: 'url', text: 'Unirme al Grupo', url: 'https://chat.whatsapp.com/Cpztu5iwvlr7v90C6Y2wPu' },
            { type: 'view_catalog', iconOnly: true, phone: m.sender.number || '51999999999' },
            { type: 'copy', iconOnly: true, text: 'Copiar Código', payload: 'AETHERO2026' },
            { 
                type: 'list', 
                text: 'Ver Opciones', 
                sections: [
                    { 
                        title: 'Principal', 
                        rows: [
                            { title: 'Catálogo Completo', description: 'Explora todos los productos', id: '.catalogo' },
                            { title: 'Soporte', description: 'Contacta con asistencia', id: '.soporte' }
                        ] 
                    }
                ] 
            }
        ]
    }
}, { quoted: m.raw })
```

### 6.1. `orderStatusMenu` — Menú de estado de orden con ofertas e inline

```js
await sock.sendMessage(m.chat.id, {
    orderStatusMenu: {
        title: "Aethero Store",
        subtitle: "Tu pedido está en camino",
        body: "Gracias por tu compra 🛍️",
        footer: "Powered by Aethero",
        image: "https://files.catbox.moe/obz4b4.jpg",   // o Buffer
        inline: true,
        offer: {
            text: "20% OFF hoy",
            url: "https://tutienda.com/oferta",
            code: "AETHERO20",
            expiration: Date.now() + 1000 * 60 * 60 * 24  // 24h
        },
        bottomSheet: {
            title: "Más opciones",
            buttonTitle: "Ver todo"
        },
        buttons: [
            { type: 'order_status', text: 'Ver estado', referenceId: '360', status: 'completed', price: 49.9, currency: 'USD' },
            { type: 'url', text: 'Rastrear pedido', url: 'https://tutienda.com/track/360' },
            { type: 'copy', text: 'Copiar cupón', payload: 'AETHERO20' }
        ]
    }
}, { quoted: m.raw })
```

### 6.2. `mediaMenu` — Menú con imagen/video, bottomSheet y ofertas

```js
await sock.sendMessage(m.chat.id, {
    mediaMenu: {
        title: "Nueva colección",
        subtitle: "Disponible ahora",
        body: "Elige una de las opciones de abajo 👇",
        footer: "Aethero Engine",
        video: "https://files.catbox.moe/ejemplo.mp4",   // o `image:` en su lugar
        bottomSheet: { limit: 2, title: "Catálogo", buttonTitle: "Explorar" },
        offer: { text: "Envío gratis", url: "https://tutienda.com" },
        buttons: [
            { type: 'list', text: 'Ver categorías', sections: [
                { title: 'Ropa', rows: [{ title: 'Camisetas', rowId: 'cat_shirts' }] }
            ]},
            { text: 'Contactar ventas', id: 'contact_sales' }  // quick_reply implícito
        ]
    }
}, { quoted: m.raw })
```

### 6.3. `productMenu` — Tarjeta/menú de producto de tienda

```js
await sock.sendMessage(m.chat.id, {
    productMenu: {
        title: "Camiseta Aethero",
        body: "Edición limitada, 100% algodón",
        footer: "Stock disponible",
        image: "https://files.catbox.moe/camiseta.jpg",
        productId: "SHIRT_001",
        description: "Talla única, envíos a todo el país",
        price: 25.5,
        salePrice: 19.9,           // precio de oferta (opcional)
        currency: "USD",
        retailerId: "Aethero",
        inline: true,
        buttons: [
            { type: 'url', text: 'Comprar ahora', url: 'https://tutienda.com/shirt-001' }
        ]
    }
}, { quoted: m.raw })
```

> **Detalle de implementación:** `productMenu` (al igual que `interactiveMenu`) se envuelve internamente en un `viewOnceMessage` con `messageContextInfo.deviceListMetadataVersion: 2` — esto es exigido por el protocolo de WhatsApp para que las tarjetas de producto/documento con botones nativos se rendericen correctamente en el cliente.

### 6.4. `interactiveMenu` — Menú interactivo con documento adjunto

```js
await sock.sendMessage(m.chat.id, {
    interactiveMenu: {
        title: "Catálogo PDF 2026",
        subtitle: "Descarga nuestro catálogo completo",
        body: "Toca el botón para explorar el documento",
        footer: "Aethero Store",
        document: "https://files.catbox.moe/catalogo.pdf",   // URL o Buffer
        thumbnail: "https://files.catbox.moe/portada.jpg",
        fileName: "Catalogo-2026.pdf",
        mimetype: "application/pdf",
        buttons: [
            { type: 'url', text: 'Ver online', url: 'https://tutienda.com/catalogo' }
        ]
    }
}, { quoted: m.raw })
```

### 6.5. `locationMenu` — Menú interactivo con mapa/ubicación

```js
await sock.sendMessage(m.chat.id, {
    locationMenu: {
        title: "Nuestra tienda física",
        subtitle: "Visítanos",
        body: "Av. Principal 123",
        footer: "Lun-Sáb 9am-8pm",
        mapImage: "https://files.catbox.moe/mapa.jpg",
        locationName: "Aethero Store",
        locationAddress: "Av. Principal 123, Arequipa",
        locationUrl: "https://maps.google.com/?q=-16.4,-71.5",
        thumbnail: "https://files.catbox.moe/mapa-mini.jpg",
        thumbTitle: "Aethero",
        thumbBody: "Toca para ver el mapa",
        buttons: [
            { type: 'location', text: 'Cómo llegar' }
        ]
    }
}, { quoted: m.raw })
```

### 6.6. `cards` — Tarjeta con imagen

```js
await sock.sendMessage(m.chat.id, {
    cards: {
        image: "https://files.catbox.moe/promo.jpg",
        text: "🎉 Promoción especial de la semana",
        footer: "Válido hasta agotar stock",
        buttons: [
            { name: "quick_reply", buttonParamsJson: JSON.stringify({ display_text: 'Quiero más info', id: 'promo_info' }) }
        ]
    }
}, { quoted: m.raw })
```

> A diferencia de los demás menús, `cards.buttons` se pasa **tal cual** al array nativo de botones (sin pasar por `mapButtons`) — espera el formato ya resuelto `{ name, buttonParamsJson }`.

### 6.7. `adMenu` — Anuncio interactivo (registro/`inapp_signup`)

```js
await sock.sendMessage(m.chat.id, {
    adMenu: {
        title: "Anuncio de Aethero",
        body: "▢ Aethero Conectado\n● Sistema en línea con éxito."
    }
}, { quoted: m.raw })
```

`adMenu` es intencionalmente minimalista: siempre genera un único botón nativo `inapp_signup`. Es el mismo builder usado internamente por `src/core/main.js` para la notificación de arranque (`global.config.startupNotification`).

### 6.8. `album` — Envío agrupado nativo de múltiples imágenes/videos

```js
await sock.sendMessage(m.chat.id, {
    album: [
        { type: 'image', data: { url: 'https://files.catbox.moe/1.jpg' }, caption: 'Primera' },
        { type: 'image', data: { url: 'https://files.catbox.moe/2.jpg' } },
        { type: 'video', data: { url: 'https://files.catbox.moe/3.mp4' } }
    ]
}, { caption: 'Álbum completo 📸', quoted: m.raw })
```

- Con **menos de 2 elementos**, el framework degrada automáticamente a un `sock.sendMessage` normal (imagen o video suelto).
- Con **2 o más**, genera un `albumMessage` nativo (protocolo real de "álbum" de WhatsApp) vía `generateWAMessageFromContent` + `relayMessage`, seguido de un mensaje individual por cada media, enlazado mediante `messageContextInfo.messageAssociation.parentMessageKey` — con una pausa de 500ms entre cada envío para respetar el orden de entrega.
- El `caption` de nivel superior (`options.caption`) se aplica solo al **primer** elemento del álbum.


### 6.9. `pollSnapshot` — Estadísticas de encuesta (bonus)

No solicitado explícitamente en el listado inicial de builders, pero presente y funcional en `interactive.builder.js`. Genera un `pollResultSnapshotMessage` (tarjeta de resultados de encuesta, sin ser una encuesta interactiva real):

```js
await sock.sendMessage(m.chat.id, {
    pollSnapshot: {
        title: "Resultados de la encuesta",
        stats: [
            { name: "Opción A", value: 12 },
            { name: "Opción B", value: 7 }
        ]
    }
}, { quoted: m.raw })
```


### 6.10. `locationButtons` / `buttonsMenu` — Botones compactos con cabecera multimedia (Estilo Telegram)

Genera un mensaje basado en el protocolo nativo `buttonsMessage` con cabecera de tipo ubicación (`headerType: 6`), renderizando una tarjeta superior con imagen/mapa translúcido y botones horizontales compactos distribuidos en fila (idénticos a los botones inline de Telegram).

A diferencia de los menús interactivos complejos (`interactiveMessage`), este formato procesa botones directos de acción rápida (`type: 1`) que envían el comando o texto de `buttonId` inmediatamente al presionarlos.

```js
await sock.sendMessage(m.chat.id, {
    locationButtons: {
        title: "Aethero Downloader",
        subtitle: "© Syllkom Engine",
        image: "https://files.catbox.moe/obz4b4.jpg", // URL o Buffer (redimensionado a 300px automáticamente)
        body: "❍⌇─➭ *Youtube-Downloader*\n\nSelecciona el formato de descarga abajo:",
        footer: "© Aethero Framework",
        buttons: [
            { text: "Audio", id: ".ytae https://youtube.com/watch?v=..." },
            { text: "Vídeo", id: ".play2e https://youtube.com/watch?v=..." }
        ]
    }
}, { quoted: m.raw })
```

#### Parámetros reconocidos

| Clave | Tipo | Descripción |
|---|---|---|
| `title` / `name` | `string` | Título en negrita dentro de la barra azul superior. |
| `subtitle` / `address` | `string` | Subtítulo o descripción secundaria en la barra superior. |
| `image` | `string \| Buffer` | Imagen de portada. El builder la procesa automáticamente con `sock.resizePhoto({ scale: 300 })`. |
| `body` / `text` | `string` | Cuerpo de texto del mensaje. |
| `footer` | `string` | Texto del pie de página (gris claro). |
| `buttons` | `array` | Lista de botones `{ text, id }` (o `{ displayText, buttonId }`). |

> **Nota:** Puedes usar indistintamente la clave `locationButtons` o su alias `buttonsMenu` dentro de `sock.sendMessage`.


### 6.10.1 Mensajes de Comercio Directos (`commerce.builder.js`)

Además de los menús interactivos anteriores, `sock.sendMessage` reconoce cuatro claves de "comercio directo" que generan los tipos de mensaje **nativos** de WhatsApp Business (`productMessage`, `orderMessage`, tarjetas de pago e invoice vía `interactiveMessage`):

```js
// Tarjeta de producto de catálogo real
await sock.sendMessage(jid, {
    catalog: {
        id: "PROD_001",
        title: "Camiseta Aethero",
        body: "100% algodón",
        image: "https://files.catbox.moe/camiseta.jpg",
        currency: "USD",
        price: 25.5,
        retailerId: "Aethero",
        url: "https://tutienda.com/shirt"
    }
})

// Tarjeta de orden/pedido
await sock.sendMessage(jid, {
    order: {
        id: "ORD_2026_001",
        title: "Pedido #001",
        text: "Tu pedido fue confirmado",
        image: "https://files.catbox.moe/orden.jpg",
        itemCount: 3,
        price: 89.9,
        currency: "USD"
    }
})

// Solicitud de pago (PIX / método estático)
await sock.sendMessage(jid, {
    payment: {
        amount: 5000,               // en centavos (offset: 100)
        merchant: "Aethero Store",
        key: "pagos@aethero.com",
        currency: "BRL",
        body: "Pago de tu pedido"
    }
})

// Factura/invoice con botón "review_and_pay"
await sock.sendMessage(jid, {
    invoice: {
        title: "Factura #INV-001",
        subtitle: "Vence en 3 días",
        body: "Detalle de tu compra",
        image: "https://files.catbox.moe/factura.jpg",
        price: 25.5,
        currency: "USD",
        orderId: "INV_2026_001",
        itemName: "Camiseta Aethero",
        itemCount: 1
    }
}, { quoted: m.raw, mentions: [] })
```

### 6.11. Contextos Falsos (`fakeContext.builder.js`)

A diferencia de los builders anteriores (que **envían** un mensaje), los "contextos falsos" **construyen un objeto de mensaje citable** (`{ key, message }`) sin enviarlo — se usan como valor de `options.quoted` en cualquier `sock.sendMessage()`, simulando que el bot responde a una tarjeta de orden, catálogo, pago, invoice o enlace que en realidad nunca fue enviada al chat. Se acceden directamente sobre `sock`:

```js
// Cita falsa de una "orden" — usado internamente por el propio framework
// para la notificación de arranque (src/core/main.js)
const fakeQ = await sock.fakeOrder(m.chat.id, {
    orderId: "AETHERO_V3",
    itemCount: 374,
    message: "Powered by Syllkom",
    orderTitle: "Aethero Store",
    price: 374,
    currency: "USD",
    image: "https://files.catbox.moe/obz4b4.jpg"
})

await sock.sendMessage(m.chat.id, {
    text: "Tu pedido ha sido despachado ✅"
}, { quoted: fakeQ })
```

```js
// Cita falsa de catálogo
const fakeCat = await sock.fakeCatalog(m.chat.id, {
    id: "P1", title: "Producto demo", body: "Descripción demo",
    price: 10, currency: "USD", image: "https://files.catbox.moe/demo.jpg"
})
await sock.sendMessage(m.chat.id, { text: "¿Te interesa este producto?" }, { quoted: fakeCat })
```

```js
// Cita falsa de solicitud de pago
const fakePay = await sock.fakePayment(m.chat.id, {
    price: 15, currency: "USD", message: "Pago pendiente"
})
await sock.sendMessage(m.chat.id, { text: "Recuerda completar tu pago" }, { quoted: fakePay })
```

```js
// Cita falsa de invoice
const fakeInv = await sock.fakeInvoice(m.chat.id, {
    title: "Factura demo", body: "Detalle", price: 20, currency: "USD",
    itemName: "Servicio Aethero"
})
await sock.sendMessage(m.chat.id, { text: "Tu factura está lista" }, { quoted: fakeInv })
```

```js
// Cita falsa de enlace con vista previa personalizada
const fakeLnk = await sock.fakeLink(m.chat.id, {
    url: "https://github.com/Syllkom",
    title: "Repositorio de Aethero",
    body: "Framework Event-Driven para WhatsApp",
    image: "https://files.catbox.moe/preview.jpg"
})
await sock.sendMessage(m.chat.id, { text: "Revisa este enlace" }, { quoted: fakeLnk })
```

### 6.12. `sock.sendSticker()` — Stickers WebP con EXIF personalizado

```js
await sock.sendSticker(m.chat.id, {
    sticker: { url: "https://files.catbox.moe/imagen.jpg" },   // o { sticker: Buffer }
    mediaType: 'image'          // 'image' | 'video' (video/gif animado → webp animado)
}, m.raw, {
    packname: "Aethero Stickers",
    author: "Syllkom",
    categories: ["🤖", "⚡"]
})
```

Internamente convierte el buffer a WebP 512×512 vía `fluent-ffmpeg` (`src/library/media/mediaConverter.js`) — para video recorta a los primeros 5 segundos, 15 FPS, sin audio (`-an`) y en loop — y luego incrusta el EXIF `sticker-pack-name` / `sticker-pack-publisher` / `emojis` usando `node-webpmux`.

```js
// Ejemplo de comando ".s" que convierte la imagen/video citado en sticker
export default {
    command: true, case: ['sticker', 's'],
    script: async (m, { sock }) => {
        const quotedMedia = m.quoted?.content
        if (!quotedMedia?.isMedia) return m.reply('Cita una imagen o video corto.')

        const buffer = await quotedMedia.download()
        await sock.sendSticker(m.chat.id, {
            sticker: buffer,
            mediaType: quotedMedia.mimeType.startsWith('video') ? 'video' : 'image'
        }, m.raw, { packname: 'Aethero', author: m.sender.name })
    }
}
```


### 6.13. Otras utilidades inyectadas sobre `sock`

| Método | Firma | Descripción |
|---|---|---|
| `sock.Baileys()` | `async () => module` | Devuelve el módulo `@whiskeysockets/baileys` completo vía `import()` dinámico (útil para acceder a `proto`, `WAMessageStubType`, etc. sin un import estático). |
| `sock.getBuffer(url)` | `async (string \| Buffer) => Buffer` | Descarga cualquier URL como `Buffer` vía `axios` (o la devuelve tal cual si ya es un `Buffer`). Si falla, devuelve `Buffer.alloc(0)` (nunca lanza). |
| `sock.downloadMedia(message, type)` | `async (rawMessage, 'buffer'\|'stream') => Buffer` | Wrapper sobre `downloadMediaMessage` de Baileys con **reintento automático** ante error `429` (espera 1.5s y reintenta una vez). |
| `sock.resizePhoto({ image, scale, result, fit })` | `async (opts) => Buffer \| string` | Redimensiona una imagen vía `Jimp`. `fit: 'cover'` (por defecto) recorta a cuadrado; `fit: 'contain'` escala sin recortar. `result: 'base64'` devuelve string en vez de `Buffer`. Ante error, devuelve un PNG transparente de 1×1 en vez de lanzar. |
| `sock.generateWMContent(opts)` | `(opts) => Promise` | Alias directo de `generateWAMessageContent` de Baileys, preconfigurado con `upload: sock.waUploadToServer`. Es la base que usan internamente todos los builders para subir imágenes/videos/documentos. |
| `sock.sendWAMContent(jid, message, options)` | `async (...) => result` | Genera un mensaje vía `generateWAMessageFromContent` y lo despacha directamente con `sock.relayMessage`, con un `messageId` autogenerado. |
| `sock.profilePictureUrl(jid, type)` | `async (jid, 'image'\|'preview') => url` | **Reimplementado** (no es el método nativo de Baileys): construye manualmente una consulta XML `iq` (`xmlns: 'w:profile:picture'`) — soporta JIDs `@lid` y `@g.us` vía el atributo `target`, con timeout de 4s. Lanza `'Foto privada o inexistente'` si no hay resultado (por eso en `m.chat`/`m.bot`/`m.sender` siempre se envuelve en `.catch(() => 'https://files.catbox.moe/obz4b4.jpg')`). |
| `sock.updateProfilePicture` / `sock.groupUpdateProfilePicture` | *(alias)* | Apuntan a la **misma** función que `sock.profilePictureUrl` (reemplazo total del comportamiento nativo de Baileys para estos tres nombres). |
| `sock.getJSON(url)` | `async (url) => object \| 0` | Petición GET vía `got` con `timeout: 10s` y 2 reintentos automáticos. Devuelve `0` (no `null`) si falla. |
| `sock.loadMessage(jid, id)` | `async (jid, id) => rawMessage \| null` | Busca un mensaje histórico por `id` dentro del shard `@history/<jid>/<senderId>` — requiere `global.config.saveHistory === true`. Devuelve `null` si el historial está desactivado o no se encuentra. |
| `sock.relayMessage` *(interceptado)* | — | Antes de delegar al `relayMessage` original de Baileys, inyecta el nodo `{ tag:'bot', attrs:{ biz_bot:'1' } }` en chats privados si `global.config.iconAI === true`. |
| `sock.sendMessage` *(interceptado)* | — | Punto central de despacho: sanea `options.quoted` (acepta objetos con `.raw` del framework, elimina citados sin `.key` válido), enruta las claves especiales de esta sección, e inyecta el nodo `bot` igual que `relayMessage` cuando corresponde. Si `content` no coincide con ninguna clave especial, delega al `sendMessage` original de Baileys sin modificar el comportamiento estándar. |



### 6.14. Suite Interactiva Meta AI / GenAI (`sock.AIRich`)

`sock.AIRich` es un constructor fluido que permite generar mensajes nativos de **Meta AI / GenAI** (`botForwardedMessage` + `richResponseMessage`). Incluye omisión automática de advertencias de seguridad mediante generación de certificados criptográficos (`verificationMetadata`), resaltado de sintaxis, carruseles sociales y renderizado de aplicaciones Webview HTML completas.

#### A. Inicialización y Envío Básico
```javascript
const rich = new sock.AIRich()
    .setTitle('Aethero AI Engine')
    .addBanner('https://i.ibb.co/banner.jpg')
    .addText('*Analisis de Datos*\n- Estado: Completado\n==Texto resaltado en amarillo==')
    .setFooter('Aethero Engine')

await rich.send(m.chat.id)
```

#### B. Catálogo de Métodos y Primitivas

| Método | Primitiva Protocolo | Parámetros y Descripción |
|---|---|---|
| `addBanner(url, opts)` | `GenAIImagePrimitive` | Renderiza una imagen de cabecera limpia de borde a borde sin barras de carga. |
| `addProgressStatus(title, opts)` | `GenAIBotProgressStatusPrimitive` | Barra de estado con efecto de brillo/progreso (`isInProgress: true/false`, `icon`: p. ej. `'THINKING'`; por defecto `null`). |
| `addSteps(entries, opts)` | `GenAIMetadataTextPrimitive` + `GenAIStepThoughtEntry` | Línea de texto que abre una hoja **Steps** con pasos de razonamiento (título, descripción, fuentes e imágenes). Ver sección D. |
| `addStepsProgress(entries, opts)` | `GenAIBotProgressStatusPrimitive` + `GenAIStepThoughtEntry` | Igual que `addSteps`, pero el disparador es una barra de estado en curso con icono `THINKING`. Ver sección D. |
| `addText(text, opts)` | `GenAIMarkdownTextUXPrimitive` | Texto con formato Markdown, resaltado amarillo `==texto==` (sin llaves) y enlaces `[Texto](url)` o `[Texto](!url)`. |
| `addHtml(html, opts)` | `GenAIaeacdsnwHtmlPrimitive` | Ejecuta aplicaciones y juegos interactivos en HTML/CSS/JS con Web Audio API y Canvas dentro del chat. |
| `addCode(lang, code, opts)` | `GenAICodeUXPrimitive` | Bloque de código con tokenizador y resaltado sintáctico automático para JS, TS, Python, Java, C++, Rust, etc. |
| `addTable(array, opts)` | `GenAITableUXPrimitive` | Tabla estructurada a partir de un arreglo bidimensional `[['Cabecera 1', 'Cabecera 2'], ['Dato 1', 'Dato 2']]`. |
| `addCitations(text, list, opts)` | `GenAISearchCitationItem` | Texto con píldoras de citas interactivas `{{IE_CITE_0}}[1]{{/IE_CITE_0}}` y fuentes vinculadas. |
| `addSource(sources, opts)` | `GenAISearchResultPrimitive` | Tarjetas de resultados de búsqueda con favicons y enlaces de referencia ("Ver detalles"). |
| `addSingleProduct(product, opts)` | `GenAIProductItemCardPrimitive` | Tarjeta de producto individual horizontal con imagen, precio actual y precio original tachado. |
| `addProduct(array, opts)` | `GenAIProductItemCardPrimitive` | Carrusel horizontal (`HScroll`) de productos comerciales. |
| `addSocialCards(cards, opts)` | `GenAIPostPrimitive` | Carrusel deslizable de publicaciones para Pinterest, Instagram o TikTok con insignias oficiales. |
| `addReels(reels, opts)` | `GenAIReelPrimitive` | Carrusel deslizable de Reels de video con avatar, contador de likes y reproductor. |
| `addSystemWidgets(widgets, opts)` | `GenAI3PExtWidgetPrimitive` | Cuadrícula de widgets con botones de acción y comandos rápidos (`.menu`, `.play`, etc.). |
| `addImageButton(logo, opts)` | `GenAIActionRowLayoutViewModel` | Fila interactiva con botón central de enlace (`OPEN_URL`) y logotipos circulares en LaTeX `[Logo 1] [Boton] [Logo 2]`. |
| `addCompactEntity(entities, opts)` | `GenAICompactEntityPrimitive` | Tarjetas de acción directa para unirse a grupos (`GROUP`), seguir personas (`PERSON`) o agendar eventos. |
| `addSuggest(array, opts)` | `GenAIFollowUpSuggestionPillPrimitive` | Fila de sugerencias interactivas tipo píldora. |
| `addTip(text, opts)` | `GenAIMetadataTextPrimitive` | Caja de consejo informativa con prefijo de sistema. |
| `addFOAText(text, opts)` | `FOATextPrimitive` | Texto en formato de anuncio/FOA. |
| `addMap(lugares, opts)` | `GenAIMapPrimitive` | Mapa estático de uno o varios lugares, con dirección, categoría y horario. Ver sección E. |
| `addLabel(texto, opts)` | `GenAILabelPrimitive` | Etiqueta de color (`variant`, observado: `'NEGATIVE'`). |
| `addPriceCarousel(items, opts)` | HTML (`GenAIaeacdsnwHtmlPrimitive`) | Carrusel de tarjetas de precio que se desliza solo. Ver sección F. |
| `addAudioPlayer(audio, opts)` | HTML | Audio de fondo en bucle (WebAudio), sin interfaz. Ver sección F. |
| `addAlert(textos, opts)` | HTML | `alert()` nativo del visor. Ver sección F. |
| `addEmbeddedScreen(titulo, tabs, opts)` | `FOAEmbeddedScreenContentTabbed` | Pantalla embebida con pestañas (HTML y/o pasos). Ver sección G. |
| `addBottomSheet(tabs, opts)` · `addFullScreenApp(html, opts)` | | Hoja inferior / aplicación a pantalla completa. ⚠️ Existen en el código; sin documentar en detalle ni verificar. |

#### C. Edición Progresiva en Vivo (Live Streaming)
`AIRich` permite enviar un mensaje y editarlo progresivamente en tiempo real mediante `protocolMessage` tipo 14 sin enviar mensajes nuevos ni emitir notificaciones sonoras molestas:

```javascript
const rich = new sock.AIRich()
    .setTitle('Aethero Stream')
    .addProgressStatus('FASE 1: PROCESANDO...', { id: 'status', isInProgress: true })
    .addText('Iniciando inferencia...', { id: 'content' })

await rich.send(m.chat.id)

await new Promise(r => setTimeout(r, 1500))

rich.addProgressStatus('FASE 2: GENERANDO CODIGO...', { replace: 'status', isInProgress: true })
rich.addCode('javascript', 'const test = true', { id: 'code_block' })
await rich.sendEdit()

await new Promise(r => setTimeout(r, 2000))

rich.addProgressStatus('COMPLETADO', { replace: 'status', isInProgress: false })
rich.addSuggest(['.menu', '.ping'])
await rich.sendEdit()
```

#### D. Pasos de razonamiento ("Steps")

Dos variantes del mismo rich: un mensaje de `AIRich` que, al tocarlo, abre una hoja inferior **Steps** con una lista de pasos. Cada paso puede tener descripción, enlaces a fuentes (píldoras con favicon) e imágenes.

```javascript
const rich = new sock.AIRich().addSteps([
    'Buscando información',                                   // solo título
    { header: 'Analizando', body: 'Comparando resultados' },  // con descripción
    {
        header: 'Fuentes',
        body: 'Revisé dos páginas',
        sources: [
            'https://github.com',                             // solo URL: título y favicon automáticos
            { url: 'https://en.wikipedia.org/wiki/Coffee', title: 'Coffee — Wikipedia' }
        ]
    },
    { header: 'Resultado', body: 'Con imagen', images: ['https://ejemplo.com/foto.jpg'] }
])

await rich.send(m.chat.id)
```

**Variante con progreso.** El disparador es una barra de estado en curso con icono `THINKING` (precedida de un texto vacío):

```javascript
await new sock.AIRich()
    .addStepsProgress(pasos, { title: 'Pensando…' })
    .send(m.chat.id)
```

**Forma de cada paso (`entries`)**

| Campo | Tipo | Descripción |
|---|---|---|
| `header` (o `title`) | `string` | **Obligatorio.** Título del paso. |
| `body` (o `description`) | `string` | Descripción bajo el título. |
| `sources` | `(string \| object)[]` | `{ url, title?, favicon? }`. Si pasas solo la URL, el título es el dominio y el favicon `<origen>/favicon.ico`. |
| `images` | `(url \| Buffer \| object)[]` | `{ url, name?, width?, height?, previewWidth?, previewHeight?, mimeType? }`. Por defecto 800×450 (vista previa) y 1600×900 (completa), `image/jpeg`. Un `Buffer` se sube a WhatsApp. |

Un paso puede combinar `body`, `sources` e `images` a la vez. `entries` puede ser un solo paso o un arreglo; si está vacío o falta algún `header`, lanza `TypeError`.

**Opciones comunes**

| Opción | Por defecto | Descripción |
|---|---|---|
| `title` | `'full step'` | Texto del disparador. |
| `screenTitle` | `'Thoughts'` | Título de la hoja. |
| `tabId` / `tabHeader` | `'steps'` / `'Steps'` | Identificador y rótulo de la pestaña. |
| `resolveUrl` | `false` | Descarga las imágenes por URL y las sube a WhatsApp. |
| `contextInfo` | valores probados | Sobrescribe el `contextInfo` del mensaje; `false` no aplica ninguno. Por defecto: `isForwarded`, `forwardingScore: 3`, `forwardOrigin: 4`, `botJid '259786046210223@bot'` y `botMessageSharingInfo`. |
| `id`, `replace` | | Como en el resto de métodos (`addSteps` admite además `insertAt`). |
| `isInProgress`, `icon` | `true`, `'THINKING'` | Solo `addStepsProgress`. |

Detalles:

- Llamar otra vez con el mismo `tabId` **reemplaza** la hoja anterior en lugar de duplicarla, así puedes ir añadiendo pasos con `sendEdit()`.
- En `addStepsProgress`, usa `replace: 'id'` para sustituir la barra de estado sin añadir otro texto vacío.
- El `contextInfo` por defecto se aplica a **todo** el mensaje; si combinas estos riches con otros contenidos de `AIRich`, esos valores también se usan.
- ⚠️ El payload generado coincide con el JSON probado, pero la renderización final depende de la versión de WhatsApp del destinatario.


> **Nota de versión.** `addMap` y `addAlert`, y el tratamiento de `==texto==` en el texto de respaldo, llegan con la actualización de `src/library/builders/aiRich.builder.js` de diciembre. Si tu copia del builder no los tiene, añade ese archivo antes de usar los ejemplos de abajo.

#### E. Mapas (`addMap`) ⚠️

Cada lugar genera un `GenAIMapPrimitive` con mapa estático (claro y oscuro), dirección, categoría y, si das `hours`, horario. El formato se copió de un mensaje real de WhatsApp (verificado contra ese volcado ✅); **no** se ha probado con coordenadas arbitrarias ni sin horario ⚠️.

```javascript
await new sock.AIRich()
    .addMap({
        name: 'Plaza de Armas',
        latitude: -12.0464,
        longitude: -77.0306,
        address: { street: 'Jr. de la Unión', locality: 'Lima', region: 'Lima', country: 'PE' },
        description: 'Plaza principal del centro histórico.',
        category: 'Landmark & Historical Place',
        hours: { open: '09:00', close: '22:30' },
        timezone: 'America/Lima',
        caption: 'Te espero en ==la Plaza de Armas==.'
    }, { zoom: 15 })
    .send(m.chat.id)
```

Varios lugares: pasa un arreglo (cada uno genera su propio mapa, en orden).

| Campo del lugar | Descripción |
|---|---|
| `name` | **Obligatorio.** |
| `latitude`, `longitude` | **Obligatorios** (±90 / ±180); si no, `TypeError`. |
| `address` | Texto (`street`) o `{ street, locality, region, country, postal_code }`. |
| `description`, `category` | Por defecto `''` y `Landmark & Historical Place`. |
| `hours` | `true` o `'24h'` (todo el día), `{ open, close }` (todos los días) o un arreglo de 7 elementos (domingo=0 … sábado=6; `null` = cerrado). Formato `'HH:MM'`. |
| `timezone` | Zona del lugar para decidir si está abierto ahora (por defecto la del sistema). Solo si hay horario y está abierto ahora se envía `opening_status: 'OPEN'`. |
| `caption` | Texto Markdown que se envía **antes** del mapa (admite `==amarillo==`). |
| `motivation`, `id` | Texto interno de motivo (por defecto la caption o el nombre) e identificador numérico del lugar (aleatorio si no lo das). |

Opciones: `zoom = 13`, `language = 'es_CO'`, `size = '600x400'`, `hyperlink`/`citation`/`latex` (para la caption), `id`, `replace`, `insertAt`. `replace` solo se admite con un lugar sin caption.

#### F. Ayudantes HTML (carrusel, audio, alerta) ⚠️

Son primitivas HTML. El HTML de los mensajes reales en los que se basan no usa red, por eso imágenes y audio se incrustan como `data:` (máx. 3 MB por archivo; en `addAudioPlayer` se cambia con `maxBytes`).

```javascript
// Carrusel de precios: hasta 6 tarjetas, se desliza solo (seconds por tarjeta)
await new sock.AIRich()
    .addPriceCarousel([
        { title: 'Auriculares', brand: 'Aethero Store', price: 'S/ 89', oldPrice: 'S/ 120', image: 'https://ejemplo.com/a.jpg' },
        { title: 'Teclado', price: 'S/ 150', image: bufferJpg }
    ], { seconds: 4 })
    .send(m.chat.id)

// Audio de fondo (webm/ogg/mp3), en bucle y sin reproductor visible
await new sock.AIRich()
    .addText('Música de fondo 🎶')
    .addAudioPlayer(bufferWebm, { mimetype: 'audio/webm', volume: 0.35, loop: true })
    .send(m.chat.id)

// Cuadros de alerta nativos (el sistema dibuja el cuadro)
await new sock.AIRich().addAlert(['Hola', 'Segundo aviso'], { delay: 800, gap: 400 }).send(m.chat.id)
```

- `addPriceCarousel` es **asíncrono** (descarga las imágenes): usa `await`. `items`: `{ title, brand?, price, oldPrice?, image }`; `image` admite URL, ruta, `Buffer` o `data:`. Con un solo ítem no se anima. Si una imagen falla, la tarjeta queda sin foto.
- `addAudioPlayer` también es asíncrono. El audio intenta arrancar al cargar y, si no pudo, al primer toque (`click`/`touchstart`/`pointerdown`). ⚠️ No está verificado si suena sin tocar: depende del visor de WhatsApp.
- `addAlert`: el título (`JavaScript`) y el botón (`Aceptar`) los pone el sistema y **no se pueden cambiar**; solo el texto (máx. 10 mensajes, 500 caracteres cada uno). Cada alerta bloquea el chat hasta aceptarla: úsalas con moderación.
- `addHtml(html, { trustedSources, id, replace, insertAt })` es la primitiva base si quieres tu propio HTML.

#### G. Extras de bajo nivel

| Método | Descripción |
|---|---|
| `setBotMetadata(obj)` | Mezcla campos extra en `messageContextInfo.botMetadata` (`capabilityMetadata`, `richResponseSourcesMetadata`…). |
| `setMessageContextInfo(obj)` | Mezcla campos en `messageContextInfo` (`limitSharingV2`, `threadId`…). |
| `setUnifiedExtra(obj)` | Mezcla campos en el JSON `unified_response` (p. ej. `passthrough_payload`). |
| `addEmbeddedScreen(titulo, tabs)` | `tabs: [{ id, header, html?, url?, steps? }]`. Es la base de `addSteps`/`addStepsProgress`. |
| `addLabel(texto, { variant })` | Etiqueta de color. |

Los tres `set*` devuelven la instancia (encadenables) y lanzan `TypeError` si no les pasas un objeto plano.

#### H. Resaltado amarillo

`==texto==` (sin llaves) funciona en `addText` ✅ (comprobado con un mensaje real) y en la `caption` de `addMap` (misma ruta de código). El texto de respaldo (`submessages`) se envía **sin** los `==`, y cuando el texto contiene `==` se manda `inline_entities: []` como hace WhatsApp. La forma antigua `=={texto}==` ya no hace falta.

#### I. Muse

Para mensajes con archivos adjuntos estilo Muse/Jarvis, ver [Muse](muse.md).

### 6.16. Creador de Sticker Packs Oficiales (`content.stickerPack`)

Permite empaquetar conjuntos de stickers WebP / Lottie en un archivo `.zip` con compresión `STORE`, generar miniaturas e íconos de bandeja (`tray_icon.webp` y JPEG de 252×252 píxeles mediante Jimp) y subirlos directamente a los servidores MMS de WhatsApp (`/mms/sticker-pack`) despachando un `stickerPackMessage` nativo.

```javascript
await sock.sendMessage(m.chat.id, {
    stickerPack: {
        name: 'Aethero Pack Oficial',
        publisher: 'Orwyth',
        description: 'Pack de stickers interactivos',
        stickers: [
            bufferSticker1,
            'https://ejemplo.com/sticker2.webp',
            { buffer: bufferSticker3, isAnimated: true }
        ]
    }
}, { quoted: m.raw })
```

### 6.17. Sticker con audio (`content.audioSticker`) ⚠️ experimental

Envía un **sticker que lleva un audio incrustado**: una imagen WebP y un audio, cifrados y subidos por separado, referenciados desde un campo protobuf propio (`134`) de `proto.Message`. No requiere `.proto` externo; usa las definiciones de Baileys y ffmpeg.

```javascript
await sock.sendMessage(m.chat.id, {
    audioSticker: {
        audio: bufferOUrlORuta,     // cualquier formato que ffmpeg lea
        sticker: bufferOUrlORuta,   // cualquier imagen o un WebP animado
        maxSeconds: 10              // opcional: recorta el audio a N segundos
    }
})
```

| Campo | Tipo | Descripción |
|---|---|---|
| `audio` | `Buffer \| string` | Buffer, URL `http(s)` o ruta local. Un Ogg se envía tal cual **salvo** que uses `maxSeconds`; cualquier otro formato se convierte (ver abajo). |
| `sticker` | `Buffer \| string` | Buffer, URL o ruta. Una imagen se convierte a WebP 512×512 (primer fotograma, centrado, relleno transparente). **Un WebP animado se envía sin tocar**, conservando la animación. |
| `maxSeconds` | `number` | Opcional. Recorta el audio (y fuerza su recodificación aunque ya sea Ogg). Úsalo con stickers animados para que audio e imagen terminen a la vez. |

#### Cómo se prepara el audio

Una nota de voz real de WhatsApp tiene un Ogg/Opus muy concreto: `OpusHead` + `OpusTags` (fabricante `WhatsApp`, sin comentarios), serie 0, paquetes de 120 ms y páginas al estilo libogg. El Ogg que crea ffmpeg es válido pero distinto (fabricante `Lavf`, comentario `encoder`, serie aleatoria, paquetes de 20 ms), y con él WhatsApp mostraba *"No se pudo reproducir el sonido del sticker"*. Por eso el builder hace dos pasos:

1. ffmpeg: Opus mono, 48 kHz, `-b:a 40k -application audio -frame_duration 120`.
2. `normalizeOpusOgg()` (exportada de `audioSticker.builder.js`) reempaqueta el resultado al formato de WhatsApp, con CRC de Ogg y flag EOS correctos. El audio decodificado es idéntico.

Además, el mensaje de audio lleva `seconds` (se calcula de la última marca de posición del Ogg), igual que los mensajes reales.

#### Stickers animados (video con su audio)

El sticker animado debe pesar poco (WhatsApp documenta 500 KB; se han visto 796 KB funcionando, así que no es un límite duro). `videoWebp` de `src/library/media/mediaConverter.js` se encarga:

```javascript
import { videoWebp } from '../../library/media/mediaConverter.js'

const video = await m.getQuotedMedia()
const sticker = await videoWebp(video, { packname: 'Aethero', author: 'Orwyth', seconds: 10 })
await sock.sendMessage(m.chat.id, { audioSticker: { audio: video, sticker, maxSeconds: 10 } })
```

| Opción de `videoWebp` | Por defecto | Descripción |
|---|---|---|
| `seconds` | `10` | Duración máxima del sticker. Antes estaba fija en 5 s. |
| `maxBytes` | `500 * 1024` | Peso objetivo. Si el WebP lo supera, se reintenta con perfiles más ligeros. |
| `packname`, `author`, `categories` | `Aethero`, `Engine`, `['🤖']` | Metadatos EXIF del sticker. |

Perfiles de compresión (de mejor a peor): `15 fps / q65`, `12 / 50`, `10 / 40`, `8 / 30`, `6 / 22`. Los videos de más de 10 s empiezan en el segundo perfil y los de más de 30 s en el cuarto. Si ni el último cabe, devuelve el resultado igualmente (puede superar `maxBytes`). Los archivos temporales van en `os.tmpdir()`, no en `storage/temp`.

Para un sticker **estático con el audio de un video**, pasa el mismo video en `sticker` y en `audio`: el builder toma el primer fotograma con ffmpeg. Es lo que hace `.sticker audio foto` en el plugin de la rama `essentials`.

#### Detalles

- Falta `audio` o `sticker` → `TypeError`. Archivo ilegible, URL con error HTTP o fallo de ffmpeg → `Error` con el motivo. Un video sin pista de audio falla en ffmpeg.
- Usa el ffmpeg que resuelve `src/library/media/ffmpegResolver.js`; cada conversión tiene un límite de 60 s.
- Los medios cifrados se suben con `sock.waUploadToServer`.
- El campo `134` se escribe con un parche **único** sobre `proto.Message.encode` (se instala al primer uso). Solo actúa sobre los mensajes de este builder, así que no altera ningún otro envío; es seguro con envíos concurrentes.
- No admite `quoted`.
- Devuelve el ID del mensaje, como `relayMessage`.
- Para preparar el mensaje sin enviarlo: `buildAudioSticker(sock, jid, data)` (exportado) devuelve `{ message, nodes, info }`.
- Los stickers animados reales también llevan `firstFrameLength`/`firstFrameSidecar`; el builder **no** los genera (el algoritmo no está documentado) ⚠️.

⚠️ Es un formato no oficial. La codificación y el Ogg están verificados con pruebas offline (ver `AUDIT.md`); que se **reproduzca** en WhatsApp depende de la versión del destinatario, y enviar protobuf no estándar puede acarrear riesgo para la cuenta. Pruébalo primero con un número secundario.

### 6.18. Muse (`sock.AIMuse`)

Variante de AIRich con archivos adjuntos (audio, imagen, video, documento). Ver [Muse](muse.md).
