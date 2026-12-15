// ./plugins/tools/antiviewonce.plugin.js
const normalizeTarget = (raw, m) => {
    const t = String(raw || '').trim().toLowerCase()
    if (!t || ['aqui', 'aquí', 'here', 'este'].includes(t)) return { jid: null }
    if (['yo', 'me', 'privado', 'dm'].includes(t)) return { jid: m.sender.id, trusted: true }
    if (/^\d{5,}(-\d+)?@g\.us$/.test(t)) return { jid: t }
    if (/^\d{5,}@(s\.whatsapp\.net|lid)$/.test(t)) return { jid: t }
    const digits = t.replace(/[^\d]/g, '')
    if (/^\d{8,15}$/.test(digits)) return { jid: `${digits}@s.whatsapp.net` }
    return { error: true }
}

export default {
    command: true,
    usePrefix: true,
    case: ['antiviewonce', 'antivv'],
    category: 'herramientas',
    description: 'Revela los mensajes de una sola vista en este chat, o los reenvia a otro chat.',
    usage: ['antiviewonce on', 'antiviewonce on ‹destino›', 'antiviewonce off'],
    script: async (m, { sock }) => {
        const chat = await m.chat.db()
        chat.settings ||= {}
        const s = chat.settings

        const mode = m.args[0]?.toLowerCase()
        if (!['on', 'off'].includes(mode)) {
            const dest = s.antiviewonceTarget ? `\n- Destino: ${s.antiviewonceTarget.split('@')[0]}` : (s.antiviewonce ? '\n- Destino: este chat' : '')
            return m.reply(
                `ⓘ Antiviewonce: ${s.antiviewonce ? '✓ activado' : '✗ desactivado'}${dest}\n\n` +
                `- *.antiviewonce on* (en este chat)\n` +
                `- *.antiviewonce on yo* (a tu privado)\n` +
                `- *.antiviewonce on ‹número o id de grupo›*\n` +
                `- *.antiviewonce off*`
            )
        }

        const isSuper = Boolean(m.sender.role('owner', 'root'))
        const allowed = m.chat.isGroup
            ? Boolean(m.sender.isAdmin || isSuper)
            : isSuper
        if (!allowed) return m.reply('[!] Solo los administradores o el Owner pueden cambiar esto.')

        if (mode === 'off') {
            s.antiviewonce = false
            delete s.antiviewonceTarget
            return m.reply('✓ Antiviewonce desactivado en este chat.')
        }

        const targetArg = m.args[1]
        const { jid, error, trusted } = normalizeTarget(targetArg, m)
        if (error) return m.reply('[!] Destino no valido. Usa: aqui, yo, un número, o el id de un grupo (…@g.us).')

        if (jid && jid !== m.chat.id) {
            if (!isSuper) return m.reply('[!] Solo el Owner puede redirigir el contenido a otro chat.')
            try {
                if (jid.endsWith('@g.us')) await sock.groupMetadata(jid)
                else if (!trusted && !jid.endsWith('@lid')) {
                    const res = await sock.onWhatsApp(jid)
                    if (!res?.[0]?.exists) throw new Error('ese número no está en WhatsApp')
                }
            } catch (e) {
                return m.reply(`[!] No puedo usar ese destino: ${e.message || 'no accesible'}.`)
            }
        }

        s.antiviewonce = true
        if (jid && jid !== m.chat.id) s.antiviewonceTarget = jid
        else delete s.antiviewonceTarget

        return m.reply(s.antiviewonceTarget
            ? `✓ Antiviewonce activado. Lo revelado se enviará a ${s.antiviewonceTarget === m.sender.id ? 'tu privado' : s.antiviewonceTarget.split('@')[0]}.`
            : '✓ Antiviewonce activado en este chat.')
    }
}
