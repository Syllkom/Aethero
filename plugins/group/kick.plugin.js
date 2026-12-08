// ./plugins/group/kick.plugin.js
const REASONS = {
    '403': 'WhatsApp no me dejó expulsarlo (¿es el creador del grupo o no soy admin?).',
    '404': 'Ese usuario no está en el grupo.',
    '409': 'Ese usuario ya no está en el grupo.',
    '421': 'No se pudo expulsar a ese usuario.',
    '429': 'WhatsApp pide esperar un momento. Inténtalo de nuevo en unos segundos.'
}

const normId = (j) => String(j || '').split('@')[0].split(':')[0]

export default {
    command: true, usePrefix: true,
    case: ['kick', 'expulsar', 'sacar', 'remove'],
    description: 'Expulsa a uno o varios miembros del grupo mediante mención o respuesta.',
    category: 'grupo',
    usage: 'kick @usuario',
    script: async (m) => {
        if (!m.chat.isGroup) return m.sms('group')
        if (!m.sender.role('admin', 'owner', 'root')) return m.sms('admin')
        if (!m.bot.roles.admin) return m.sms('botAdmin')

        const mentioned = m.sender.mentioned || []
        const targets = [...new Set(mentioned.length ? mentioned : [m.quoted?.sender?.id].filter(Boolean))]
        if (!targets.length) return m.reply('ⓘ Menciona o cita al usuario que deseas expulsar.')

        const participants = m.chat.participants || []
        const find = (id) => {
            const n = normId(id)
            return participants.find(p => [p.id, p.jid, p.lid, p.phoneNumber].some(v => v && normId(v) === n))
        }
        const botIds = [m.bot.id, m.bot.lid, m.bot.number].filter(Boolean).map(normId)
        const senderIds = [m.sender.id, m.sender.number].filter(Boolean).map(normId)
        const adminIds = new Set((m.chat.admins || []).map(normId))

        const removed = []
        const problems = []

        await m.react('🚫')

        for (const target of targets) {
            const n = normId(target)
            const name = '@' + n
            const member = find(target)

            if (botIds.includes(n)) { problems.push(`${name}: no me puedo expulsar a mí mismo.`); continue }
            if (senderIds.includes(n)) { problems.push(`${name}: no te puedes expulsar a ti mismo.`); continue }
            if (!member) { problems.push(`${name}: no está en el grupo.`); continue }
            const memberIds = [member.id, member.jid, member.lid, member.phoneNumber].filter(Boolean).map(normId)
            if (member.admin || memberIds.some(i => adminIds.has(i))) {
                problems.push(`${name}: es administrador del grupo.`)
                continue
            }

            const res = await m.chat.remove(target)
            if (res === null || res === undefined) {
                problems.push(`${name}: error al enviar la petición a WhatsApp.`)
                continue
            }
            const status = String(Array.isArray(res) ? res[0]?.status : '200')
            if (status === '200') removed.push(member.id || target)
            else problems.push(`${name}: ${REASONS[status] || `WhatsApp respondió con el código ${status}.`}`)
        }

        const mentionedJid = [...removed, ...targets]
        const lines = []
        if (removed.length) lines.push(`✓ Expulsado${removed.length > 1 ? 's' : ''}: ${removed.map(j => '@' + normId(j)).join(', ')}.`)
        if (problems.length) lines.push(...problems.map(p => `ⓘ ${p}`))

        await m.react(removed.length ? 'done' : 'error')
        return m.reply(lines.join('\n'), { contextInfo: { mentionedJid } })
    }
}
