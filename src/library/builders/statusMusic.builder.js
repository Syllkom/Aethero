// ./library/builders/statusMusic.builder.js
// Publica un Estado de WhatsApp como video con artwork musical personalizado.
// Requiere ffmpeg y ffprobe disponibles en PATH, además de una sesión Baileys conectada.

import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { generateWAMessage, generateMessageIDV2 } from '@whiskeysockets/baileys'

const require = createRequire(import.meta.url)

let FFMPEG = 'ffmpeg'
try { FFMPEG = require('ffmpeg-static') || FFMPEG } catch {}

const STATUS_JID = 'status@broadcast'
const DEFAULT_MAX_DOWNLOAD = 45 * 1024 * 1024
const DEFAULT_TIMEOUT = 30_000

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms))
const sha256 = (data) => crypto.createHash('sha256').update(data).digest()
const base64 = (data) => Buffer.from(data).toString('base64')

function findTag(node, tag) {
    if (!node || typeof node !== 'object') return null
    if (Array.isArray(node)) {
        for (const child of node) {
            const found = findTag(child, tag)
            if (found) return found
        }
        return null
    }
    if (node.tag === tag) return node
    return findTag(node.content, tag)
}

async function fetchBuffer(url, { maxBytes = DEFAULT_MAX_DOWNLOAD, timeout = DEFAULT_TIMEOUT } = {}) {
    const response = await fetch(url, {
        headers: { 'User-Agent': 'Mozilla/5.0' },
        signal: AbortSignal.timeout(timeout)
    })
    if (!response.ok) throw new Error(`Descarga HTTP ${response.status}: ${url}`)

    const declared = Number(response.headers.get('content-length'))
    if (declared > maxBytes) throw new Error(`El archivo supera el límite de ${maxBytes} bytes`)

    if (!response.body?.getReader) {
        const buffer = Buffer.from(await response.arrayBuffer())
        if (buffer.length > maxBytes) throw new Error(`El archivo supera el límite de ${maxBytes} bytes`)
        return buffer
    }

    const reader = response.body.getReader()
    const chunks = []
    let total = 0
    try {
        while (true) {
            const { done, value } = await reader.read()
            if (done) break
            total += value.length
            if (total > maxBytes) {
                await reader.cancel()
                throw new Error(`El archivo supera el límite de ${maxBytes} bytes`)
            }
            chunks.push(Buffer.from(value))
        }
    } finally {
        reader.releaseLock?.()
    }
    return Buffer.concat(chunks, total)
}

