// ./library/builders/aiMuse.builder.js
import crypto from 'crypto'
import { generateWAMessageFromContent, generateMessageIDV2, prepareWAMessageMedia } from '@whiskeysockets/baileys'
import { AIRich, Toolkit } from './aiRich.builder.js'

const MUSE_BOT_JID = '1807055946647697@bot'
const ISO = (s) => `⁨${s}⁩`

const KINDS = {
    audio: { label: 'Audio', mime: 'audio/mpeg', ext: 'mp3' },
    image: { label: 'Photo', mime: 'image/jpeg', ext: 'jpg' },
    video: { label: 'Video', mime: 'video/mp4', ext: 'mp4' },
    document: { label: 'File', mime: 'application/octet-stream', ext: 'bin' },
    html: { label: 'Web', mime: 'text/html; charset=utf-8', ext: 'html' }
}

const sha256hex = (v) => crypto.createHash('sha256').update(v).digest('hex')
const b64 = (v) => Buffer.from(v).toString('base64')
const mimeFromBuffer = (buf, fallback) => {
    if (!Buffer.isBuffer(buf) || buf.length < 12) return fallback
    if (buf[0] === 0xff && buf[1] === 0xd8) return 'image/jpeg'
    if (buf.subarray(0, 4).toString('hex') === '89504e47') return 'image/png'
    if (buf.subarray(0, 4).toString() === 'RIFF' && buf.subarray(8, 12).toString() === 'WEBP') return 'image/webp'
    if (buf.subarray(0, 3).toString() === 'ID3' || (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0)) return 'audio/mpeg'
    if (buf.subarray(0, 4).toString() === 'OggS') return 'audio/ogg'
    if (buf.subarray(4, 8).toString() === 'ftyp') return fallback.startsWith('audio') ? 'audio/mp4' : 'video/mp4'
    return fallback
}

