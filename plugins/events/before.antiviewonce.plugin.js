// ./plugins/events/before.antiviewonce.plugin.js
import { resolveMessage } from '../../core/library/message.js'

const MAX_BYTES = 40 * 1024 * 1024
const SEEN_TTL = 10 * 60 * 1000
const seen = new Map()

setInterval(() => {
    const now = Date.now()
    for (const [id, t] of seen) if (now - t > SEEN_TTL) seen.delete(id)
}, 60000).unref?.()

const MEDIA = {
    imageMessage: 'image',
    videoMessage: 'video',
    audioMessage: 'audio'
}

export default {
    before: true,
    priority: 3,
    command: false,
    description: 'Reenvia como medio normal los mensajes de una sola vista cuando antiviewonce esta activo.',
    script: async (m, { sock }) => {
        const raw = m.raw
        if (!raw?.message || m.bot?.fromMe || raw.key?.fromMe) return

        const resolved = resolveMessage(raw.message)
        const kind = MEDIA[resolved.type]
        const data = resolved.messageData
        if (!kind || !data) return

        const wrapped = Object.keys(raw.message).some(k => k.startsWith('viewOnceMessage'))
        if (!wrapped && data.viewOnce !== true) return

        const id = raw.key?.id
        if (id) {
            if (seen.has(id)) return
            seen.set(id, Date.now())
        }

        const chat = await m.chat.db()
        if (!chat?.settings?.antiviewonce) return

        const size = Number(data.fileLength || 0)
        if (size > MAX_BYTES) return

        try {
            const buffer = await sock.downloadMedia(raw)
            if (!buffer?.length) return

            const target = chat.settings.antiviewonceTarget || m.chat.id
            const redirected = target !== m.chat.id
            const opts = redirected ? {} : { quoted: raw } // no se puede citar un mensaje de otro chat

            const tag = m.sender.number ? `@${m.sender.number}` : (m.sender.name || 'alguien')
            const label = { image: 'foto', video: 'video', audio: 'audio' }[kind]
            let origin = ''
            if (redirected) {
                let where = m.chat.name || ''
                if (!where && m.chat.isGroup) where = (await sock.groupMetadata(m.chat.id).catch(() => null))?.subject || ''
                origin = `\nChat: ${where || m.chat.id.split('@')[0]}`
            }
            const caption = `ⓘ *ViewOnce revelado* (${label})\n${tag} lo envió.${origin}${data.caption ? `\n\n${data.caption}` : ''}`
            const contextInfo = m.sender.id ? { mentionedJid: [m.sender.id] } : undefined

            if (kind === 'image') {
                await sock.sendMessage(target, { image: buffer, caption, contextInfo }, opts)
            } else if (kind === 'video') {
                await sock.sendMessage(target, { video: buffer, caption, contextInfo }, opts)
            } else {
                await sock.sendMessage(target, { text: caption, contextInfo }, opts)
                await sock.sendMessage(target, {
                    audio: buffer,
                    mimetype: data.mimetype || 'audio/ogg; codecs=opus',
                    ptt: Boolean(data.ptt)
                })
            }
        } catch (e) {
            if (id) seen.delete(id)
            console.error('[antiviewonce]', e?.message || e)
        }
    }
}
