// ./plugins/group/ghosts.plugin.js
const TYPE_NAMES = {
    conversation: 'Texto',
    extendedTextMessage: 'Texto',
    imageMessage: 'Imagen',
    videoMessage: 'Video',
    stickerMessage: 'Sticker',
    audioMessage: 'Audio/Nota',
    documentMessage: 'Documento',
    viewOnceMessageV2: 'Efímero',
    reactionMessage: 'Reacción'
}

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms))

async function processBatch(items, actionFn) {
    let ok = 0, fail = 0
    for (const item of items) {
        try {
            await actionFn(item)
            ok++
            await sleep(1500)
        } catch {
            fail++
        }
    }
    return { ok, fail }
}

export default {
    command: true, usePrefix: true,
    case: ['ghosts', 'fantasmas', 'inactivos', 'check'],
    description: 'Analiza la actividad del grupo, identifica usuarios inactivos y los elimina.',
    category: 'grupo',
    usage: ['ghosts', 'ghosts info @user', 'ghosts kick'],
    script: async (m, { sock }) => {
        if (!m.chat.isGroup) return m.reply('Solo para grupos.')

        const chatDB = await m.chat.db()
        const usersDB = chatDB.users || {}
        const subCmd = m.args[0]?.toLowerCase()

        if (subCmd === 'info' || subCmd === 'stats') {
            const target = m.sender.mentioned[0] || m.quoted?.sender.id || m.sender.id
            const userData = usersDB[target] || { messages: 0 }
            
            let details = ''
            const entries = Object.entries(userData).sort((a, b) => b[1] - a[1])
            
            for (const [key, val] of entries) {
                if (key === 'messages' || typeof val !== 'number') continue
                const label = TYPE_NAMES[key] || key
                if (label) details += `- ${label}: ${val}\n`
            }

            const pp = await sock.profilePictureUrl(target, 'image').catch(() => 'https://files.catbox.moe/obz4b4.jpg')
            const txt = `ⓘ *Análisis De Actividad*\n` +
                        `- Usuario: @${target.split('@')[0]}\n\n` +
                        `- *Total Mensajes:* ${userData.messages || 0}\n\n` +
                        `▢ *Desglose:*\n${details || '- Sin datos detallados.'}`

            return sock.sendMessage(m.chat.id, { image: { url: pp }, caption: txt, contextInfo: { mentionedJid: [target] } }, { quoted: m.raw })
        }

        const metadata = await sock.groupMetadata(m.chat.id)
        const participants = metadata.participants.map(p => p.id)
        const admins = metadata.participants.filter(p => p.admin).map(p => p.id)

        const keysOf = (p) => [p.id, p.lid, p.jid, p.phoneNumber].filter(Boolean)
        const botNum = String(m.bot?.id || '').split('@')[0].split(':')[0]

        const ghosts = []
        const actives = []
        const protectedIds = new Set()
        let tracked = 0
        const allUsers = await global.db.open('@users').catch(() => ({}))

        for (const p of metadata.participants) {
            const keys = keysOf(p)
            const dataKey = keys.find(k => usersDB[k])
            const msgCount = dataKey ? (usersDB[dataKey].messages || 0) : 0
            if (dataKey) tracked++

            const isBot = keys.some(k => String(k).split('@')[0].split(':')[0] === botNum)
            let isStaff = false
            for (const k of keys) {
                const num = String(k).split('@')[0].split(':')[0]
                const r = allUsers[k]?.roles
                const cfg = global.config?.userRoles?.[k] || global.config?.userRoles?.[num]
                if (r?.root || r?.owner || cfg?.root || cfg?.owner) { isStaff = true; break }
            }
            if (isBot || isStaff) protectedIds.add(p.id)

            if (msgCount === 0 && !isBot) ghosts.push(p.id)
            else if (msgCount > 0) actives.push({ id: p.id, count: msgCount })
        }

        const coverage = participants.length ? tracked / participants.length : 0

        if (subCmd !== 'kick') {
            actives.sort((a, b) => b.count - a.count)
            
            const top3 = actives.slice(0, 3).map((u, i) => 
                `${i + 1}. @${u.id.split('@')[0]} (${u.count})`
            ).join('\n')

            const ghostPreview = ghosts.slice(0, 10).map(id => `  *𔓎* @${id.split('@')[0]}`).join('\n')
            const moreGhosts = ghosts.length > 10 ? `\n... y ${ghosts.length - 10} más.` : ''

            const txt = `𝄜 *Radiografía Del Grupo*\n\n` +
                        `- Total Miembros: ${participants.length}\n` +
                        `- Inactivos (0 msgs): ${ghosts.length}\n` +
                        `- Activos: ${actives.length}\n\n` +
                        `ⓘ *Top Activos:*\n${top3 || 'Nadie ha hablado aún.'}\n\n` +
                        `▢ *Lista de Fantasmas:*\n${ghostPreview || '¡Nadie! Felicidades.'}${moreGhosts}\n\n` +
                        `> Usa *.ghosts info @user* para detalles.\n` +
                        `> Usa *.ghosts kick* para eliminar inactivos (pide confirmacion).`

            return sock.sendMessage(m.chat.id, { 
                text: txt, 
                contextInfo: { mentionedJid: [...actives.slice(0, 3).map(u => u.id), ...ghosts.slice(0, 10)] }
            }, { quoted: m.raw })
        }

        if (subCmd === 'kick') {
            if (!m.sender.role('admin', 'owner')) return m.reply('ⓘ Solo admins pueden iniciar la purga.')
            if (!m.bot.roles.admin) return m.reply('ⓘ Necesito ser Admin para eliminar gente.')

            const targets = ghosts.filter(id => !admins.includes(id) && !protectedIds.has(id))

            if (targets.length === 0) return m.reply('No hay fantasmas eliminables (los inactivos son admins o ya se fueron).')

            if (coverage < 0.3) {
                return m.reply(`ⓘ Purga bloqueada: solo hay registro de actividad del ${(coverage * 100).toFixed(0)}% de los miembros (minimo 30%).\nDeja que el bot registre mas mensajes antes de usar esto.`)
            }

            if (m.args[1]?.toLowerCase() !== 'confirm') {
                return m.reply(`ⓘ Se eliminarian *${targets.length}* de ${participants.length} miembros sin actividad.\nPara continuar usa: *.ghosts kick confirm*`)
            }

            await m.reply(`ⓘ *Purga Iniciada*\nObjetivos: ${targets.length} usuarios.\n\n_Conservando administradores inactivos por seguridad..._`)

            const res = await processBatch(targets, async (id) => {
                await sock.groupParticipantsUpdate(m.chat.id, [id], 'remove')
            })

            await m.reply(`✓ *Limpieza Finalizada*\n\n￬ Eliminados: ${res.ok}\n↺ Protegidos/Error: ${res.fail}`)
        }
    }
}