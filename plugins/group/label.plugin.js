// ./plugins/group/label.plugin.js
export default {
    command: true, usePrefix: true,
    case: ['etiqueta', 'label', 'memberlabel'],
    category: 'group',
    description: 'Cambia la etiqueta de miembro de la cuenta del bot en este grupo (con insignia de admin si el bot es admin).',
    usage: ['etiqueta ‹texto›', 'etiqueta off', 'etiqueta ‹texto› --sinbadge'],
    script: async (m, { sock }) => {
        if (!m.sender.role('root', 'owner')) return m.sms('owner')
        if (!m.chat.isGroup) return m.sms('group')

        const raw = (m.args || []).join(' ').trim()
        if (!raw) return m.reply('ⓘ Uso: *.etiqueta <texto>* · *.etiqueta off* para quitarla.')

        const noBadge = /--sinbadge\b/i.test(raw)
        const text = raw.replace(/--sinbadge\b/ig, '').trim()
        const clear = /^(off|quitar|borrar|reset)$/i.test(text)

        await m.react('wait')
        try {
            const { badgeSupported } = await sock.setMemberLabel(m.chat.id, clear ? '' : text, { showAdminBadge: !noBadge })
            await m.react('done')
            const note = !clear && !noBadge && !badgeSupported
                ? '\nⓘ Tu version de Baileys no incluye el campo de insignia de admin (requiere 7.1.1 o superior): la etiqueta se envio sin insignia.'
                : ''
            return m.reply(clear ? 'ⓘ Etiqueta eliminada.' : `ⓘ Etiqueta establecida: *${text}*${note}`)
        } catch (err) {
            await m.react('error')
            return m.reply(`ⓘ No se pudo cambiar la etiqueta: ${err.message}`)
        }
    }
}
