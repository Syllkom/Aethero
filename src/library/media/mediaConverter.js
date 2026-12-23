// ./library/media/mediaConverter.js
import ff from 'fluent-ffmpeg'
import webp from 'node-webpmux'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { getFFmpegPath } from './ffmpegResolver.js'
import { loadCanvas } from './canvasLoader.js'
import { withFFmpeg } from './ffmpegPool.js'

const ffmpegBinary = getFFmpegPath()
if (ffmpegBinary) {
    ff.setFfmpegPath(ffmpegBinary)
}

// Imagen → WebP 512×512 con transparencia. Usa canvas; si no está disponible
// (p. ej. Termux de 32 bits) recurre a ffmpeg, que da el mismo resultado visual.
async function imageBufferToWebp(mediaBuffer) {
    let canvasLib
    try {
        canvasLib = await loadCanvas()
    } catch (e) {
        if (e?.code !== 'CAPABILITY_MISSING') throw e
        return imageBufferToWebpFfmpeg(mediaBuffer)
    }

    const { Canvas, loadImage } = canvasLib
    const img = await loadImage(mediaBuffer)
    const canvas = new Canvas(512, 512)
    const ctx = canvas.getContext('2d')

    const scale = Math.min(512 / img.width, 512 / img.height)
    const w = img.width * scale
    const h = img.height * scale
    const x = (512 - w) / 2
    const y = (512 - h) / 2

    ctx.drawImage(img, x, y, w, h)
    return await canvas.toBuffer('image/webp')
}

async function imageBufferToWebpFfmpeg(mediaBuffer) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stk-img-'))
    const input = path.join(dir, 'in')
    const output = path.join(dir, 'out.webp')
    try {
        fs.writeFileSync(input, mediaBuffer)
        await withFFmpeg(() => new Promise((resolve, reject) => {
            ff(input)
                .outputOptions([
                    '-vcodec', 'libwebp',
                    '-vf', 'scale=512:512:force_original_aspect_ratio=decrease,format=rgba,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=#00000000',
                    '-frames:v', '1',
                    '-q:v', '80',
                    '-an'
                ])
                .toFormat('webp')
                .on('error', reject)
                .on('end', resolve)
                .save(output)
        }))
        return fs.readFileSync(output)
    } finally {
        fs.rmSync(dir, { recursive: true, force: true })
    }
}

// Perfiles de compresión, de mejor a peor calidad. Se prueba cada uno hasta que el webp cabe en `maxBytes`.
const WEBP_PROFILES = [
    { fps: 15, quality: 65 },
    { fps: 12, quality: 50 },
    { fps: 10, quality: 40 },
    { fps: 8, quality: 30 },
    { fps: 6, quality: 22 }
]
const STICKER_MAX_BYTES = 500 * 1024

function encodeWebp(inputFile, outputFile, { fps, quality, seconds }) {
    const videoFilter = `scale=512:512:force_original_aspect_ratio=decrease,fps=${fps},format=rgba,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=#00000000`

    return withFFmpeg(() => new Promise((resolve, reject) => {
        ff(inputFile)
            .outputOptions([
                '-vcodec', 'libwebp',
                '-vf', videoFilter,
                '-loop', '0',
                '-ss', '00:00:00',
                '-t', String(seconds),
                '-q:v', String(quality),
                '-preset', 'default',
                '-an',
                '-vsync', '0'
            ])
            .toFormat('webp')
            .on('error', reject)
            .on('end', resolve)
            .save(outputFile)
    }))
}

// `seconds`: duración máxima del sticker. `maxBytes`: peso objetivo (WhatsApp documenta 500 KB para animados).
async function videoBufferToWebp(mediaBuffer, { seconds = 10, maxBytes = STICKER_MAX_BYTES } = {}) {
    // os.tmpdir() y no storage/temp: el recolector de basura vacía esa carpeta cada 60 s
    // y una compresión larga se quedaría sin archivos a mitad de camino.
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stk-'))
    const input = path.join(dir, 'in.mp4')
    const output = path.join(dir, 'out.webp')

    try {
        fs.writeFileSync(input, mediaBuffer)

        // Los videos largos arrancan con un perfil más ligero para no repetir intentos inútiles.
        let index = seconds > 30 ? 3 : seconds > 10 ? 1 : 0
        let result = null

        for (; index < WEBP_PROFILES.length; index++) {
            await encodeWebp(input, output, { ...WEBP_PROFILES[index], seconds })
            result = fs.readFileSync(output)
            if (result.length <= maxBytes) break
        }

        return result
    } finally {
        fs.rmSync(dir, { recursive: true, force: true })
    }
}

async function writeExif(mediaBuffer, metadata = {}, isVideo = false) {
    try {
        const webpBuffer = isVideo 
            ? await videoBufferToWebp(mediaBuffer, metadata) 
            : await imageBufferToWebp(mediaBuffer)

        const packname = metadata.packname ?? 'Aethero'
        const author = metadata.author ?? 'Engine'
        const categories = metadata.categories || ['🤖']

        const img = new webp.Image()
        const json = {
            'sticker-pack-name': packname,
            'sticker-pack-publisher': author,
            'emojis': categories
        }

        const exifAttr = Buffer.from([
            0x49, 0x49, 0x2A, 0x00, 0x08, 0x00, 0x00, 0x00, 0x01, 0x00, 0x41, 0x57,
            0x07, 0x00, 0x00, 0x00, 0x00, 0x00, 0x16, 0x00, 0x00, 0x00
        ])

        const jsonBuff = Buffer.from(JSON.stringify(json), 'utf-8')
        const exif = Buffer.concat([exifAttr, jsonBuff])
        exif.writeUIntLE(jsonBuff.length, 14, 4)

        await img.load(webpBuffer)
        img.exif = exif

        return await img.save(null)

    } catch (error) {
        console.error('Error en writeExif:', error)
        throw error
    }
}

async function stickerWebp(stickerBuffer, metadata = {}) {
    try {
        const packname = metadata.packname ?? 'Aethero'
        const author = metadata.author ?? 'Engine'
        const categories = metadata.categories || ['🤖']

        const img = new webp.Image()
        const json = {
            'sticker-pack-name': packname,
            'sticker-pack-publisher': author,
            'emojis': categories
        }

        const exifAttr = Buffer.from([
            0x49, 0x49, 0x2A, 0x00, 0x08, 0x00, 0x00, 0x00, 0x01, 0x00, 0x41, 0x57,
            0x07, 0x00, 0x00, 0x00, 0x00, 0x00, 0x16, 0x00, 0x00, 0x00
        ])

        const jsonBuff = Buffer.from(JSON.stringify(json), 'utf-8')
        const exif = Buffer.concat([exifAttr, jsonBuff])
        exif.writeUIntLE(jsonBuff.length, 14, 4)

        await img.load(stickerBuffer)
        img.exif = exif

        return await img.save(null)

    } catch (error) {
        console.error('Error en stickerWebp:', error)
        throw error
    }
}

const imageWebp = async (media, metadata = {}) => await writeExif(media, metadata, false)
const videoWebp = async (media, metadata = {}) => await writeExif(media, metadata, true)

export { imageWebp, videoWebp, stickerWebp }