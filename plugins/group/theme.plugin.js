// ./plugins/group/theme.plugin.js
import fs from 'fs/promises'
import path from 'path'
import crypto from 'crypto'
import got from 'got'
import { Jimp } from 'jimp'
import { fileTypeFromBuffer } from 'file-type'
import pb from 'protobufjs/minimal.js'
import * as baileysNs from '@whiskeysockets/baileys'
import { safeDownload } from '../../core/library/safeUrl.js'

const baileys = { ...baileysNs, ...(baileysNs.default || {}) }
const Writer = pb.Writer || pb.default?.Writer
const proto = baileys.proto || baileys.WAProto
const HAS_NATIVE_PROTO = Boolean(proto?.Message?.ChatThemeSetting)

const MAX_IMAGE_BYTES = 10 * 1024 * 1024
const COOLDOWN_MS = 8000
const cooldowns = (global.__themeCooldowns ||= new Map())

const FULL = ['Royal-Blue', 'Pearl-Indigo', 'Dark-Cerulean', 'Tyrian-Purple', 'Dune-Mono', 'Sunset-Orange', 'Charcoal-Green',
    'Merino-Teal', 'Persian-Plum', 'Brown', 'Cream', 'Emerald', 'Lemon', 'Lime', 'Pink', 'Red', 'Sunrise-Orange', 'Warm-Yellow']
const SCHEMES = new Set([
    'Default@Minimal', 'Default-Blue@Minimal', 'Default-Blue@Tonal@Minimal', 'Sky-Blue@Minimal', 'Sky-Blue@Tonal@Minimal',
    'Default-Mono@Minimal', 'Default-Mono@Tonal@Minimal', 'WhatsApp-Green', 'WhatsApp-Green@Minimal',
    ...FULL.flatMap(n => [n, `${n}@Tonal`, `${n}@Minimal`, `${n}@Tonal@Minimal`])
])

const COLOR_PRESETS = {
    rosa: { hex: 'ff69b4', scheme: 'Pink@Tonal' },
    azul: { hex: '1e90ff', scheme: 'Royal-Blue@Tonal' },
    celeste: { hex: '87ceeb', scheme: 'Sky-Blue@Minimal' },
    morado: { hex: '9b59b6', scheme: 'Tyrian-Purple@Tonal' },
    negro: { hex: '121212', scheme: 'Default-Mono@Tonal@Minimal' },
    verde: { hex: '2ecc71', scheme: 'Emerald@Tonal' },
    rojo: { hex: 'e74c3c', scheme: 'Red@Tonal' },
    amarillo: { hex: 'f1c40f', scheme: 'Warm-Yellow@Tonal' },
    naranja: { hex: 'e67e22', scheme: 'Sunset-Orange@Tonal' },
    marron: { hex: '8d6e63', scheme: 'Brown@Tonal' },
    crema: { hex: 'f5e6c8', scheme: 'Cream@Tonal' },
    blanco: { hex: 'f5f6fa', scheme: 'Default-Mono@Minimal' }
}
const PRESET_ALIASES = {
    pink: 'rosa', blue: 'azul', purple: 'morado', black: 'negro', green: 'verde',
    red: 'rojo', yellow: 'amarillo', orange: 'naranja', white: 'blanco', brown: 'marron', cream: 'crema', 'sky': 'celeste'
}
const ANIMATED = { gradient: 'gradient', iridescent: 'iridescent', aurora: 'aurora', lavalamp: 'lavaLamp' }
const RESET_WORDS = new Set(['reset', 'restablecer', 'quitar', 'default', 'clear', 'restore'])


const SCHEME_RE = { test: (v) => SCHEMES.has(v) }
const STOCK_RE = /^wallpaper_[a-z0-9_]+$/i

const isImageMedia = (msg) => {
    if (!msg?.content?.media) return false
    if (msg.type === 'imageMessage') return true
    return msg.type === 'documentMessage' && /^image\//i.test(msg.content.media.mimeType || '')
}

const pickMediaSource = (m) => {
    if (isImageMedia(m.quoted)) return m.quoted
    if (isImageMedia(m)) return m
    return null
}

