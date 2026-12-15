// ./plugins/tools/plugin.plugin.js
import { Canvas, GlobalFonts } from '@napi-rs/canvas'
import got from 'got'
import fs from 'fs'
import path from 'path'

let fontsReady = false
async function initFonts() {
    if (fontsReady) return true
    const tempDir = path.join(process.cwd(), 'storage', 'temp')
    fs.mkdirSync(tempDir, { recursive: true })
    const list = [
        { name: 'AntonRegular', url: global.font?.Anton?.Regular, file: 'Anton-Regular.ttf' },
        { name: 'NunitoSans', url: global.font?.NunitoSans?.Bold, file: 'NunitoSans-Bold.ttf' }
    ]
    try {
        for (const f of list) {
            const fontPath = path.join(tempDir, f.file)
            if (!fs.existsSync(fontPath)) {
                if (!f.url) continue
                fs.writeFileSync(fontPath, await got(f.url, { timeout: { request: 10000 } }).buffer())
            }
            if (fs.existsSync(fontPath)) GlobalFonts.registerFromPath(fontPath, f.name)
        }
        fontsReady = true
    } catch (e) {
        console.error('[plugin] fuentes:', e.message)
    }
    return fontsReady
}

const roundRect = (ctx, x, y, w, h, r) => {
    r = Math.min(r, w / 2, h / 2)
    ctx.beginPath()
    ctx.moveTo(x + r, y)
    ctx.arcTo(x + w, y, x + w, y + h, r)
    ctx.arcTo(x + w, y + h, x, y + h, r)
    ctx.arcTo(x, y + h, x, y, r)
    ctx.arcTo(x, y, x + w, y, r)
    ctx.closePath()
}

const drawHudCorners = (ctx, x, y, w, h, color, offset = 10, len = 40, thickness = 4) => {
    ctx.strokeStyle = color
    ctx.lineWidth = thickness
    ctx.beginPath()
    ctx.moveTo(x - offset, y - offset + len); ctx.lineTo(x - offset, y - offset); ctx.lineTo(x - offset + len, y - offset)
    ctx.moveTo(x + w + offset - len, y - offset); ctx.lineTo(x + w + offset, y - offset); ctx.lineTo(x + w + offset, y - offset + len)
    ctx.moveTo(x - offset, y + h + offset - len); ctx.lineTo(x - offset, y + h + offset); ctx.lineTo(x - offset + len, y + h + offset)
    ctx.moveTo(x + w + offset - len, y + h + offset); ctx.lineTo(x + w + offset, y + h + offset); ctx.lineTo(x + w + offset, y + h + offset - len)
    ctx.stroke()
}

