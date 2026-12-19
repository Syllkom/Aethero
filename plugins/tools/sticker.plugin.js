// ./plugins/tools/sticker.plugin.js
import crypto from 'crypto'
import { imageWebp, videoWebp, stickerWebp } from '../../library/media/mediaConverter.js'

const DEFAULTS = { packname: 'Aethero', author: 'Aethero by Orwyth' }

const MAX_SECONDS = 10

const AUDIO_TTL = 10 * 60 * 1000
const audioCache = (global.astkCache ??= new Map())

const sweepAudioCache = () => {
    const now = Date.now()
    for (const [key, item] of audioCache) if (item.expires < now) audioCache.delete(key)
}

async function videoAudioSticker(m, sock, raw, still = false) {
    try {
        await m.react('wait')
        const msg = raw.message?.ephemeralMessage?.message
            || raw.message?.viewOnceMessage?.message
            || raw.message?.documentWithCaptionMessage?.message
            || raw.message
            || {}
        const seconds = msg.videoMessage?.seconds || 0
        if (seconds > MAX_SECONDS) {
            await m.react('error')
            return m.reply(`⚠ El video no debe durar más de ${MAX_SECONDS} segundos.`)
        }
        const duration = seconds || MAX_SECONDS

        const video = await sock.downloadMedia(raw)
        if (!video?.length) throw new Error('No pude descargar el video.')

        const dbConfig = await global.db.open('sticker_config')
        const userConf = dbConfig['@users']?.[m.sender.id] || {}
        const options = {
            packname: userConf.packname ?? DEFAULTS.packname,
            author: userConf.author ?? DEFAULTS.author,
            categories: [],
            seconds: duration
        }

        const sticker = still ? video : await videoWebp(video, options)
        if (!sticker) throw new Error('No pude convertir el video a sticker.')
        console.log(`[sticker] audio+video: ${seconds || '?'}s -> sticker ${duration}s, webp ${(sticker.length / 1024).toFixed(0)} KB`)

        try {
            await sock.sendMessage(m.chat.id, { audioSticker: { audio: video, sticker, maxSeconds: duration } })
        } catch (e) {
            if (/ffmpeg/i.test(e.message)) throw new Error('El video no tiene audio (o no pude leerlo).')
            throw e
        }
        await m.react('done')
    } catch (e) {
        await m.react('error')
        await m.reply(`No se pudo crear el sticker: ${e.message}`)
    }
}

async function audioSticker(m, sock) {
    sweepAudioCache()
    const userKey = m.sender.id

    if (m.args[1]?.toLowerCase() === 'save') {
        if (!['stickerMessage', 'imageMessage'].includes(m.quoted?.type)) {
            return m.reply('Cita un sticker (o una imagen) con `.sticker audio save`.')
        }
        const buffer = await m.getQuotedMedia()
        if (!buffer) return m.reply('No pude descargar el sticker.')

        audioCache.set(userKey, { buffer, expires: Date.now() + AUDIO_TTL })
        return m.reply('Sticker guardado ✓ Ahora cita un audio con `.sticker audio` (vence en 10 min).')
    }

    const quotedRaw = m.quoted ? (m.quoted.raw || m.quoted) : null
    const videoRaw = m.quoted?.type === 'videoMessage' ? quotedRaw : (!m.quoted && m.type === 'videoMessage' ? m.raw : null)
    if (videoRaw) return videoAudioSticker(m, sock, videoRaw, ['foto', 'img', 'static'].includes(m.args[1]?.toLowerCase()))

    if (m.quoted?.type !== 'audioMessage') {
        return m.reply('Cita un *video* o un *audio* con `.sticker audio`.\n- Video: sticker animado con el audio del video.\n- Audio: sticker con ese audio (puedes guardar uno antes con `.sticker audio save`).')
    }

    try {
        await m.react('wait')

        const audio = await m.getQuotedMedia()
        if (!audio) throw new Error('No pude descargar el audio.')

        const saved = audioCache.get(userKey)
        const sticker = m.type === 'imageMessage' && m.content?.media
            ? await m.content.media.download()
            : saved?.buffer ?? await sock.profilePictureUrl(m.bot.id, 'image')

        await sock.sendMessage(m.chat.id, { audioSticker: { audio, sticker } })

        if (saved && sticker === saved.buffer) audioCache.delete(userKey)
        await m.react('done')
    } catch (e) {
        await m.react('error')
        await m.reply(`No se pudo crear el sticker: ${e.message}`)
    }
}

function isWebP(buffer) {
    return buffer.length >= 12 &&
        buffer.toString('ascii', 0, 4) === 'RIFF' &&
        buffer.toString('ascii', 8, 12) === 'WEBP'
}