export function markdownToWhatsApp(text) {
    return String(text)
        .split(/(```[\s\S]*?```|`[^`\n]*`)/g)
        .map((part, i) => i % 2
            ? part
            : part
                .replace(/\*\*([^*\n]+?)\*\*/g, '\u0000$1\u0000')
                .replace(/__([^_\n]+?)__/g, '\u0000$1\u0000')
                .replace(/(?<![*\w])\*([^*\n]+?)\*(?!\w)/g, '_$1_')
                .replace(/~~([^~\n]+?)~~/g, '~$1~')
                .replace(/\u0000/g, '*'))
        .join('')
}

export class AIMuse extends AIRich {
    #client

    constructor(client, { botJid = MUSE_BOT_JID, payloadType, folder = 'jarvis', ...options } = {}) {
        super(client, { unsupportedTypeAlert: false, ...options })
        this.#client = client
        this._botJid = botJid
        this._payloadType = payloadType
        this._folder = folder
        this._attachments = []
        this._displayParts = []
    }

    addText(text, { markdown = true, ...options } = {}) {
        if (typeof text !== 'string') throw new TypeError('Text must be a string')
        super.addText(markdown ? markdownToWhatsApp(text) : text, { hyperlink: false, citation: false, latex: false, ...options })
        this._displayParts.push(text)
        return this
    }

    addCode(language, code, options) {
        super.addCode(language, code, options)
        this._displayParts.push('```' + language + '\n' + code + '\n```')
        return this
    }

    attach(media, { type = 'document', mimetype, filename, title, alt, pageCount = 1 } = {}) {
        if (!KINDS[type]) throw new TypeError(`Tipo de media no soportado: ${type}`)
        if (media === undefined || media === null || media === '') throw new Error('Media requerida')
        if (type === 'html' && typeof media === 'string') media = Buffer.from(media, 'utf8')
        this._attachments.push({ media, type, mimetype, filename, title, alt, pageCount })
        return this
    }

    attachAudio(media, options = {}) { return this.attach(media, { ...options, type: 'audio' }) }
    attachImage(media, options = {}) { return this.attach(media, { ...options, type: 'image' }) }
    attachVideo(media, options = {}) { return this.attach(media, { ...options, type: 'video' }) }
    attachDocument(media, options = {}) { return this.attach(media, { ...options, type: 'document' }) }
    attachHtml(html, options = {}) {
        if (typeof html !== 'string' && !Buffer.isBuffer(html) && !(html instanceof Uint8Array)) {
            throw new TypeError('El contenido HTML debe ser texto o un Buffer')
        }
        const filename = options.filename || `web-${Date.now()}.html`
        if (!/\.html?$/i.test(filename)) throw new TypeError('El archivo HTML debe terminar en .html o .htm')
        return this.attach(html, { ...options, filename, type: 'html', mimetype: 'text/html; charset=utf-8' })
    }
    attachWeb(html, options = {}) { return this.attachHtml(html, options) }

    async #upload(att, index) {
        const kind = KINDS[att.type]
        let buffer = att.media
        if (!Buffer.isBuffer(buffer)) {
            if (att.type === 'html') buffer = Buffer.from(buffer)
            else buffer = typeof buffer === 'string' && /^https?:\/\//i.test(buffer)
                ? await Toolkit.fetchBuffer(buffer, {}, { silent: false })
                : Buffer.from(String(buffer), 'base64')
        }
        if (!buffer?.length) throw new Error(`Media #${index + 1} vacia o no descargable`)

        const mimetype = att.mimetype || mimeFromBuffer(buffer, kind.mime)
        const fallbackExt = att.type === 'html' ? 'html' : (mimetype.split('/')[1]?.split(';')[0]?.replace(/[^a-z0-9]/gi, '') || kind.ext)
        const filename = String(att.filename || `${att.type}-${Date.now()}-${index}.${fallbackExt}`).replace(/[\\/\0-\x1f]/g, '_')
        const mediaType = att.type === 'html' ? 'document' : att.type
        const content = { [mediaType]: buffer, mimetype }
        if (mediaType === 'document') content.fileName = filename

        const prepared = await prepareWAMessageMedia(content, {
            upload: this.#client.waUploadToServer || global.sock?.waUploadToServer,
            jid: '0@s.whatsapp.net'
        })
        const m = Object.values(prepared)[0]
        if (!m?.mediaKey || !m?.directPath) throw new Error(`No se pudo subir la media #${index + 1}`)

        const path = `sandbox://workspace/${this._folder}/${filename}`
        const url = `jarvis-media://${sha256hex(path)}`
        const timestamp = Number(m.mediaKeyTimestamp) || Math.floor(Date.now() / 1000)
        const fileSha = b64(m.fileSha256)
        const media = {
            fileSha256: fileSha,
            mediaKey: b64(m.mediaKey),
            fileEncSha256: b64(m.fileEncSha256),
            directPath: m.directPath,
            mediaKeyTimestamp: timestamp,
            mimetype
        }

        return {
            att,
            path,
            url,
            filename,
            mimetype,
            title: att.title || filename,
            alt: att.alt || att.title || filename,
            mutation: { id: sha256hex(url), highResMedia: media, previewMedia: media },
            sizeBytes: Number(m.fileLength) || buffer.length,
            meta: {
                content_hash: fileSha,
                encrypted_media: {
                    direct_path: m.directPath,
                    file_enc_sha256_b64: b64(m.fileEncSha256),
                    file_length: Number(m.fileLength) || buffer.length,
                    file_sha256_b64: fileSha,
                    media_key_b64: b64(m.mediaKey),
                    media_key_timestamp_ms: timestamp,
                    media_transport: 'mmg',
                    media_type: mediaType,
                    mime_type: mimetype
                },
                filename,
                mime_type: mimetype,
                size_bytes: Number(m.fileLength) || buffer.length,
                url
            }
        }
    }

    async build(jid, { forwarded = true, includesSubmessages = true, quoted, quotedParticipant, messageId, ...options } = {}) {
        const files = []
        for (let i = 0; i < this._attachments.length; i++) files.push(await this.#upload(this._attachments[i], i))

        const sections = [...(await Toolkit.waitAllPromises(this._sections))]
        let submessages = includesSubmessages ? [...(await Toolkit.waitAllPromises(this._submessages))] : []
        if (includesSubmessages && submessages.length) {
            submessages = files.length ? [] : [{ messageType: 2, messageText: 'Response' }]
        }

        for (const f of files) {
            if (f.att.type === 'html') {
                sections.push(AIRich.newLayout('Single', {
                    title: f.title,
                    url: f.url,
                    file_extension: f.filename.split('.').pop().toLowerCase(),
                    file_length: f.sizeBytes,
                    page_count: Math.max(1, Number(f.att.pageCount) || 1),
                    __typename: 'GenAIFileiEnz2PrimitiveEngineEmptyForced'
                }))
                continue
            }
            const label = KINDS[f.att.type].label
            sections.push(AIRich.newLayout('Single', { text: `${label}: ${ISO(f.title)}`, __typename: 'GenAIMarkdownTextUXPrimitive' }))
        }
        if (files.length) {
            sections.push(AIRich.newLayout('Single', {
                text: `Media in this message can be viewed in ${ISO('WhatsApp')} on a device that supports it.`,
                __typename: 'GenAIMarkdownTextUXPrimitive'
            }))
        }

        const displayText = [
            ...this._displayParts,
            ...files.filter((f) => f.att.type !== 'html').map((f) => `![${f.alt}](${f.path})`)
        ].join('\n\n')

        if (this._dynamic) {
            this.refreshResponseId()
            this.refreshBotResponseId()
        }

        const now = Date.now()
        const envelope = {
            envelope_version: 1,
            ...(files.length ? { file_metadata: Object.fromEntries(files.map((f) => [f.path, f.meta])) } : {}),
            stream_event_row: {
                display_text: displayText,
                display_text_ready: true,
                display_text_updated_at_ms: now,
                event_name: 'message.assistant',
                is_thread: true,
                message_id: `assistant-msg-${crypto.randomUUID()}`,
                occurred_at_ms: now,
                parent_agent_id: crypto.randomUUID(),
                payload: {},
                reply_to_message_id: crypto.randomUUID(),
                resources: [],
                role: 'assistant',
                seq: 1,
                session_id: crypto.randomUUID(),
                transcript_surface: 'main_chat',
                visibility: 'public'
            }
        }

        const unified = {
            response_id: this._responseId,
            sections,
            ...(this._embeddedScreens?.length ? { embedded_screens: await Toolkit.waitAllPromises(this._embeddedScreens) } : {}),
            passthrough_payload: {
                __typename: this._payloadType || (files.length ? 'iEnzCommandTestAuthJobFetch' : 'XMSGGenAIJarvisPayload'),
                envelope_schema_version: '1',
                jarvis_envelope: JSON.stringify(envelope)
            },
            ...(this._unifiedExtra || {})
        }

        const forward = forwarded
            ? (files.length
                ? {
                    forwardingScore: 2,
                    isForwarded: true,
                    forwardedAiBotMessageInfo: { botJid: this._botJid },
                    forwardOrigin: 5,
                    botMessageSharingInfo: { forwardScore: 2 }
                }
                : {
                    forwardingScore: 1,
                    isForwarded: true,
                    forwardedAiBotMessageInfo: { botJid: this._botJid },
                    forwardOrigin: 4
                })
            : {}

        const qObj = quoted
            ? {
                stanzaId: quoted?.key?.id || quoted?.id,
                participant: quotedParticipant || quoted?.key?.participant || quoted?.participant || quoted?.key?.remoteJid,
                quotedType: 0,
                quotedMessage: typeof quoted === 'object' && quoted !== null ? (quoted.message ?? quoted) : undefined
            }
            : {}

        return generateWAMessageFromContent(
            jid,
            {
                messageContextInfo: {
                    deviceListMetadata: {},
                    deviceListMetadataVersion: 2,
                    messageSecret: crypto.randomBytes(32),
                    botMetadata: {
                        verificationMetadata: AIRich.generateVerificationMetadata(),
                        unifiedResponseMutation: { mediaDetailsMetadataList: files.map((f) => f.mutation) },
                        ...(this._botMetadata || {})
                    },
                    limitSharingV2: {
                        sharingLimited: false,
                        trigger: 1,
                        limitSharingSettingTimestamp: now,
                        initiatedByMe: true
                    },
                    ...(this._mctxExtra || {})
                },
                ...this._extraPayload,
                botForwardedMessage: {
                    message: {
                        richResponseMessage: {
                            messageType: 1,
                            ...(submessages.length ? { submessages } : {}),
                            unifiedResponse: { data: Buffer.from(Toolkit.stringifyEscaped(unified)).toString('base64') },
                            contextInfo: { ...forward, ...qObj, ...this._contextInfo }
                        }
                    }
                }
            },
            { messageId: messageId || generateMessageIDV2(), ...options }
        )
    }

    async send(jid, { messageId, additionalNodes = [], ...options } = {}) {
        const msg = await this.build(jid, { messageId, ...options })
        await this.#client.relayMessage(msg.key.remoteJid, msg.message, { messageId: msg.key.id, additionalNodes })
        this._lastMessageKey = msg.key
        return msg
    }
}