async function renderCard(d) {
    await initFonts()
    const fTitle = fontsReady ? 'AntonRegular, sans-serif' : 'sans-serif'
    const fBody = fontsReady ? 'NunitoSans, sans-serif' : 'sans-serif'
    const fMono = 'monospace'

    const S = 1080
    const canvas = new Canvas(S, S)
    const ctx = canvas.getContext('2d')

    const C_BG = '#050409', C_CARD = '#0d0b17'
    const A1 = '#a855f7', A2 = '#d8b4fe', A3 = '#94a3b8', A4 = '#e2e8f0'
    const C_LINE = 'rgba(148, 163, 184, 0.16)'

    ctx.fillStyle = C_BG
    ctx.fillRect(0, 0, S, S)

    const cx = 36, cy = 36, cw = S - 72, ch = S - 72
    ctx.save()
    roundRect(ctx, cx, cy, cw, ch, 28)
    ctx.fillStyle = C_CARD
    ctx.fill()
    ctx.strokeStyle = C_LINE
    ctx.lineWidth = 2
    ctx.stroke()
    ctx.clip()

    const glow = ctx.createRadialGradient(cx + 260, cy + 200, 30, cx + 260, cy + 200, 760)
    glow.addColorStop(0, 'rgba(168, 85, 247, 0.20)')
    glow.addColorStop(0.55, 'rgba(168, 85, 247, 0.04)')
    glow.addColorStop(1, 'rgba(0,0,0,0)')
    ctx.fillStyle = glow
    ctx.fillRect(cx, cy, cw, ch)

    ctx.fillStyle = 'rgba(168, 85, 247, 0.045)'
    ctx.font = `bold 300px ${fTitle}`
    ctx.textAlign = 'right'
    ctx.fillText(d.category.toUpperCase().slice(0, 7), cx + cw + 20, cy + ch + 40)
    ctx.restore()

    const px = 100

    ctx.fillStyle = A1
    ctx.fillRect(px, 132, 56, 5)
    ctx.textAlign = 'left'
    ctx.font = `bold 44px ${fMono}`
    ctx.fillText(d.kind, px + 76, 150)

    let size = 230
    const maxW = S - px * 2
    ctx.font = `bold ${size}px ${fTitle}`
    while (ctx.measureText(d.title).width > maxW && size > 110) {
        size -= 8
        ctx.font = `bold ${size}px ${fTitle}`
    }
    const tg = ctx.createLinearGradient(px, 0, px + Math.min(ctx.measureText(d.title).width, maxW), 0)
    tg.addColorStop(0, '#ffffff'); tg.addColorStop(0.55, A2); tg.addColorStop(1, A1)
    ctx.fillStyle = tg
    ctx.fillText(d.title, px, 190 + size * 0.95)
    const titleBottom = 190 + size * 0.95

    ctx.font = `bold 50px ${fBody}`
    const catTxt = d.category.toUpperCase()
    const catW = ctx.measureText(catTxt).width + 64
    const catY = titleBottom + 36
    roundRect(ctx, px, catY, catW, 84, 42)
    ctx.fillStyle = 'rgba(168, 85, 247, 0.18)'
    ctx.fill()
    ctx.strokeStyle = 'rgba(216, 180, 254, 0.45)'
    ctx.lineWidth = 2.5
    ctx.stroke()
    ctx.fillStyle = A2
    ctx.fillText(catTxt, px + 32, catY + 60)

    const bx = px, by = 590, gap = 26
    const bw = (S - px * 2 - gap * 2) / 3, bh = 230
    d.stats.forEach((s, i) => {
        const x = bx + i * (bw + gap)
        roundRect(ctx, x, by, bw, bh, 20)
        ctx.fillStyle = 'rgba(148, 163, 184, 0.06)'
        ctx.fill()
        ctx.strokeStyle = C_LINE
        ctx.lineWidth = 2
        ctx.stroke()
        ctx.textAlign = 'center'
        ctx.fillStyle = A3
        ctx.font = `bold 42px ${fMono}`
        ctx.fillText(s.label, x + bw / 2, by + 72)
        let vs = 112
        ctx.font = `bold ${vs}px ${fTitle}`
        while (ctx.measureText(s.value).width > bw - 36 && vs > 56) { vs -= 6; ctx.font = `bold ${vs}px ${fTitle}` }
        ctx.fillStyle = A4
        ctx.fillText(s.value, x + bw / 2, by + 190)
    })

    ctx.textAlign = 'left'
    let chipX = px
    const chipY = 858
    ctx.font = `bold 42px ${fBody}`
    for (const c of d.chips) {
        const w = ctx.measureText(c.text).width + 56
        if (chipX + w > S - px) break
        roundRect(ctx, chipX, chipY, w, 78, 39)
        ctx.fillStyle = c.on ? 'rgba(168, 85, 247, 0.22)' : 'rgba(148, 163, 184, 0.08)'
        ctx.fill()
        ctx.strokeStyle = c.on ? 'rgba(216, 180, 254, 0.5)' : C_LINE
        ctx.lineWidth = 2.5
        ctx.stroke()
        ctx.fillStyle = c.on ? A2 : A3
        ctx.fillText(c.text, chipX + 28, chipY + 54)
        chipX += w + 18
    }

    ctx.fillStyle = A3
    ctx.font = `bold 40px ${fMono}`
    ctx.fillText(d.footer, px, 990)

    drawHudCorners(ctx, cx + 22, cy + 22, cw - 44, ch - 44, A2, 0, 52, 4)
    return canvas.toBuffer('image/png')
}

const asArray = (v) => (Array.isArray(v) ? v : v ? [v] : [])
const norm = (s) => String(s || '').toLowerCase()
const trunc = (s, n) => (String(s).length > n ? String(s).slice(0, n - 1) + '…' : String(s))