async function toBuffer(input, label, limits) {
    if (Buffer.isBuffer(input)) return input
    if (input instanceof Uint8Array) return Buffer.from(input)
    if (typeof input !== 'string' || !input.trim()) throw new TypeError(`${label} debe ser un Buffer, una ruta o una URL`)

    if (/^https?:\/\//i.test(input)) return fetchBuffer(input, limits)
    const file = path.resolve(input)
    const stat = fs.statSync(file)
    if (!stat.isFile()) throw new Error(`${label} no es un archivo`)
    if (stat.size > (limits?.maxBytes ?? DEFAULT_MAX_DOWNLOAD)) {
        throw new Error(`${label} supera el límite de tamaño`)
    }
    return fs.readFileSync(file)
}

function runBinary(binary, args, label) {
    try {
        return execFileSync(binary, args, { stdio: 'ignore', windowsHide: true })
    } catch (error) {
        const detail = error?.stderr?.toString?.().trim()
        throw new Error(`${label}: ${detail || error.message}`)
    }
}

async function uploadArtwork(client, artworkBuffer, { retries = 8, retryDelay = 1500 } = {}) {
    const mediaKey = crypto.randomBytes(32)
    const expanded = Buffer.from(crypto.hkdfSync(
        'sha256',
        mediaKey,
        Buffer.alloc(32),
        Buffer.from('WhatsApp Music Artwork Keys'),
        112
    ))

    const iv = expanded.subarray(0, 16)
    const cipherKey = expanded.subarray(16, 48)
    const macKey = expanded.subarray(48, 80)
    const cipher = crypto.createCipheriv('aes-256-cbc', cipherKey, iv)
    const encrypted = Buffer.concat([cipher.update(artworkBuffer), cipher.final()])
    const mac = crypto.createHmac('sha256', macKey)
        .update(iv)
        .update(encrypted)
        .digest()
        .subarray(0, 10)

    const ciphertext = Buffer.concat([encrypted, mac])
    const artToken = sha256(ciphertext).toString('base64')
    const artworkSha256 = sha256(artworkBuffer)
    const artworkEncSha256 = sha256(ciphertext)

    if (typeof client.query !== 'function') throw new Error('La sesión no expone sock.query()')

    let lastStatus = 0
    let lastError = null

    for (let attempt = 0; attempt < retries; attempt++) {
        try {
            const iq = await client.query({
                tag: 'iq',
                attrs: { type: 'set', xmlns: 'w:m', to: 's.whatsapp.net' },
                content: [{ tag: 'media_conn', attrs: {} }]
            })

            const mediaConn = findTag(iq, 'media_conn')
            const auth = mediaConn?.attrs?.auth
            const hosts = (mediaConn?.content || [])
                .filter(node => node?.tag === 'host')
                .map(node => node.attrs?.hostname)
                .filter(Boolean)

            if (!auth || !hosts.length) throw new Error('WhatsApp no devolvió hosts de media_conn')

            const host = hosts[attempt % hosts.length]
            const uploadUrl = `https://${host}/newsletter/newsletter-music-artwork/${artToken}?auth=${encodeURIComponent(auth)}&token=${encodeURIComponent(artToken)}`
            const response = await fetch(uploadUrl, {
                method: 'POST',
                headers: { 'Content-Type': 'image/jpeg' },
                body: ciphertext,
                signal: AbortSignal.timeout(DEFAULT_TIMEOUT)
            })
            const body = await response.text()
            lastStatus = response.status

            if (response.ok) {
                let data
                try { data = JSON.parse(body) } catch {}
                const directPath = data?.direct_path || data?.directPath
                if (directPath) {
                    return {
                        directPath,
                        url: data.url,
                        mediaKey,
                        artworkSha256,
                        artworkEncSha256
                    }
                }
                lastError = new Error('WhatsApp respondió sin direct_path')
            } else {
                lastError = new Error(`Subida de artwork HTTP ${response.status}: ${body.slice(0, 300)}`)
            }
        } catch (error) {
            lastError = error
        }

        if (attempt + 1 < retries) await sleep(retryDelay)
    }

    throw new Error(`No se pudo subir el artwork (último HTTP ${lastStatus}): ${lastError?.message || 'error desconocido'}`)
}

/**
 * Builder de Estados musicales.
 *
 * Ejemplo:
 * const status = new AIStatusMusic(sock)
 *   .setAudio(audioUrl)
 *   .setArtwork('/ruta/portada.jpg')
 *   .setMusic({ title: 'Date a Live', artist: 'sweet ARMS', songId: '712910459726731' })
 *   .setAudience(['549...@s.whatsapp.net'])
 * await status.publish()
 */
export class AIStatusMusic {
    #client
    #audio = null
    #artwork = null
    #videoBackground = null
    #title = ''
    #artist = ''
    #songId = ''
    #audience = []
    #duration = 25
    #isExplicit = false
    #options

    constructor(client, options = {}) {
        if (!client) throw new Error('Socket de WhatsApp requerido')
        this.#client = client
        this.#options = {
            maxDownloadBytes: DEFAULT_MAX_DOWNLOAD,
            timeout: DEFAULT_TIMEOUT,
            ffmpegPath: FFMPEG,
            ffprobePath: 'ffprobe',
            maxDuration: 25,
            retries: 8,
            retryDelay: 1500,
            ...options
        }
    }

    setAudio(audio) {
        if (!audio) throw new TypeError('Audio requerido')
        this.#audio = audio
        return this
    }

    setArtwork(artwork) {
        if (!artwork) throw new TypeError('Artwork requerido')
        this.#artwork = artwork
        return this
    }

    setVideoBackground(background) {
        this.#videoBackground = background
        return this
    }

    setMusic({ title, artist, songId, isExplicit = false } = {}) {
        this.#title = String(title || '').trim()
        this.#artist = String(artist || '').trim()
        this.#songId = String(songId || '').trim()
        this.#isExplicit = Boolean(isExplicit)
        return this
    }

    setAudience(jids) {
        if (!Array.isArray(jids) || jids.some(jid => typeof jid !== 'string' || !jid.trim())) {
            throw new TypeError('La audiencia debe ser un array de JID válidos')
        }
        this.#audience = [...new Set(jids.map(jid => jid.trim()))]
        return this
    }

    setDuration(seconds) {
        const value = Number(seconds)
        if (!Number.isFinite(value) || value <= 0) throw new TypeError('La duración debe ser mayor que cero')
        this.#duration = Math.min(this.#options.maxDuration, Math.floor(value))
        return this
    }

    async publish({ messageId, caption = '', audience } = {}) {
        if (!this.#audio) throw new Error('Falta configurar el audio con setAudio()')
        if (!this.#artwork) throw new Error('Falta configurar la portada con setArtwork()')
        if (!this.#title || !this.#artist || !this.#songId) {
            throw new Error('Configura title, artist y songId mediante setMusic()')
        }
        if (typeof this.#client.relayMessage !== 'function') throw new Error('La sesión no expone relayMessage()')

        const recipients = audience ?? this.#audience
        if (!Array.isArray(recipients) || !recipients.length) {
            throw new Error('Define los destinatarios del Estado mediante setAudience([...])')
        }

        const limits = {
            maxBytes: this.#options.maxDownloadBytes,
            timeout: this.#options.timeout
        }
        const audio = await toBuffer(this.#audio, 'Audio', limits)
        const artworkSource = await toBuffer(this.#artwork, 'Artwork', limits)
        const background = this.#videoBackground
            ? await toBuffer(this.#videoBackground, 'Fondo del video', limits)
            : artworkSource

        const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aethero-status-music-'))
        const audioFile = path.join(workDir, 'audio.bin')
        const artworkInput = path.join(workDir, 'artwork-input.img')
        const artworkFile = path.join(workDir, 'artwork.jpg')
        const backgroundFile = path.join(workDir, 'background.img')
        const videoFile = path.join(workDir, 'status.mp4')

        try {
            fs.writeFileSync(audioFile, audio)
            fs.writeFileSync(artworkInput, artworkSource)
            fs.writeFileSync(backgroundFile, background)

            let sourceDuration = Number.NaN
            try {
                const ffprobeOutput = runBinary(this.#options.ffprobePath, [
                    '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', audioFile
                ], 'No se pudo leer la duración del audio').toString().trim()
                sourceDuration = Number.parseFloat(ffprobeOutput)
            } catch {}
            const maxDuration = Math.min(this.#options.maxDuration, this.#duration)
            const seconds = Math.max(1, Math.min(maxDuration, Math.floor(sourceDuration || maxDuration)))

            runBinary(this.#options.ffmpegPath, [
                '-y', '-i', artworkInput,
                '-vf', 'scale=480:480:force_original_aspect_ratio=increase,crop=480:480',
                '-frames:v', '1', '-q:v', '3', artworkFile
            ], 'No se pudo preparar el artwork')

            const plainArtwork = fs.readFileSync(artworkFile)
            runBinary(this.#options.ffmpegPath, [
                '-y', '-loop', '1', '-i', backgroundFile, '-i', audioFile,
                '-filter_complex', '[0:v]scale=720:1280:force_original_aspect_ratio=increase,crop=720:1280,fps=25,format=yuv420p[v]',
                '-map', '[v]', '-map', '1:a', '-t', String(seconds),
                '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '27',
                '-c:a', 'aac', '-b:a', '96k', '-ar', '44100',
                '-movflags', '+faststart', videoFile
            ], 'No se pudo generar el video del Estado')

            const video = fs.readFileSync(videoFile)
            const artwork = await uploadArtwork(this.#client, plainArtwork, {
                retries: this.#options.retries,
                retryDelay: this.#options.retryDelay
            })

            const id = messageId || generateMessageIDV2()
            const generated = await generateWAMessage(
                STATUS_JID,
                { video, caption: String(caption || '') },
                {
                    upload: this.#client.waUploadToServer,
                    userJid: this.#client.user?.id,
                    messageId: id
                }
            )

            const videoMessage = generated.message?.videoMessage
            if (!videoMessage) throw new Error('Baileys no generó videoMessage para el Estado')

            videoMessage.contextInfo = {
                ...(videoMessage.contextInfo || {}),
                statusSourceType: 1,
                statusAttributions: [{
                    type: 3,
                    music: {
                        authorName: this.#artist,
                        songId: this.#songId,
                        title: this.#title,
                        author: this.#artist,
                        artistAttribution: '',
                        isExplicit: this.#isExplicit
                    }
                }]
            }

            videoMessage.annotations = [{
                embeddedContent: {
                    embeddedMusic: {
                        songId: this.#songId,
                        author: this.#artist,
                        title: this.#title,
                        artistAttribution: '',
                        isExplicit: this.#isExplicit,
                        musicSongStartTimeInMs: 0,
                        derivedContentStartTimeInMs: 0,
                        overlapDurationInMs: seconds * 1000,
                        artworkDirectPath: artwork.directPath,
                        ...(artwork.url ? { artworkUrl: artwork.url } : {}),
                        artworkSha256: artwork.artworkSha256,
                        artworkEncSha256: artwork.artworkEncSha256,
                        artworkMediaKey: artwork.mediaKey
                    }
                },
                embeddedAction: true
            }]

            await this.#client.relayMessage(STATUS_JID, generated.message, {
                messageId: id,
                statusJidList: recipients
            })

            return {
                ok: true,
                messageId: id,
                videoBytes: video.length,
                audioBytes: audio.length,
                seconds,
                audience: recipients.length,
                artworkDirectPath: artwork.directPath
            }
        } finally {
            fs.rmSync(workDir, { recursive: true, force: true })
        }
    }

    send(options = {}) { return this.publish(options) }
}

export const StatusMusicBuilder = AIStatusMusic
export default AIStatusMusic
