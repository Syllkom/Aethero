import got from 'got'
import { Jimp } from 'jimp'
import { downloadMediaMessage, generateWAMessageContent, generateWAMessageFromContent } from '@whiskeysockets/baileys'

import { imageWebp, videoWebp } from './media/mediaConverter.js'
import $base from '../core/library/hyperDBAdapter.js'
import { markSent } from '../core/library/ownEcho.js'

import { buildFakeOrder, buildFakePayment, buildFakeInvoice, buildFakeLink, buildFakeCatalog } from './builders/fakeContext.builder.js'
import { sendStickerPack } from './builders/stickerPack.builder.js'
import { AIRich, Toolkit as MessageToolkit } from './builders/aiRich.builder.js'
import { AIMuse } from './builders/aiMuse.builder.js'
import { proto } from '@whiskeysockets/baileys'
import { registerBuilder, unregisterBuilder, listBuilders, dispatchBuilder } from './builderRegistry.js'
import { registerDefaultBuilders } from './builders/defaults.js'
import { installOutbox } from '../core/library/outbox.js'

registerDefaultBuilders()

const generateID = () => 'HK_' + Date.now().toString(36) + Math.random().toString(36).substring(2)

async function recordHistory(sock, jid, msgId, message) {
    if (!global.config?.saveHistory || !global.db || !jid || !msgId || !message) return
    const botNum = sock.user?.id?.split(':')[0]
    const senderId = jid.endsWith('@g.us') ? (botNum + '@s.whatsapp.net') : jid

    try {
        const chatIndex = await global.db.open('@history/' + jid)
        chatIndex[msgId] = senderId

        const userHist = await global.db.open('@history/' + jid + '/' + senderId)
        userHist.data ||= []

        const rawMsg = {
            key: {
                remoteJid: jid,
                fromMe: true,
                id: msgId,
                participant: jid.endsWith('@g.us') ? (botNum + '@s.whatsapp.net') : undefined
            },
            message: message,
            messageTimestamp: Math.floor(Date.now() / 1000)
        }

        const idx = userHist.data.findIndex(m => m.key?.id === msgId)
        if (idx !== -1) userHist.data[idx] = rawMsg
        else {
            userHist.data.push(rawMsg)
            if (userHist.data.length > 500) userHist.data.shift()
        }
    } catch {}
}