function collect(modules) {
    const folder = modules.getFolder('plugins')
    const out = []
    for (const [rel, p] of folder.suffixFiles) {
        if (!p || typeof p !== 'object') continue
        const cases = asArray(p.case).map(String)
        const cats = asArray(p.category).map(String)
        const base = path.basename(rel).replace(/\.plugin\.js$/, '')
        out.push({
            rel,
            abs: path.join(folder.folder, rel),
            p,
            cases,
            name: cases[0] || base,
            base,
            category: (cats[0] || 'sin categoría').toLowerCase(),
            isCommand: Boolean(p.command),
            isBefore: Boolean(p.before)
        })
    }
    return out.sort((a, b) => a.name.localeCompare(b.name))
}

const prefixOf = (e) => (e.p.usePrefix === false ? '' : (global.config?.prefixes?.[0] || '.'))

function findPlugin(list, query) {
    const q = norm(query).replace(/\.plugin(\.js)?$/, '')
    return list.find(e => e.cases.some(c => norm(c) === q))
        || list.find(e => norm(e.base) === q || norm(e.base).replace(/^before\./, '') === q || norm(e.rel) === q)
        || null
}

function suggest(list, query) {
    const q = norm(query)
    return list.filter(e => e.cases.some(c => norm(c).includes(q)) || norm(e.base).includes(q)).slice(0, 6)
}

async function fileInfo(abs) {
    try {
        const [st, txt] = await Promise.all([fs.promises.stat(abs), fs.promises.readFile(abs, 'utf8')])
        return { size: st.size, lines: txt.split('\n').length, mtime: st.mtime }
    } catch {
        return { size: 0, lines: 0, mtime: null }
    }
}

const fmtSize = (b) => (b >= 1048576 ? (b / 1048576).toFixed(1) + ' MB' : b >= 1024 ? (b / 1024).toFixed(1) + ' KB' : b + ' B')

