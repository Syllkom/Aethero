// ./plugins/tools/antiviewonce.plugin.js
export default {
    command: true, usePrefix: true,
    case: ['antiviewonce', 'antivv'],
    category: 'herramientas',
    description: 'Activa o desactiva que el bot revele los mensajes de una sola vista en este chat.',
    usage: ['antiviewonce on', 'antiviewonce off'],
    script: async (m) => {
        const chat = await m.chat.db()
        chat.settings ||= {}

        const mode = m.args[0]?.toLowerCase()
        if (!['on', 'off'].includes(mode)) {
            return m.reply(`ⓘ Antiviewonce: ${chat.settings.antiviewonce ? '✓ activado' : '✗ desactivado'}\nUso: *.antiviewonce on* / *.antiviewonce off*`)
        }

        const allowed = m.chat.isGroup
            ? Boolean(m.sender.isAdmin || m.sender.role('admin', 'owner', 'root'))
            : Boolean(m.sender.role('owner', 'root'))
        if (!allowed) return m.reply('[!] Solo los administradores o el Owner pueden cambiar esto.')

        chat.settings.antiviewonce = mode === 'on'
        return m.reply(chat.settings.antiviewonce
            ? '✓ Antiviewonce activado en este chat.'
            : '✓ Antiviewonce desactivado en este chat.')
    }
}
