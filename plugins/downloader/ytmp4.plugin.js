// ./plugins/downloader/ytmp4.plugin.js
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
    case: ['ytv', 'ytmp4', 'myvideo', 'video'],
    description: 'Descarga videos MP4 de YouTube en alta calidad desde un enlace o término de búsqueda.',
    category: 'downloader',
    usage: 'ytv ‹url/busqueda›',
    script: async (m, { sock }) => {
        let input = m.text.trim()
        if (!input) return m.reply('ⓘ Ingresa un enlace o nombre del video de YouTube.\n\n*Ejemplo:*\n.ytv Cartoon On & On')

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

            const apiUrl = `https://api.azbry.com/api/download/ytmp4?url=${encodeURIComponent(input)}`
            const { body } = await got(apiUrl, { responseType: 'json', timeout: { request: 30000 }, retry: { limit: 2 } })

            if (!body?.status || !body.result?.download) {
                await m.react('error')
                return m.reply('ⓘ No se pudo obtener el video de este enlace.')
            }

            const { download: videoUrl, title, quality } = body.result

            const { buffer } = await safeDownload(videoUrl, { maxBytes: 60 * 1024 * 1024, timeout: 120000 })

            await sock.sendMessage(m.chat.id, {
                video: buffer,
                mimetype: 'video/mp4',
                fileName: `${title}.mp4`,
                caption: `✓ *${title}*\n- Calidad: [${quality || 'HD'}]`
            }, { quoted: m.raw })

            await m.react('done')

        } catch (e) {
            console.error('YTV Downloader Error:', e.message)
            await m.react('error')
            await m.reply(`ⓘ Error al descargar el video: ${e.message}`)
        }
    }
}