export default async function (sock) {
    try {
        sock.Baileys = async () => { return (await import('@whiskeysockets/baileys')).default }

        sock.getBuffer = async (url) => {
            if (Buffer.isBuffer(url)) return url
            try {
                return await got(url, { timeout: { request: 10000 } }).buffer()
            } catch (e) {
                return Buffer.alloc(0)
            }
        }

        sock.downloadMedia = async (message, type = 'buffer') => {
            if (typeof message !== 'object' || !message.key) throw new Error('Invalid message object')
            try { return await downloadMediaMessage(message, type, { reuploadRequest: sock.updateMediaMessage }) } 
            catch (e) {
                if (e?.output?.statusCode === 429 || e?.message?.includes('429')) {
                    await new Promise(r => setTimeout(r, 1500))
                    return await downloadMediaMessage(message, type, { reuploadRequest: sock.updateMediaMessage })
                }
                throw e
            }
        }

        sock.generateWMContent = (o) => generateWAMessageContent(o, { upload: sock.waUploadToServer })

        sock.sendWAMContent = async (jid, message, options = {}) => {
            const gmessage = await generateWAMessageFromContent(jid, message, options)
            const id = options.messageId || generateID()
            const res = await sock.relayMessage(jid, gmessage.message, { messageId: id })
            await recordHistory(sock, jid, id, gmessage.message)
            return res
        }

        sock.resizePhoto = async (data = {}) => {
            try {
                const image = data.image || ''
                const scale = data.scale || 140
                const resultFormat = data.result || 'buffer'
                const fit = data.fit || 'cover'
                let buffer = await sock.getBuffer(image)
                if (!buffer.length) throw new Error('Formato de imagen inválido')

                const img = await Jimp.read(buffer)

                if (fit === 'contain') {
                    img.scaleToFit({ w: scale, h: scale })
                } else {
                    img.cover({ w: scale, h: scale })
                }

                const outputBuffer = await img.getBuffer('image/jpeg')

                if (resultFormat === 'base64') return outputBuffer.toString('base64')
                else return outputBuffer
            } catch (e) {
                return Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64')
            }
        }

        const getProfilePic = async (jid, type = 'image', timeoutMs = 4000) => {
            try {
                let queryJid = jid

                if (jid?.endsWith('@lid') && jid === sock.user?.lid) {
                    queryJid = sock.user.id.split(':')[0] + '@s.whatsapp.net'
                }

                const queryFn = (typeof sock?.query === 'function')
                    ? sock.query.bind(sock)
                    : (typeof global.sock?.query === 'function' ? global.sock.query.bind(global.sock) : null)

                if (!queryFn) {
                    return 'https://files.catbox.moe/obz4b4.jpg'
                }

                let xmlAttrs = {}
                if (queryJid?.endsWith('@lid') || queryJid?.endsWith('@g.us')) {
                    xmlAttrs = {
                        target: queryJid,
                        to: '@s.whatsapp.net',
                        type: 'get',
                        xmlns: 'w:profile:picture'
                    }
                } else {
                    xmlAttrs = {
                        to: queryJid,
                        type: 'get',
                        xmlns: 'w:profile:picture'
                    }
                }

                const response = await Promise.race([
                    queryFn({
                        tag: 'iq',
                        attrs: xmlAttrs,
                        content: [
                            { tag: 'picture', attrs: { type: type, query: 'url' } }
                        ]
                    }),
                    new Promise((_, reject) => setTimeout(() => reject(new Error('Timeout de Meta')), timeoutMs))
                ])

                const pictureNode = response?.content?.find(n => n.tag === 'picture')
                if (pictureNode?.attrs?.url) {
                    return pictureNode.attrs.url
                }
            } catch {}

            return 'https://files.catbox.moe/obz4b4.jpg'
        }

        sock.profilePictureUrl = getProfilePic

        if (typeof sock.fetchStatus !== 'function') {
            sock.fetchStatus = async (jid) => {
                try {
                    if (typeof global.sock?.fetchStatus === 'function') {
                        return await global.sock.fetchStatus(jid)
                    }
                } catch {}
                return { status: '' }
            }
        }

        sock.updateProfilePicture = async (jid, img) => {
            try {
                let buffer
                if (Buffer.isBuffer(img)) buffer = img
                else if (img?.url) buffer = await sock.getBuffer(img.url)
                else if (typeof img === 'string') buffer = await sock.getBuffer(img)

                if (!buffer || !buffer.length) throw new Error('Buffer de imagen inválido')

                const jimpImg = await Jimp.read(buffer)
                const resized = jimpImg.scaleToFit({ w: 720, h: 720 })
                const imgBuffer = await resized.getBuffer('image/jpeg')

                const isGroup = typeof jid === 'string' && jid.endsWith('@g.us')

                return await sock.query({
                    tag: 'iq',
                    attrs: {
                        target: isGroup ? jid : undefined,
                        to: 's.whatsapp.net',
                        type: 'set',
                        xmlns: 'w:profile:picture'
                    },
                    content: [
                        {
                            tag: 'picture',
                            attrs: { type: 'image' },
                            content: imgBuffer
                        }
                    ]
                })
            } catch (e) {
                throw e
            }
        }

        const originalRelayMessage = sock.relayMessage

        sock.relayMessage = async (jid, message, options = {}) => {
            const isPrivate = jid.endsWith('@s.whatsapp.net') || jid.endsWith('@lid')
            const msgId = options.messageId || generateID()
            options.messageId = msgId
            markSent(msgId)

            if (global.config?.iconAI && isPrivate) {
                options.additionalNodes = options.additionalNodes || []
                const hasBotNode = options.additionalNodes.some(node => node.tag === 'bot')
                if (!hasBotNode) {
                    options.additionalNodes.push({ tag: 'bot', attrs: { biz_bot: '1' } })
                }
            }

            const res = await originalRelayMessage(jid, message, options)
            await recordHistory(sock, jid, msgId, message)
            return res || msgId
        }

        const originalSendMessage = sock.sendMessage

        sock.sendMessage = async (jid, content, options = {}) => {
            if (options.quoted) {
                if (options.quoted.raw) options.quoted = options.quoted.raw
                else if (!options.quoted.key) delete options.quoted
            }

            const msgId = options.messageId || generateID()
            let globalNodes = []
            const isPrivate = jid.endsWith('@s.whatsapp.net') || jid.endsWith('@lid')

            if (global.config?.iconAI && isPrivate) {
                globalNodes.push({ tag: 'bot', attrs: { biz_bot: '1' } })
            }

            if (options.additionalNodes) {
                globalNodes.push(...options.additionalNodes)
            }

            const mergeNodes = (builderNodes) => [...globalNodes, ...(builderNodes || [])]

            const dispatched = await dispatchBuilder({ sock, jid, content, options, msgId, globalNodes, mergeNodes })
            if (dispatched.handled) return dispatched.result

            options.additionalNodes = globalNodes.length > 0 ? globalNodes : undefined
            options.messageId = msgId
            markSent(msgId)
            const sent = await originalSendMessage(jid, content, options)
            if (sent?.key?.id) markSent(sent.key.id)
            if (sent?.message) {
                await recordHistory(sock, jid, sent.key?.id || msgId, sent.message)
            }
            return sent
        }

        sock.builders = { register: registerBuilder, unregister: unregisterBuilder, list: listBuilders }

        sock.fakeOrder = (jid, opts) => buildFakeOrder(sock, jid, opts)
        sock.fakeCatalog = (jid, data, opts) => buildFakeCatalog(sock, jid, data, opts)
        sock.fakePayment = (jid, opts) => buildFakePayment(sock, jid, opts)
        sock.fakeInvoice = (jid, data, opts) => buildFakeInvoice(sock, jid, data, opts)
        sock.fakeLink = (jid, data, opts) => buildFakeLink(sock, jid, data, opts)
        
        sock.sendStickerPack = (jid, data, opts) => sendStickerPack(sock, jid, data, opts)
        
        sock.AIRich = class extends AIRich {
            constructor(opts) {
                super(sock, opts)
            }
        }
        sock.AIMuse = class extends AIMuse {
            constructor(opts) {
                super(sock, opts)
            }
        }
        sock.MessageToolkit = MessageToolkit

        sock.setMemberLabel = async (jid, label = '', { showAdminBadge = true, timestamp } = {}) => {
            if (!jid || !jid.endsWith('@g.us')) throw new Error('setMemberLabel: se requiere el JID de un grupo')
            label = String(label ?? '').trim()
            const badgeSupported = Boolean(proto?.MemberLabel?.fromObject?.({ showAdminBadge: true })?.showAdminBadge)
            const sent = await sock.relayMessage(jid, {
                protocolMessage: {
                    type: 30,
                    memberLabel: {
                        label,
                        labelTimestamp: timestamp ?? Math.floor(Date.now() / 1000),
                        showAdminBadge: Boolean(showAdminBadge)
                    }
                }
            }, {})
            return { sent, badgeSupported }
        }

        sock.setReplyHandler = async (message, options = {}, expiresIn = 1000 * 60 * 15) => {
            if (!message?.key?.id) throw new Error('sock.setReplyHandler: key.id required')
            options.lifecycle = options.lifecycle || {}
            options.security = options.security || {}
            options.state = options.state || {}
            if (expiresIn) {
                options.lifecycle.createdAt = Date.now()
                options.lifecycle.expiresAt = Date.now() + expiresIn
            }
            if (options.routes) {
                options.routes.forEach(route => {
                    if (typeof route.code.guard === 'function') route.code.guard = route.code.guard.toString()
                    if (typeof route.code.executor === 'function') route.code.executor = route.code.executor.toString()
                })
            }
            const db = await $base.open('@reply:Handler')
            db[message.key.id] = options
        }

        sock.getJSON = async (url) => {
            if (!url) throw new Error('sock.getJSON:0')
            try {
                return (await got(url, {
                    responseType: 'json',
                    timeout: { request: 10000 },
                    retry: { limit: 2 }
                })).body
            } catch (error) { return 0 }
        }

        sock.sendSticker = async (jid, sticker, quoted, options = {}) => {
            if (!sticker) return
            let buff = Buffer.isBuffer(sticker.sticker) ? sticker.sticker : (sticker.sticker.url ? await sock.getBuffer(sticker.sticker.url) : Buffer.alloc(0))
            return await sock.sendMessage(jid, { sticker: sticker.mediaType === 'video' ? await videoWebp(buff, options) : await imageWebp(buff, options), ...options }, { quoted })
        }

        sock.loadMessage = async (jid, id) => {
            if (!global.config?.saveHistory) return null
            const chatIndex = await $base.open('@history/' + jid)
            const senderId = chatIndex[id]
            if (!senderId) return null
            const userHistory = await $base.open('@history/' + jid + '/' + senderId)
            if (!Array.isArray(userHistory.data)) return null
            return userHistory.data.find(m => m.key.id === id)
        }

        // Cola de salida (desactivada por defecto): global.config.outbox = { enabled: true, … }
        if (global.config?.outbox?.enabled) installOutbox(sock, global.config.outbox)

    } catch (e) {
        console.error('SocketExtensions Error:', e)
    }
    return sock
}
