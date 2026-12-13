// ./plugins/owner/muse.plugin.js
export default {
    command: true, usePrefix: true,
    case: ['muse'],
    category: 'owner',
    description: 'Envia un mensaje estilo Muse con texto y, si citas audio/imagen/video, la media adjunta.',
    usage: ['muse ‹texto› (citando audio, imagen o video opcional)'],
    script: async (m, { sock }) => {
        if (!m.sender.role('root', 'owner')) return m.sms('owner')

        const text = (m.args || []).join(' ').trim()
        const hasMedia = Boolean(m.quoted?.content?.isMedia)
        if (!text && !hasMedia) return m.reply('ⓘ Uso: *.muse ‹texto›* y, opcionalmente, cita un audio, imagen o video.')

        await m.react('wait')
        try {
            const muse = new sock.AIMuse()
            if (text) muse.addText(text)

            if (hasMedia) {
                const buffer = await m.getQuotedMedia()
                if (!buffer?.length) throw new Error('No se pudo descargar la media citada.')
                if (buffer.length > 30 * 1024 * 1024) throw new Error('La media supera los 30 MB.')
                const type = String(m.quoted.type || '').replace('Message', '').toLowerCase()
                muse.attach(buffer, { type: ['audio', 'image', 'video'].includes(type) ? type : 'document', title: 'Adjunto' })
            }

            await muse.send(m.chat.id)
            await m.react('done')
        } catch (err) {
            await m.react('error')
            return m.reply(`ⓘ Error: ${err.message}`)
        }
    }
}
