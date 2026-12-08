// ./plugins/events/before.blocker.plugin.js
export default {
    before: true,
    priority: 3,
    script: async (m, { control, modules }) => {
        const body = (m.content?.text || '').trim()
        if (!body) return

        const prefixes = global.config?.prefixes
        const hasPrefix = Boolean(prefixes && prefixes.includes(body[0]))
        const word = (hasPrefix ? body.slice(1) : body).trim().split(/\s+/)[0]?.toLowerCase()
        if (!word) return

        const found = await modules.getFolder('plugins').query({ case: word, usePrefix: hasPrefix, command: true })
        const plugin = found?.[0]
        if (!plugin) return

        const dbTarget = await m.chat.db()
        const disabledCats = dbTarget?.settings?.disabledCats || []

        if (disabledCats.length === 0) return

        const p = plugin
        const targetCats = new Set()

        if (p.category) {
            const legacy = Array.isArray(p.category) ? p.category : [p.category]
            legacy.forEach(c => targetCats.add(c.toLowerCase()))
        }

        if (p.list) {
            const list = Array.isArray(p.list) ? p.list : [p.list]
            list.forEach(l => {
                if (l.category) targetCats.add(l.category.toLowerCase())
                if (l.cat) targetCats.add(l.cat.toLowerCase())
            })
        }

        const isBlocked = Array.from(targetCats).some(c => disabledCats.includes(c))

        if (isBlocked) {
            control.end = true
            await m.react('error')
            await m.reply(`ⓘ Los comandos de la categoría *${Array.from(targetCats).join(', ').toUpperCase()}* están desactivados en este chat.`)
        }
    }
}