function isAnimatedWebP(buffer) {
    if (!isWebP(buffer)) return false
    let offset = 12
    while (offset < buffer.length - 8) {
        const chunk = buffer.toString('ascii', offset, offset + 4)
        const size = buffer.readUInt32LE(offset + 4)
        if (chunk === 'VP8X' && (buffer[offset + 8] & 0x02)) return true
        if (chunk === 'ANIM' || chunk === 'ANMF') return true
        offset += 8 + size + (size % 2)
    }
    return false
}

function classifySticker(buffer, isLottie = false) {
    if (isLottie) {
        return { ext: 'json', mimetype: 'application/json', isAnimated: true, isLottie: true }
    }
    return { ext: 'webp', mimetype: 'image/webp', isAnimated: isAnimatedWebP(buffer), isLottie: false }
}

export default {
    command: true, usePrefix: true,
    case: ['sticker', 's', 'wm', 'take', 'tspk', 'addtspk', 'deltspk', 'packsticker'],
    description: 'Convierte imágenes, videos o stickers a formato sticker con metadatos personalizados o administra packs oficiales.',
    category: 'herramientas',
    usage: [
        's ‹imagen/video›',
        's set ‹pack›|‹autor›',
        's set reset',
        's audio (citando un video: sticker animado con su audio)',
        's audio foto (citando un video: sticker estático con su audio)',
        's audio (citando un audio)',
        's audio save (citando un sticker o imagen)',
        'wm ‹pack›|‹autor›',
        'take ‹pack›|‹autor›',
        'addtspk (citando sticker)',
        'deltspk (citando sticker)',
        'tspk'
    ],
    script: async (m, { sock }) => {
        const sub = ['sticker', 's'].includes(m.command) ? m.args[0]?.toLowerCase() : ''

        if (sub === 'audio') return audioSticker(m, sock)

        const dbConfig = await global.db.open('sticker_config')
        dbConfig['@users'] ||= {}
        const userConf = dbConfig['@users'][m.sender.id] || {}

        let packname = userConf.packname ?? DEFAULTS.packname
        let author = userConf.author ?? DEFAULTS.author

        if (sub === 'set') {
            const setText = m.text.trim().replace(/^set\b\s*/i, '')
            if (setText.toLowerCase() === 'reset') {
                delete dbConfig['@users'][m.sender.id]
                return m.reply(`✓ *Configuración restaurada*\n- Pack: ${DEFAULTS.packname}\n- Autor: ${DEFAULTS.author}`)
            }

            if (!setText.includes('|')) {
                return m.reply(
                    `╭○ *Configuración de Stickers*\n` +
                    `╵ ✧ Pack: ${userConf.packname !== undefined ? `"${userConf.packname}"` : `${DEFAULTS.packname} (Por defecto)`}\n` +
                    `╵ ✦ Autor: ${userConf.author !== undefined ? `"${userConf.author}"` : `${DEFAULTS.author} (Por defecto)`}\n` +
                    `╰╶╴──────╶╴─╶╴◯\n\n` +
                    `ⓘ Para cambiar usa: *.sticker set Pack | Autor*\n` +
                    `ⓘ Para dejar uno vacío: *.sticker set | Autor* o *.sticker set Pack |*\n` +
                    `ⓘ Para reiniciar: *.sticker set reset*`
                )
            }

            const [p, a] = setText.split('|').map(s => s.trim())
            dbConfig['@users'][m.sender.id] = { packname: p ?? '', author: a ?? '' }
            return m.reply(`✓ *Metadatos actualizados*\n- Pack: ${p ?? ''}\n- Autor: ${a ?? ''}`)
        }

        const dbPacks = await global.db.open('@stickerPacks')
        dbPacks[m.sender.id] ||= []
        const packList = dbPacks[m.sender.id]

        if (m.command === 'tspk' || m.command === 'packsticker') {
            if (!packList.length) {
                return m.reply('ⓘ El pack está vacío. Agrega stickers respondiendo a uno con *.addtspk*')
            }

            await m.react('wait')
            try {
                await sock.sendStickerPack(m.chat.id, {
                    name: packname,
                    publisher: author,
                    stickers: packList
                }, { quoted: m.raw })
                return await m.react('done')
            } catch (e) {
                await m.react('error')
                return m.reply(`ⓘ Error al generar pack: ${e.message}`)
            }
        }

        if (m.command === 'addtspk') {
            const targetRaw = (m.quoted && (m.quoted.raw || m.quoted)) || m.raw
            const targetMsg = targetRaw.message?.ephemeralMessage?.message
                || targetRaw.message?.viewOnceMessage?.message
                || targetRaw.message?.documentWithCaptionMessage?.message
                || targetRaw.message
                || {}

            const isSticker = !!targetMsg.stickerMessage
            if (!isSticker) {
                return m.reply('ⓘ Responde a un sticker para agregarlo a tu pack.')
            }

            await m.react('wait')
            const buffer = await sock.downloadMedia(targetRaw)
            if (!buffer || !buffer.length) {
                await m.react('error')
                return m.reply('ⓘ No se pudo descargar el sticker.')
            }

            const shaHex = crypto.createHash('sha256').update(buffer).digest('hex')
            if (packList.some(v => v.sha256 === shaHex)) {
                await m.react('error')
                return m.reply('ⓘ Este sticker ya está en tu pack.')
            }

            const classification = classifySticker(buffer, targetMsg.stickerMessage?.isLottie)
            packList.push({
                sha256: shaHex,
                buffer: buffer.toString('base64'),
                ...classification
            })

            await m.react('done')
            const label = classification.isLottie ? 'lottie' : classification.isAnimated ? 'animado' : 'estático'
            return m.reply(`✓ Sticker ${label} agregado. Total: ${packList.length} en tu pack.`)
        }

        if (m.command === 'deltspk') {
            const targetRaw = (m.quoted && (m.quoted.raw || m.quoted)) || m.raw
            const targetMsg = targetRaw.message?.ephemeralMessage?.message
                || targetRaw.message?.viewOnceMessage?.message
                || targetRaw.message?.documentWithCaptionMessage?.message
                || targetRaw.message
                || {}

            const isSticker = !!targetMsg.stickerMessage
            if (!isSticker) {
                return m.reply('ⓘ Responde a un sticker para eliminarlo de tu pack.')
            }

            await m.react('wait')
            const buffer = await sock.downloadMedia(targetRaw)
            if (!buffer || !buffer.length) {
                await m.react('error')
                return m.reply('ⓘ No se pudo descargar el sticker.')
            }

            const shaHex = crypto.createHash('sha256').update(buffer).digest('hex')
            const idx = packList.findIndex(v => v.sha256 === shaHex)
            if (idx === -1) {
                await m.react('error')
                return m.reply('ⓘ El sticker no existe en tu pack.')
            }

            packList.splice(idx, 1)
            await m.react('done')
            return m.reply(`✓ Sticker eliminado. Quedan ${packList.length} en tu pack.`)
        }

        if (['wm', 'take'].includes(m.command) && m.text) {
            if (m.text.includes('|')) {
                const [p, a] = m.text.split('|').map(s => s.trim())
                packname = p ?? ''
                author = a ?? ''
            } else {
                packname = m.text.trim()
                author = ''
            }
        }

        await m.react('wait')

        try {
            const targetRaw = (m.quoted && (m.quoted.raw || m.quoted)) || m.raw
            const targetMsg = targetRaw.message?.ephemeralMessage?.message 
                || targetRaw.message?.viewOnceMessage?.message 
                || targetRaw.message?.documentWithCaptionMessage?.message 
                || targetRaw.message 
                || {}

            const isImage = !!targetMsg.imageMessage
            const isVideo = !!targetMsg.videoMessage
            const isSticker = !!targetMsg.stickerMessage

            if (!isImage && !isVideo && !isSticker) {
                await m.react('error')
                return m.reply('ⓘ Responde o envía una *imagen*, *video corto* o *sticker*.')
            }

            const mediaBuffer = await sock.downloadMedia(targetRaw)
            if (!mediaBuffer || !mediaBuffer.length) {
                await m.react('error')
                return m.reply('ⓘ No se pudo descargar el archivo multimedia.')
            }

            const options = { packname, author, categories: [] }
            let finalSticker = null

            if (isImage) {
                finalSticker = await imageWebp(mediaBuffer, options)
            }
            else if (isVideo) {
                const duration = targetMsg.videoMessage?.seconds || 0
                if (duration > MAX_SECONDS) {
                    await m.react('error')
                    return m.reply(`⚠ El video no debe durar más de ${MAX_SECONDS} segundos.`)
                }
                finalSticker = await videoWebp(mediaBuffer, { ...options, seconds: duration || MAX_SECONDS })
            }
            else if (isSticker) {
                finalSticker = await stickerWebp(mediaBuffer, options)
            }

            if (!finalSticker) {
                await m.react('error')
                return m.reply('ⓘ Error al procesar el sticker.')
            }

            await sock.sendMessage(m.chat.id, {
                sticker: finalSticker
            }, { quoted: m.raw })

            await m.react('done')

        } catch (e) {
            await m.react('error')
            m.reply(`ⓘ Error al crear sticker: ${e.message}`)
        }
    }
}