export default {
    command: true, usePrefix: true,
    case: ['plugin', 'plugins', 'pinfo'],
    category: 'herramientas',
    description: 'Muestra los metadatos de un plugin del bot o lista los plugins por categoría.',
    usage: ['plugin info ‹nombre›', 'plugin list', 'plugin list ‹categoría›'],
    script: async (m, { sock, modules }) => {
        const sub = norm(m.args[0])
        const isSuper = Boolean(m.sender.role('owner', 'root'))

        const all = collect(modules)
        const visible = all.filter(e => isSuper || !e.rel.startsWith('owner/'))

        if (sub === 'list' || sub === 'lista') {
            const cat = norm(m.args.slice(1).join(' '))
            if (!cat) {
                const groups = new Map()
                for (const e of visible) groups.set(e.category, (groups.get(e.category) || 0) + 1)
                const rows = [...groups].sort((a, b) => a[0].localeCompare(b[0]))
                    .map(([c, n]) => `- ${c} » ${n}`)
                return m.reply(`╭○ *Plugins* (${visible.length})\n${rows.join('\n')}\n╰╶╴──────╶╴─╶╴◯\n\nⓘ Usa: *.plugin list ‹categoría›* o *.plugin info ‹nombre›*`)
            }
            const inCat = visible.filter(e => e.category === cat)
            if (!inCat.length) return m.reply(`[!] No hay plugins en la categoría "${cat}". Usa *.plugin list*.`)
            const rows = inCat.map(e => `- ${e.name}${e.isBefore ? ' (evento)' : ''}`)
            return m.reply(`╭○ *${cat}* (${inCat.length})\n${rows.join('\n')}\n╰╶╴──────╶╴─╶╴◯\n\nⓘ Usa: *.plugin info ‹nombre›*`)
        }

        if (sub !== 'info') {
            return m.reply('ⓘ Uso:\n- *.plugin info ‹nombre›*\n- *.plugin list*\n- *.plugin list ‹categoría›*')
        }

        const query = m.args.slice(1).join(' ').trim()
        if (!query) return m.reply('ⓘ Indica el plugin: *.plugin info ‹nombre›*')

        const entry = findPlugin(visible, query)
        if (!entry) {
            const near = suggest(visible, query)
            return m.reply(`[!] No encontré el plugin "${query}".${near.length ? `\n\n¿Quisiste decir?\n${near.map(e => `- ${e.name}`).join('\n')}` : ''}`)
        }

        await m.react('wait')
        try {
            const { p } = entry
            const pre = prefixOf(entry)
            const info = await fileInfo(entry.abs)

            const priority = p.priority === Infinity ? '∞' : (p.priority ?? '—')
            const flags = [
                { text: entry.isBefore ? 'EVENTO' : entry.isCommand ? 'COMANDO' : 'MÓDULO', on: true },
                { text: p.usePrefix === false ? 'SIN PREFIJO' : 'PREFIJO', on: p.usePrefix !== false },
                ...(p.priority !== undefined ? [{ text: `PRIORIDAD ${priority}`, on: true }] : [])
            ]

            const image = await renderCard({
                kind: entry.isBefore ? 'PLUGIN ⌁ EVENTO' : 'PLUGIN ⌁ COMANDO',
                title: entry.name.toUpperCase(),
                category: entry.category,
                stats: [
                    { label: 'ALIAS', value: String(entry.cases.length || 0) },
                    { label: 'LÍNEAS', value: String(info.lines) },
                    { label: 'PESO', value: fmtSize(info.size) }
                ],
                chips: flags,
                footer: isSuper ? trunc(entry.rel, 34) : 'aethero ⌁ plugins'
            })

            const usage = asArray(p.usage)
            const body = [
                p.description ? `ⓘ ${p.description}` : 'ⓘ Sin descripción.',
                '',
                ...(usage.length ? ['✦ Uso', ...usage.map(u => `- ${pre}${u}`)] : []),
                ...(entry.cases.length > 1 ? ['', `✦ Alias: ${entry.cases.slice(1).join(', ')}`] : []),
                ...(isSuper ? ['', `✦ Archivo: ${entry.rel}`, ...(info.mtime ? [`✦ Modificado: ${info.mtime.toLocaleString('es-PE', { hour12: false })}`] : [])] : [])
            ].join('\n')

            const sameCat = visible.filter(e => e.category === entry.category)
            const idx = sameCat.indexOf(entry)
            const start = Math.max(0, Math.min(idx - 4, sameCat.length - 10))
            const catRows = sameCat.slice(start, start + 10).map(e => ({
                title: trunc(e.name, 24),
                description: trunc(e.p.description || e.rel, 70),
                id: `.plugin info ${e.name}`
            }))
            const cats = [...new Set(visible.map(e => e.category))].sort().slice(0, 10)
            const sections = [
                { title: `Categoría: ${entry.category}`.slice(0, 24), rows: catRows },
                { title: 'Otras categorías', rows: cats.map(c => ({ title: trunc(c, 24), description: `Ver plugins de ${c}`, id: `.plugin list ${c}` })) }
            ]

            const copyText = usage[0] ? `${pre}${usage[0]}` : `${pre}${entry.name}`
            const buttons = [
                { type: 'list', text: 'Buscar plugin', sections },
                { type: 'copy', text: 'Copiar uso', id: 'copy_usage', payload: copyText }
            ]
            if (sameCat.length > 1) {
                const prev = sameCat[(idx - 1 + sameCat.length) % sameCat.length]
                const next = sameCat[(idx + 1) % sameCat.length]
                buttons.push(
                    { type: 'reply', text: '‹ Anterior', id: `.plugin info ${prev.name}` },
                    { type: 'reply', text: 'Siguiente ›', id: `.plugin info ${next.name}` }
                )
            }

            await sock.sendMessage(m.chat.id, {
                productMenu: {
                    image,
                    title: entry.name,
                    description: entry.category,
                    price: info.lines,
                    ...(entry.cases.length && entry.cases.length < info.lines ? { salePrice: entry.cases.length } : {}),
                    currency: 'USD',
                    body,
                    footer: 'Aethero ⌁ plugin info',
                    inline: true,
                    buttons
                }
            }, { quoted: m.raw })

            await m.react('done')
        } catch (e) {
            console.error('[plugin info]', e)
            await m.react('error')
            await m.reply(`ⓘ No pude mostrar el plugin: ${e.message}`)
        }
    }
}
