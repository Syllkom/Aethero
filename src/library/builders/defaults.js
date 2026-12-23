// ./library/builders/defaults.js
//
// Builders que trae Aethero. El ORDEN de registro es la prioridad.

import { registerBuilder } from '../builderRegistry.js'

import { buildCatalog, buildOrder, buildPayment, buildInvoice, buildProductList } from './commerce.builder.js'
import {
    buildLocationMenu, buildInteractiveMenu, buildCards, buildMediaMenu, buildPollSnapshot,
    buildProductMenu, buildAdMenu, executeAlbumMessage, buildOrderStatusMenu,
    buildLocationButtons, buildPairedMedia
} from './interactive.builder.js'
import { sendStickerPack } from './stickerPack.builder.js'
import { AIRich } from './aiRich.builder.js'
import { AIMuse } from './aiMuse.builder.js'
import { buildRichLink } from './richLink.builder.js'
import { buildAudioSticker } from './audioSticker.builder.js'

let done = false

export function registerDefaultBuilders() {
    if (done) return
    done = true

    const relay = (name, keys, build, description = '') =>
        registerBuilder({ name, keys, kind: 'relay', build, description })

    relay('invoice', 'invoice', buildInvoice)
    relay('catalog', 'catalog', buildCatalog)
    relay('order', 'order', buildOrder)
    relay('productList', ['productList', 'listProducts'], buildProductList)
    relay('payment', 'payment', buildPayment)

    registerBuilder({
        name: 'album',
        keys: 'album',
        kind: 'custom',
        description: 'Álbum de imágenes/videos',
        run: ({ sock, jid, data, options, globalNodes }) => {
            options.additionalNodes = globalNodes.length > 0 ? globalNodes : undefined
            return executeAlbumMessage(sock, jid, data, options)
        }
    })

    relay('locationMenu', 'locationMenu', buildLocationMenu)
    relay('interactiveMenu', 'interactiveMenu', buildInteractiveMenu)
    relay('mediaMenu', 'mediaMenu', buildMediaMenu)
    relay('cards', 'cards', buildCards)
    relay('productMenu', 'productMenu', buildProductMenu)
    relay('adMenu', 'adMenu', buildAdMenu)
    relay('orderStatusMenu', 'orderStatusMenu', buildOrderStatusMenu)
    relay('pollSnapshot', 'pollSnapshot', buildPollSnapshot)
    relay('locationButtons', ['locationButtons', 'buttonsMenu'], buildLocationButtons)
    relay('richLink', ['richLink', 'linkPreview'], buildRichLink)

    registerBuilder({
        name: 'stickerPack',
        keys: 'stickerPack',
        kind: 'custom',
        description: 'Pack de stickers oficial',
        run: ({ sock, jid, data, options }) => sendStickerPack(sock, jid, data, options)
    })

    relay('audioSticker', 'audioSticker', buildAudioSticker, 'Sticker con audio incrustado')

    registerBuilder({
        name: 'aiInstance',
        kind: 'custom',
        description: 'Instancia de sock.AIRich / sock.AIMuse pasada directamente',
        match: (content) => (content instanceof AIRich || content instanceof AIMuse) ? { data: content } : null,
        run: ({ data, jid, options }) => data.send(jid, options)
    })
    registerBuilder({
        name: 'aiMuse',
        keys: 'aiMuse',
        kind: 'custom',
        run: ({ data, jid, options }) => data.send(jid, options)
    })
    registerBuilder({
        name: 'aiRich',
        keys: 'aiRich',
        kind: 'custom',
        run: ({ data, jid, options }) => data.send(jid, options)
    })

    registerBuilder({
        name: 'pairedMedia',
        keys: 'pairedMedia',
        kind: 'custom',
        run: ({ sock, jid, data, options }) => buildPairedMedia(sock, jid, data, options)
    })
}
