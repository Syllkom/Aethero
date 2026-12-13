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

            const tag = m.sender.number ? `@${m.sender.number}` : (m.sender.name || 'alguien')
            const label = { image: 'foto', video: 'video', audio: 'audio' }[kind]
            const caption = `ⓘ *ViewOnce revelado* (${label})\n${tag} lo envió.${data.caption ? `\n\n${data.caption}` : ''}`
            const contextInfo = m.sender.id ? { mentionedJid: [m.sender.id] } : undefined

            if (kind === 'image') {
                await sock.sendMessage(m.chat.id, { image: buffer, caption, contextInfo }, { quoted: raw })
            } else if (kind === 'video') {
                await sock.sendMessage(m.chat.id, { video: buffer, caption, contextInfo }, { quoted: raw })
            } else {
                await sock.sendMessage(m.chat.id, { text: caption, contextInfo }, { quoted: raw })
                await sock.sendMessage(m.chat.id, {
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
