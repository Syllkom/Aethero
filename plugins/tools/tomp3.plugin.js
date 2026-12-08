import fs from 'fs'
import path from 'path'
import crypto from 'crypto'
import ffmpeg from 'fluent-ffmpeg'

const MAX_INPUT = 50 * 1024 * 1024
const TIMEOUT = 90000
let busy = 0

export default {
    command: true, usePrefix: true,
    case: ['tomp3', 'toaudio'],
    category: 'herramientas',
    description: 'Extrae el audio de un video y lo convierte a MP3.',
    script: async (m, { sock }) => {
        if (!m.quoted || !m.quoted.content?.isMedia) return m.reply('Cita un video o audio para extraer el MP3.')
        
        await m.react('wait')
        const buffer = await m.getQuotedMedia()
        if (!buffer) return m.react('error')
        if (buffer.length > MAX_INPUT) {
            await m.react('error')
            return m.reply('ⓘ El archivo supera los 50 MB.')
        }
        if (busy >= 2) {
            await m.react('error')
            return m.reply('ⓘ Hay demasiadas conversiones en curso, intenta en un momento.')
        }

        const tempDir = path.join(process.cwd(), 'storage', 'temp')
        if (!fs.existsSync(tempDir)) fs.mkdirSync(tempDir, { recursive: true })
        
        const id = crypto.randomUUID()
        const inputPath = path.join(tempDir, `in_${id}.mp4`)
        const outputPath = path.join(tempDir, `out_${id}.mp3`)
        fs.writeFileSync(inputPath, buffer)
        busy++

        try {
            await new Promise((resolve, reject) => {
                const cmd = ffmpeg(inputPath)
                const timer = setTimeout(() => {
                    cmd.kill('SIGKILL')
                    reject(new Error('Tiempo de conversion agotado.'))
                }, TIMEOUT)
                cmd.noVideo()
                    .audioCodec('libmp3lame')
                    .audioBitrate(128)
                    .on('end', () => { clearTimeout(timer); resolve() })
                    .on('error', (err) => { clearTimeout(timer); reject(err) })
                    .save(outputPath)
            })

            const outBuffer = fs.readFileSync(outputPath)
            await sock.sendMessage(m.chat.id, { audio: outBuffer, mimetype: 'audio/mpeg', ptt: false }, { quoted: m.raw })
            await m.react('done')
        } catch (e) {
            await m.react('error')
            m.reply(`Error al extraer audio: ${e.message}`)
        } finally {
            busy--
            if (fs.existsSync(inputPath)) fs.unlinkSync(inputPath)
            if (fs.existsSync(outputPath)) fs.unlinkSync(outputPath)
        }
    }
}