const normalizeImage = async (buffer) => {
    const type = await fileTypeFromBuffer(buffer)
    if (!type || !/^image\//.test(type.mime)) throw new Error('El archivo no es una imagen valida.')
    try {
        const img = await Jimp.read(buffer)
        if (img.width > 1280 || img.height > 1280) img.scaleToFit({ w: 1280, h: 1280 })
        return await img.getBuffer('image/jpeg', { quality: 85 })
    } catch {
        return buffer
    }
}


const encryptChatWallpaper = (imgBuf) => {
    const mediaKey = crypto.randomBytes(32)
    const expanded = Buffer.from(
        crypto.hkdfSync('sha256', mediaKey, Buffer.alloc(32), Buffer.from('WhatsApp Chat Wallpaper Keys'), 112)
    )
    const iv = expanded.subarray(0, 16)
    const cipherKey = expanded.subarray(16, 48)
    const macKey = expanded.subarray(48, 80)

    const cipher = crypto.createCipheriv('aes-256-cbc', cipherKey, iv)
    const enc = Buffer.concat([cipher.update(imgBuf), cipher.final()])
    const mac = crypto.createHmac('sha256', macKey).update(Buffer.concat([iv, enc])).digest().subarray(0, 10)
    const encFile = Buffer.concat([enc, mac])

    return {
        encFile,
        mediaKey,
        fileSha256: crypto.createHash('sha256').update(imgBuf).digest(),
        fileEncSha256: crypto.createHash('sha256').update(encFile).digest()
    }
}

const uploadDirectWallpaperMms = async (sock, encFile, fileEncSha256) => {
    const mediaConn =
        (await sock.refreshMediaConn?.(false).catch(() => null)) ||
        (await sock.refreshMediaConn?.(true).catch(() => null))
    const auth = mediaConn?.auth
    const hosts = mediaConn?.hosts?.length ? mediaConn.hosts : [{ hostname: 'mmg.whatsapp.net' }]
    if (!auth) return null

    const token = fileEncSha256.toString('base64url')

    for (const h of hosts) {
        const host = h.hostname || h
        const url = `https://${host}/mms/chat-wallpaper-image/${encodeURIComponent(token)}?auth=${encodeURIComponent(auth)}&token=${encodeURIComponent(token)}`
        try {
            const res = await got.post(url, {
                headers: { 'Content-Type': 'application/octet-stream', Origin: 'https://web.whatsapp.com' },
                body: encFile,
                timeout: { request: 30000 },
                retry: { limit: 0 },
                throwHttpErrors: false
            })
            if (res.statusCode < 200 || res.statusCode >= 300) continue
            let json = null
            try { json = JSON.parse(res.body) } catch {}
            const directPath = json?.direct_path || json?.directPath
            if (directPath) return directPath
        } catch {}
    }
    return null
}

const uploadWallpaper = async (sock, imgBuf) => {
    const { encFile, mediaKey, fileSha256, fileEncSha256 } = encryptChatWallpaper(imgBuf)

    const directPath = await uploadDirectWallpaperMms(sock, encFile, fileEncSha256)
    if (directPath) return { directPath, mediaKey, fileEncSha256, fileSha256 }
    
    const tmpDir = path.resolve('./storage/temp')
    await fs.mkdir(tmpDir, { recursive: true })
    const tmpFile = path.join(tmpDir, `wp_${Date.now()}_${crypto.randomBytes(4).toString('hex')}.enc`)
    try {
        await fs.writeFile(tmpFile, encFile)
        const up = await sock.waUploadToServer(tmpFile, {
            fileEncSha256B64: fileEncSha256.toString('base64'),
            mediaType: 'image'
        })
        if (!up?.directPath) throw new Error('El servidor de WhatsApp no devolvio la ruta de la imagen.')
        return { directPath: up.directPath, mediaKey, fileEncSha256, fileSha256 }
    } finally {
        await fs.unlink(tmpFile).catch(() => {})
    }
}

const encodeChatThemePayloadManual = (themeObj) => {
    if (themeObj.stockImage || themeObj.animatedWallpaper) {
        throw new Error('Tu version de Baileys no soporta fondos de stock ni animados. Actualiza a @whiskeysockets/baileys 7.1.1 o superior.')
    }
    const w = Writer.create().uint32(8).int64(themeObj.settingTimestampMs || Date.now())
    if (themeObj.clearTheme) w.uint32(16).bool(true)
    if (themeObj.colorSchemeId) w.uint32(26).string(themeObj.colorSchemeId)

    if (themeObj.solidColor) {
        const { backgroundLightArgb, backgroundDarkArgb, isDoodleEnabled = true } = themeObj.solidColor
        w.uint32(90).fork()
            .uint32(13).fixed32(backgroundLightArgb)
            .uint32(21).fixed32(backgroundDarkArgb)
            .uint32(24).bool(isDoodleEnabled)
            .ldelim()
    } else if (themeObj.customImage) {
        const { directPath, mediaKey, fileEncSha256, fileSha256, dimLevel = 0 } = themeObj.customImage
        w.uint32(106).fork()
            .uint32(10).string(directPath)
            .uint32(18).bytes(mediaKey)
            .uint32(26).bytes(fileEncSha256)
            .uint32(34).bytes(fileSha256)
            .uint32(45).float(dimLevel)
            .ldelim()
    }
    const themeBytes = w.finish()
    return Writer.create().uint32(98).fork().uint32(16).int32(34).uint32(242).bytes(themeBytes).ldelim().finish()
}

const encodeThemeMessage = (setting) => {
    if (HAS_NATIVE_PROTO) {
        return proto.Message.encode({ protocolMessage: { type: 34, chatThemeSetting: setting } }).finish()
    }
    return encodeChatThemePayloadManual(setting)
}

const parseColor = (q) => {
    const clean = q.replace(/^#/, '')
    if (/^[0-9a-f]{6}$/i.test(clean)) return clean.toLowerCase()
    if (/^[0-9a-f]{3}$/i.test(clean)) return clean.split('').map(c => c + c).join('').toLowerCase()
    return null
}

const argb = (hex) => (0xff000000 | parseInt(hex, 16)) >>> 0

const darken = (hex, f = 0.45) => {
    const n = parseInt(hex, 16)
    const c = (v) => Math.max(0, Math.min(255, Math.round(v * f)))
    return ((c((n >> 16) & 255) << 16) | (c((n >> 8) & 255) << 8) | c(n & 255)).toString(16).padStart(6, '0')
}

const resolvePreset = (word) => {
    const key = PRESET_ALIASES[word?.toLowerCase()] || word?.toLowerCase()
    return COLOR_PRESETS[key] ? { key, ...COLOR_PRESETS[key] } : null
}

const parseArgs = (q) => {
    let text = q
    let dimLevel
    const dim = text.match(/\b(?:dim|oscuridad)\s*[:=]?\s*(\d{1,3})\s*%?/i)
    if (dim) {
        dimLevel = Math.min(100, Number(dim[1])) / 100
        text = text.replace(dim[0], ' ')
    }
    return { dimLevel, tokens: text.trim().split(/\s+/).filter(Boolean) }
}

const HELP = (p) => [
    '╭○ *Tema del grupo*',
    '╵ Cambia el tema, el fondo y las burbujas del chat para todos.',
    '╵',
    `╵ ${p}tema #ff69b4  ›  color liso (hex)`,
    `╵ ${p}tema rosa  ›  color predefinido (con burbujas)`,
    `╵ ${p}tema ‹foto›  ›  responde o envía una imagen`,
    `╵ ${p}tema ‹foto› rosa  ›  imagen + burbujas de ese color`,
    `╵ ${p}tema ‹url›  ›  imagen desde un enlace`,
    `╵ ${p}tema animado aurora  ›  gradient, iridescent, aurora, lavaLamp`,
    `╵ ${p}tema stock wallpaper_xxx  ›  fondo de stock por ID`,
    `╵ ${p}tema esquema Sunset-Orange  ›  solo burbujas/colores`,
    `╵ ${p}tema reset  ›  restablecer`,
    '╵',
    `╵ Extra: agrega *dim 40* para oscurecer el fondo (0-100).`,
    `╵ Colores: ${Object.keys(COLOR_PRESETS).join(', ')}`,
    '╰╶╴──────╶╴─╶╴◯'
].join('\n')

export default {
    command: true, usePrefix: true,
    case: ['tema', 'theme', 'settheme', 'temagc', 'fondo', 'wallpaper'],
    category: 'group',
    description: 'Cambia el tema, fondo y burbujas del chat del grupo para todos los miembros.',
    usage: ['tema ‹#hex / color›', 'tema ‹foto o url› [color]', 'tema animado ‹nombre›', 'tema stock ‹id›', 'tema esquema ‹id›', 'tema reset'],
    script: async (m, { sock }) => {
        if (!m.chat.isGroup) return m.sms('group')
        if (!(m.sender.isAdmin || m.sender.role('owner', 'root', 'bot'))) return m.sms('admin')

        const q = (m.text || '').trim()
        const source = pickMediaSource(m)
        const urlMatch = q.match(/(https?:\/\/\S+)/i)

        if (!q && !source) return m.reply(HELP('.'))

        const wait = (cooldowns.get(m.chat.id) || 0) + COOLDOWN_MS - Date.now()
        if (wait > 0) return m.reply(`ⓘ Espera ${Math.ceil(wait / 1000)}s antes de cambiar el tema otra vez.`)
        cooldowns.set(m.chat.id, Date.now())

        await m.react('wait')
        try {
            const { dimLevel, tokens: rawTokens } = parseArgs(urlMatch ? q.replace(urlMatch[1], ' ') : q)
            const tokens = rawTokens
            const first = (tokens[0] || '').toLowerCase()
            const setting = { settingTimestampMs: Date.now() }
            let label

            if (RESET_WORDS.has(first)) {
                setting.clearTheme = true
                label = 'tema predeterminado'
            } else if (first === 'animado' || first === 'animated') {
                const id = ANIMATED[(tokens[1] || '').toLowerCase()]
                if (!id) throw new Error(`Elige un fondo animado: ${Object.values(ANIMATED).join(', ')}.`)
                setting.animatedWallpaper = { animatedWallpaperId: id, dimLevel: dimLevel ?? 0 }
                const scheme = tokens[2] && (resolvePreset(tokens[2])?.scheme || (SCHEME_RE.test(tokens[2]) ? tokens[2] : null))
                if (scheme) setting.colorSchemeId = scheme
                label = `fondo animado ${id}`
            } else if (first === 'stock') {
                const id = tokens[1]
                if (!id || !STOCK_RE.test(id)) throw new Error('Indica un ID de stock valido, por ejemplo: wallpaper_joshua_tree_moon_001.')
                setting.stockImage = { stockImageId: id, dimLevel: dimLevel ?? 0 }
                const scheme = tokens[2] && (resolvePreset(tokens[2])?.scheme || (SCHEME_RE.test(tokens[2]) ? tokens[2] : null))
                if (scheme) setting.colorSchemeId = scheme
                label = `fondo de stock ${id}`
            } else if (first === 'esquema' || first === 'scheme') {
                const scheme = resolvePreset(tokens[1])?.scheme || tokens[1]
                if (!scheme || !SCHEME_RE.test(scheme)) throw new Error('Esquema no valido. Ejemplos: Sunset-Orange, Pink@Tonal, Default-Mono@Minimal, Emerald@Tonal@Minimal.')
                setting.colorSchemeId = scheme
                label = `esquema ${scheme}`
            } else if (source || urlMatch) {
                let raw
                if (source) {
                    raw = await source.content.media.download()
                } else {
                    raw = (await safeDownload(urlMatch[1], { maxBytes: MAX_IMAGE_BYTES })).buffer
                }
                if (!Buffer.isBuffer(raw) || !raw.length) throw new Error('No se pudo descargar la imagen.')
                if (raw.length > MAX_IMAGE_BYTES) throw new Error('La imagen supera los 10 MB.')

                const img = await normalizeImage(raw)
                const up = await uploadWallpaper(sock, img)
                setting.customImage = { ...up, dimLevel: dimLevel ?? 0 }

                // Un color/esquema junto a la imagen define las burbujas
                const word = tokens[0]
                const preset = word && resolvePreset(word)
                if (preset) setting.colorSchemeId = preset.scheme
                else if (word && SCHEME_RE.test(word) && /[A-Z@-]/.test(word)) setting.colorSchemeId = word
                label = (source ? 'fondo con imagen' : 'fondo desde enlace') + (setting.colorSchemeId ? ` + burbujas ${setting.colorSchemeId}` : '')
            } else {
                const preset = resolvePreset(first)
                const hex = preset?.hex || parseColor(first)
                if (!hex) {
                    cooldowns.delete(m.chat.id)
                    await m.react('error')
                    return m.reply(`ⓘ Formato no reconocido.\n\n${HELP('.')}`)
                }
                setting.solidColor = {
                    backgroundLightArgb: argb(hex),
                    backgroundDarkArgb: argb(preset ? hex : darken(hex)),
                    isDoodleEnabled: true
                }
                if (preset?.scheme) setting.colorSchemeId = preset.scheme
                label = preset ? `${preset.key} (#${hex.toUpperCase()})` : `#${hex.toUpperCase()}`
            }

            const msg = encodeThemeMessage(setting)

            const me = sock.user || sock.authState?.creds?.me || {}
            const meta = await m.chat.metaData?.().catch(() => null)
            const mode = meta?.addressingMode || 'lid'
            const meId = mode === 'lid' && me.lid ? me.lid : me.id
            if (!meId) throw new Error('No se pudo obtener la identidad del bot.')

            const { ciphertext } = await sock.signalRepository.encryptGroupMessage({
                group: m.chat.id,
                data: baileys.writeRandomPadMax16(msg),
                meId
            })

            await sock.sendNode({
                tag: 'message',
                attrs: {
                    id: baileys.generateMessageIDV2(me.id),
                    to: m.chat.id,
                    type: 'media',
                    addressing_mode: mode
                },
                content: [{
                    tag: 'enc',
                    attrs: { v: '2', type: 'skmsg', mediatype: 'chat_theme' },
                    content: ciphertext
                }]
            })

            await m.react('done')
            return m.reply(`✓ Tema del grupo actualizado: *${label}*.`)
        } catch (e) {
            cooldowns.delete(m.chat.id)
            console.error('[tema]', e)
            await m.react('error')
            return m.reply(`ⓘ No se pudo cambiar el tema.\n_${e.message || e}_`)
        }
    }
}
  
