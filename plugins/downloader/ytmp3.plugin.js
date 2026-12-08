// ./plugins/downloader/ytmp3.plugin.js
import got from 'got'
import yts from 'yt-search'
import { safeDownload } from '../../core/library/safeUrl.js'

const hostIn = (value, domains) => {
    try {
        const h = new URL(value).hostname.toLowerCase()
        return domains.some(d => h === d || h.endsWith('.' + d))
    } catch { return false }
}

export default {
    command: true, usePrefix: true,
    case: ['yta', 'ytmp3', 'myaudio', 'audio'],
    description: 'Descarga audios MP3 de YouTube en alta calidad desde un enlace o término de búsqueda.',
    category: 'downloader',
    usage: 'yta ‹url/busqueda›',
    script: async (m, { sock }) => {
        let input = m.text.trim()
        if (!input) return m.reply('ⓘ Ingresa un enlace o nombre del video de YouTube.\n\n*Ejemplo:*\n.yta Cartoon On & On')

        await m.react('wait')

        try {
            if (!hostIn(input, ['youtube.com', 'youtu.be', 'music.youtube.com'])) {
                const search = await yts(input)
                const videos = (search.videos || []).filter(v => v && v.videoId && !v.type?.includes('channel'))
                if (!videos.length) {
                    await m.react('error')
                    return m.reply('ⓘ No se encontraron resultados en YouTube.')
                }
                input = videos[0].url || `https://www.youtube.com/watch?v=${videos[0].videoId}`
            }

            const apiUrl = `https://api.azbry.com/api/download/ytmp3?url=${encodeURIComponent(input)}`
            const { body } = await got(apiUrl, { responseType: 'json', timeout: { request: 25000 }, retry: { limit: 2 } })

            if (!body?.status || !body.result?.download) {
                await m.react('error')
                return m.reply('ⓘ No se pudo obtener el audio de este enlace.')
            }

            const { download: audioUrl, title } = body.result

            const { buffer } = await safeDownload(audioUrl, { maxBytes: 30 * 1024 * 1024, timeout: 60000 })

            await sock.sendMessage(m.chat.id, {
                audio: buffer,
                mimetype: 'audio/mpeg',
                fileName: `${title}.mp3`,
                ptt: false
            }, { quoted: m.raw })

            await m.react('done')

        } catch (e) {
            console.error('YTA Downloader Error:', e.message)
            await m.react('error')
            await m.reply(`ⓘ Error al descargar el audio: ${e.message}`)
        }
    }
}