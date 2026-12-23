import { generateWAMessageFromContent, prepareWAMessageMedia, generateMessageIDV2 } from '@whiskeysockets/baileys'
import crypto from 'crypto'
import ffmpeg from 'fluent-ffmpeg'
import { PassThrough, Readable } from 'stream'
import { getFFmpegPath } from '../media/ffmpegResolver.js'

const ffmpegPath = getFFmpegPath()
if (ffmpegPath) {
    ffmpeg.setFfmpegPath(ffmpegPath)
}

function extractIE(text, { extract = true, hyperlink = true, citation = true, latex = true } = {}) {
    if (!extract) {
        return {
            text,
            ie: [],
            inline_entities: []
        }
    }

    const createIE = (type, ie) => {
        if (type === 'hyperlink') {
            return {
                key: ie.key,
                metadata: {
                    display_name: ie.text,
                    is_trusted: ie.is_trusted,
                    url: ie.url,
                    __typename: 'GenAIInlineLinkItem'
                }
            }
        }

        if (type === 'citation') {
            return {
                key: ie.key,
                metadata: {
                    reference_id: ie.reference_id,
                    reference_url: ie.url,
                    reference_title: ie.url,
                    reference_display_name: ie.url,
                    sources: [],
                    __typename: 'GenAISearchCitationItem'
                }
            }
        }

        if (type === 'latex') {
            return {
                key: ie.key,
                metadata: {
                    latex_expression: ie.text,
                    latex_image: {
                        url: ie.url,
                        width: Number(ie.width) || 100,
                        height: Number(ie.height) || 100
                    },
                    font_height: Number(ie.font_height) || 83.333333333333,
                    padding: Number(ie.padding) || 15,
                    __typename: 'GenAILatexItem'
                }
            }
        }
    }

    let ie = []
    let inline_entities = []
    let result = ''
    let last = 0
    let citation_index = 1
    let hyperlink_index = 0
    let latex_index = 0
    let stack = []

    for (let i = 0; i < text.length; i++) {
        if (text[i] === '[' && text[i - 1] !== '\\') {
            stack.push(i)
        } else if (text[i] === ']' && (text[i + 1] === '(' || text[i + 1] === '<')) {
            let start = stack.pop()
            if (start == null) continue

            let open = text[i + 1]
            let close = open === '(' ? ')' : '>'
            let type = open === '(' ? 'link' : 'latex'
            let end = i + 2
            let depth = 1

            while (end < text.length && depth) {
                if (text[end] === open && text[end - 1] !== '\\') depth++
                else if (text[end] === close && text[end - 1] !== '\\') depth--
                end++
            }

            if (depth) continue

            let raw = text.slice(start + 1, i).trim()
            let url = text.slice(i + 2, end - 1).trim()

            let key
            let tag
            let data

            if (type === 'latex') {
                if (!latex) continue
                let [txt = '', width = null, height = null, font_height = null, padding = null] = raw.split('|')
                key = `LATEX_${latex_index++}`
                tag = `{{${key}}}${txt || 'image'}{{/${key}}}`
                data = {
                    type: 'latex',
                    ie: { key, text: txt, url, width, height, font_height, padding }
                }
            } else if (raw) {
                if (!hyperlink) continue
                const trusted = !url.startsWith('!')
                if (!trusted) url = url.slice(1)
                key = `HYPERLINK_${hyperlink_index++}`
                tag = `{{${key}}}${url}{{/${key}}}`
                data = {
                    type: 'hyperlink',
                    ie: { key, text: raw, url, is_trusted: trusted }
                }
            } else {
                if (!citation) continue
                key = `CITATION_${citation_index - 1}`
                tag = `{{${key}}}${url}{{/${key}}}`
                data = {
                    type: 'citation',
                    ie: { reference_id: citation_index++, key, text: '', url }
                }
            }

            result += text.slice(last, start) + tag
            last = end
            ie.push(data)

            const entity = createIE(data.type, data.ie)
            if (entity) inline_entities.push(entity)

            i = end - 1
        }
    }

    result += text.slice(last)
    return { text: result, ie, inline_entities }
}

async function waitAllPromises(input) {
    const isPromise = (v) => v && typeof v.then === 'function'
    const isObject = (v) => v && typeof v === 'object'

    const deep = async (v) => {
        if (isPromise(v)) return deep(await v)
        if (Array.isArray(v)) return Promise.all(v.map(deep))
        if (isObject(v)) {
            const entries = await Promise.all(Object.entries(v).map(async ([k, val]) => [k, await deep(val)]))
            return Object.fromEntries(entries)
        }
        return v
    }

    return deep(await input)
}

class BaseBuilder {
    constructor() {
        this._title = ''
        this._subtitle = ''
        this._body = ''
        this._footer = ''
        this._contextInfo = {}
        this._extraPayload = {}
    }

    setTitle(title) {
        if (typeof title !== 'string') throw new TypeError('Title must be a string')
        this._title = title
        return this
    }

    setSubtitle(subtitle) {
        if (typeof subtitle !== 'string') throw new TypeError('Subtitle must be a string')
        this._subtitle = subtitle
        return this
    }

    setBody(body) {
        if (typeof body !== 'string') throw new TypeError('Body must be a string')
        this._body = body
        return this
    }

    setFooter(footer) {
        if (typeof footer !== 'string') throw new TypeError('Footer must be a string')
        this._footer = footer
        return this
    }

    setContextInfo(obj) {
        if (typeof obj !== 'object' || obj === null || Array.isArray(obj)) {
            throw new TypeError('ContextInfo must be a plain object')
        }
        this._contextInfo = obj
        return this
    }

    addPayload(obj) {
        if (typeof obj !== 'object' || obj === null || Array.isArray(obj)) {
            throw new TypeError('Payload must be a plain object')
        }
        Object.assign(this._extraPayload, obj)
        return this
    }
}

export class Toolkit {
    static extractIE(text, options) {
        return extractIE(text, options)
    }

    static async resize(buffer, x, y, fit = 'cover') {
        const { Jimp } = await import('jimp')
        const img = await Jimp.read(buffer)
        if (fit === 'contain') {
            img.scaleToFit({ w: x, h: y })
        } else {
            img.cover({ w: x, h: y })
        }
        return await img.getBuffer('image/png')
    }

    static async waitAllPromises(input) {
        return await waitAllPromises(input)
    }

    static async fetchBuffer(url, options = {}, { silent = true } = {}) {
        try {
            let response = await fetch(url, options)
            if (!response.ok) throw Error(`HTTP ${response.status}`)
            return Buffer.from(await response.arrayBuffer())
        } catch (error) {
            if (silent) return Buffer.alloc(0)
            throw error
        }
    }

    static async toUrl(client, path, mediaType = 'document') {
        if (!path) throw new Error('Url or buffer needed')
        const media = await prepareWAMessageMedia(
            { [mediaType]: Buffer.isBuffer(path) ? path : { url: path } },
            { upload: client.waUploadToServer, jid: 'newsletter@broadcast' }
        )
        return Object.values(media)[0]?.url
    }

    static async resolveMedia(client, media, mediaType = 'image', { resolveUrl = false, resolveWAUrl = false, result = 'url', resize = false, width = 300, height = 300 } = {}) {
        const isUrl = (str) => /^https?:\/\/.+/i.test(str)
        const isWAUrl = (str) => /^https?:\/\/[^/]*\.whatsapp\.net\//i.test(str)

        if (Array.isArray(media)) {
            return Promise.all(
                media.map((item) =>
                    Toolkit.resolveMedia(client, item, mediaType, { resolveUrl, resolveWAUrl, result, resize, width, height })
                )
            )
        }

        const originalIsBuffer = Buffer.isBuffer(media)

        if (typeof media === 'string' && isUrl(media)) {
            if (isWAUrl(media)) {
                if (resolveWAUrl) media = await Toolkit.fetchBuffer(media, {}, { silent: true })
                else if (!resolveUrl && result === 'url') return media
                else media = await Toolkit.fetchBuffer(media, {}, { silent: true })
            } else {
                if (!resolveUrl && result === 'url') return media
                else media = await Toolkit.fetchBuffer(media, {}, { silent: true })
            }
        }

        if (typeof media === 'string' && !isUrl(media)) {
            media = Buffer.from(media, 'base64')
        }

        if (!Buffer.isBuffer(media) || !media.length) return undefined

        if (resize && Buffer.isBuffer(media)) {
            media = await Toolkit.resize(media, width, height)
        }

        if (result === 'buffer') return media
        if (result === 'base64') return media.toString('base64')

        return Toolkit.toUrl(client, media, mediaType)
    }

    static getMp4Duration(buffer, { silent = true } = {}) {
        try {
            if (!Buffer.isBuffer(buffer) || buffer.length < 8) {
                if (silent) return 0
                throw new Error('Invalid buffer')
            }
            let offset = 0
            while (offset < buffer.length - 8) {
                const size = buffer.readUInt32BE(offset)
                if (size < 8 || offset + size > buffer.length) {
                    if (silent) return 0
                    throw new Error('Invalid atom size')
                }
                const type = buffer.toString('ascii', offset + 4, offset + 8)
                if (type === 'moov') {
                    let moovOffset = offset + 8
                    const moovEnd = offset + size
                    while (moovOffset < moovEnd - 8) {
                        const childSize = buffer.readUInt32BE(moovOffset)
                        if (childSize < 8 || moovOffset + childSize > moovEnd) {
                            if (silent) return 0
                            throw new Error('Invalid child atom size')
                        }
                        const childType = buffer.toString('ascii', moovOffset + 4, moovOffset + 8)
                        if (childType === 'mvhd') {
                            const version = buffer.readUInt8(moovOffset + 8)
                            if (version === 0) {
                                const timescale = buffer.readUInt32BE(moovOffset + 20)
                                const duration = buffer.readUInt32BE(moovOffset + 24)
                                if (!timescale) return 0
                                return duration / timescale
                            }
                            if (version === 1) {
                                const timescale = buffer.readUInt32BE(moovOffset + 32)
                                const duration = Number(buffer.readBigUInt64BE(moovOffset + 36))
                                if (!timescale) return 0
                                return duration / timescale
                            }
                        }
                        moovOffset += childSize
                    }
                }
                offset += size
            }
            return 0
        } catch (err) {
            if (silent) return 0
            throw err
        }
    }

    static getMp4Preview(videoBuffer, { time, result = 'buffer', resize = true, width = 300, height = 300, silent = true } = {}) {
        return new Promise((resolve, reject) => {
            const fail = (err) => {
                if (silent) return resolve(result === 'base64' ? '' : Buffer.alloc(0))
                return reject(err)
            }

            try {
                if (!Buffer.isBuffer(videoBuffer) || !videoBuffer.length) {
                    return fail(new Error('videoBuffer vacio o no valido'))
                }

                const inputStream = new Readable({ read() {} })
                inputStream.push(videoBuffer)
                inputStream.push(null)

                const outputStream = new PassThrough()
                const chunks = []

                outputStream.on('data', (chunk) => chunks.push(chunk))
                outputStream.on('end', async () => {
                    try {
                        let output = Buffer.concat(chunks)
                        if (!output.length) return fail(new Error('Output vacio'))
                        if (resize) output = await Toolkit.resize(output, width, height)
                        return resolve(result === 'base64' ? output.toString('base64') : output)
                    } catch (err) {
                        return fail(err)
                    }
                })
                outputStream.on('error', fail)

                time = time ?? Math.min(Toolkit.getMp4Duration(videoBuffer) * 0.2, 10)

                ffmpeg(inputStream)
                    .outputOptions([`-ss ${time}`, '-vframes 1', '-vcodec png', '-f image2pipe'])
                    .on('error', (err) => fail(new Error(`ffmpeg error: ${err.message}`)))
                    .pipe(outputStream, { end: true })
            } catch (err) {
                return fail(err)
            }
        })
    }

    static stringifyEscaped(obj) {
        return JSON.stringify(obj).replace(/[\u007f-\uffff]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'))
    }
}

export class AIRich extends BaseBuilder {
    #client

    constructor(client, { dynamic = true, unsupportedTypeAlert = true } = {}) {
        super()
        if (!client) throw new Error('Socket es requerido')
        this.#client = client
        this._contextInfo = {}
        this._nodes = []
        this._idIndex = new Map()
        this._unsupportedTypeAlert = !!unsupportedTypeAlert
        this._dynamic = !!dynamic
        this._responseId = crypto.randomUUID()
        this._botResponseId = crypto.randomUUID()
        this._lastMessageKey = null
        this._embeddedScreens = []
    }

    loadFrom(msg) {
        if (!msg) throw new Error('Mensaje AI Rich requerido')
        const message = msg.message ?? msg

        let rich = message?.botForwardedMessage?.message?.richResponseMessage
            || message?.botForwardedMessage?.richResponseMessage
            || message?.richResponseMessage

        if (!rich) throw new Error('richResponseMessage no encontrado')

        const messageContextInfo = message?.messageContextInfo ?? {}
        const botMetadata = messageContextInfo?.botMetadata ?? {}

        this._title = botMetadata?.messageDisclaimerText ?? ''
        this._contextInfo = structuredClone(rich?.contextInfo ?? {})

        const loadedSubmessages = Array.isArray(rich?.submessages) ? structuredClone(rich.submessages) : []
        let loadedSections = []

        const unifiedData = rich?.unifiedResponse?.data
        if (unifiedData) {
            try {
                const decoded = Buffer.from(unifiedData, 'base64').toString('utf8')
                const unifiedResponse = JSON.parse(decoded)
                if (Array.isArray(unifiedResponse?.sections)) {
                    loadedSections = structuredClone(unifiedResponse.sections)
                }
            } catch {}
        }

        this._nodes = []
        this._idIndex = new Map()

        const maxLength = Math.max(loadedSections.length, loadedSubmessages.length)
        for (let i = 0; i < maxLength; i++) {
            this._nodes.push({
                id: null,
                section: loadedSections[i] ?? null,
                submessage: loadedSubmessages[i] ?? null
            })
        }

        this._extraPayload = {}
        for (const [key, value] of Object.entries(message)) {
            if (key !== 'messageContextInfo' && key !== 'botForwardedMessage' && key !== 'richResponseMessage') {
                this._extraPayload[key] = structuredClone(value)
            }
        }

        return this
    }

    setResponseId(id) {
        if (typeof id !== 'string') throw new TypeError('ID must be a string')
        this._responseId = id
        return this
    }

    refreshResponseId() {
        this._responseId = crypto.randomUUID()
        return this
    }

    setBotResponseId(id) {
        if (typeof id !== 'string') throw new TypeError('ID must be a string')
        this._botResponseId = id
        return this
    }

    refreshBotResponseId() {
        this._botResponseId = crypto.randomUUID()
        return this
    }

    createAlert(type) {
        if (this._unsupportedTypeAlert) {
            return {
                messageType: 2,
                messageText: `[ UNSUPPORTED_TYPE - ${type}]`
            }
        }
        return undefined
    }

    addText(text, { hyperlink = true, citation = true, latex = true, id, replace, insertAt } = {}) {
        if (typeof text !== 'string') throw new TypeError('Text must be a string')
        const { text: extractedText, inline_entities } = extractIE(text, { hyperlink, citation, latex })
        const section = AIRich.newLayout('Single', {
            text: extractedText,
            // con ==resaltado== se envía inline_entities: [] aunque esté vacío, igual que el mensaje real
            ...((inline_entities.length || /==.+?==/s.test(text)) && { inline_entities }),
            __typename: 'GenAIMarkdownTextUXPrimitive'
        })
        // El amarillo es ==texto== (lo interpreta WhatsApp); en el texto de respaldo se quitan los ==.
        const submessages = [{ messageType: 2, messageText: text.replace(/==(.+?)==/gs, '$1') }]
        return this._addContent(section, submessages, { id, replace, insertAt })
    }

    addHtml(html, { trustedSources = [], id, replace, insertAt } = {}) {
        if (typeof html !== 'string') throw new TypeError('HTML must be a string')
        const section = AIRich.newLayout('Single', {
            payload: html,
            trusted_sources: trustedSources,
            __typename: 'GenAIaeacdsnwHtmlPrimitive'
        })
        const submessages = [{ messageType: 2, messageText: 'Interactive HTML' }]
        return this._addContent(section, submessages, { id, replace, insertAt })
    }

    // ---- HTML helpers: carrusel de precios y reproductor de audio (primitivas HTML) ----
    static async #toDataUri(src, fallbackMime, maxBytes = 3 * 1024 * 1024) {
        if (!src) return ''
        if (typeof src === 'string' && src.startsWith('data:')) return src
        let buf
        let mime = fallbackMime
        if (Buffer.isBuffer(src)) buf = src
        else if (typeof src === 'string' && /^https?:\/\//i.test(src)) {
            const res = await fetch(src, { signal: AbortSignal.timeout(20000) })
            if (!res.ok) throw new Error(`HTTP ${res.status} al descargar ${src}`)
            buf = Buffer.from(await res.arrayBuffer())
            mime = (res.headers.get('content-type') || fallbackMime).split(';')[0]
        } else if (typeof src === 'string') buf = (await import('fs')).readFileSync(src)
        else throw new TypeError('Fuente invalida (usa URL, ruta, Buffer o data URI)')
        if (buf.length > maxBytes) throw new Error(`Archivo demasiado grande para HTML inline (${buf.length} > ${maxBytes} bytes)`)
        return `data:${mime};base64,${buf.toString('base64')}`
    }

    static #esc(s) {
        return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
    }

    /**
     * Carrusel de precios igual al del dump: tarjetas oscuras que se deslizan solas (CSS animation).
     * items: [{ title, brand, price, oldPrice, image (url|ruta|Buffer|data URI) }]
     * Imagenes incrustadas como data URI (el HTML no tiene red). Para 1 item no se anima.
     */
    async addPriceCarousel(items = [], { seconds = 4, id, replace, insertAt } = {}) {
        const list = (Array.isArray(items) ? items : [items]).slice(0, 6)
        if (!list.length) throw new TypeError('addPriceCarousel necesita al menos un item')
        const esc = AIRich.#esc
        const imgs = await Promise.all(list.map((it) => AIRich.#toDataUri(it.image, 'image/jpeg').catch(() => '')))
        const n = list.length
        const loop = n > 1
        const total = loop ? n + 1 : 1 // se repite la primera al final para el bucle
        const slide = (it, i) => `<div class="slide"><div class="card"><div class="photo" style="background-image:url('${imgs[i]}')"></div>${it.brand ? `<div class="brand">&#9679; ${esc(it.brand)}</div>` : ''}<div class="title">${esc(it.title)}</div><div class="prices"><span class="new-price">${esc(it.price)}</span>${it.oldPrice ? `<span class="old-price">${esc(it.oldPrice)}</span>` : ''}</div></div></div>`
        const slides = list.map(slide).join('') + (loop ? slide(list[0], 0) : '')
        const step = 100 / total
        const hold = 88 / n
        const frames = list.map((_, i) => `${(i * 100 / n).toFixed(2)}%,${(i * 100 / n + hold).toFixed(2)}%{transform:translateX(-${(i * step).toFixed(3)}%)}`)
        frames.push(`100%{transform:translateX(-${(n * step).toFixed(3)}%)}`)
        const html = `<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
*{box-sizing:border-box;margin:0;padding:0;-webkit-tap-highlight-color:transparent}
html,body{background:transparent!important;color:#fff;font-family:Arial,sans-serif}
body{padding:6px 0}
.viewport{width:100%;max-width:420px;margin:0 auto;overflow:hidden}
.track{display:flex;width:${total * 100}%;${loop ? `animation:slide ${seconds * n}s infinite;` : ''}}
.slide{flex:0 0 ${step}%;width:${step}%;padding:0 10px}
.card{background:#20292c;border-radius:12px;padding:9px}
.photo{width:100%;height:170px;border-radius:11px;background-position:center;background-size:cover;background-repeat:no-repeat;background-color:#303638;margin-bottom:10px}
.brand{font-size:13px;color:#aeb7ba;margin-bottom:6px}
.title{font-size:17px;line-height:1.35;font-weight:bold;color:#fff;margin-bottom:8px;overflow-wrap:anywhere}
.prices{display:flex;flex-wrap:wrap;align-items:center;gap:7px}
.new-price{color:#fff;font-size:17px}
.old-price{color:#92999b;font-size:14px;text-decoration:line-through}
@keyframes slide{${frames.join(';')}}
</style>
<div class="viewport"><div class="track">${slides}</div></div>`
        return this.addHtml(html, { id, replace, insertAt })
    }

    /**
     * Audio como el del dump: HTML invisible (1px) con WebAudio que reproduce en bucle al cargar/tocar.
     * No dibuja reproductor. audio: url|ruta|Buffer|data URI (webm/ogg/mp3, <= maxBytes).
     */
    async addAudioPlayer(audio, { mimetype = 'audio/webm', loop = true, volume = 0.35, maxBytes = 3 * 1024 * 1024, id, replace, insertAt } = {}) {
        const vol = Math.min(1, Math.max(0, Number(volume) || 0.35))
        const src = await AIRich.#toDataUri(audio, mimetype, maxBytes)
        const html = `<meta name="viewport" content="width=device-width,initial-scale=1">
<style>*{box-sizing:border-box;margin:0;padding:0}html,body{background:transparent!important}body{height:1px;overflow:hidden}</style>
<div style="height:1px"></div>
<script>
(function(){
var URI='${src}';
var ctx=null,buffer=null,node=null,ready=false,playing=false;
function getCtx(){var AC=window.AudioContext||window.webkitAudioContext;if(!AC)return null;if(!ctx)ctx=new AC();return ctx}
function decode(c,ab){return new Promise(function(res,rej){var d=false;function ok(b){if(!d){d=true;res(b)}}function bad(e){if(!d){d=true;rej(e)}}try{var r=c.decodeAudioData(ab,ok,bad);if(r&&typeof r.then==='function')r.then(ok,bad)}catch(e){bad(e)}})}
function toAB(u){var bin=atob(u.slice(u.indexOf(',')+1));var b=new Uint8Array(bin.length);for(var i=0;i<bin.length;i++)b[i]=bin.charCodeAt(i);return b.buffer}
async function start(){if(!ready||playing)return;try{var c=getCtx();if(!c)return;if(c.state!=='running')await c.resume();if(c.state!=='running')return;var s=c.createBufferSource();s.buffer=buffer;s.loop=${loop ? 'true' : 'false'};var g=c.createGain();g.gain.value=${vol};s.connect(g);g.connect(c.destination);s.onended=function(){if(node===s){node=null;playing=false${loop ? ';start()' : ''}}};s.start(0);node=s;playing=true}catch(e){}}
async function init(){try{var c=getCtx();if(!c)return;buffer=await decode(c,toAB(URI));ready=true;await start()}catch(e){}}
['click','touchstart','pointerdown'].forEach(function(ev){document.addEventListener(ev,function(){if(ready&&!playing)start()},{passive:true})});
init();
window.addEventListener('beforeunload',function(){try{if(node)node.stop();if(ctx)ctx.close()}catch(e){}});
})();
</script>`
        return this.addHtml(html, { id, replace, insertAt })
    }

    /**
     * alert() nativo del visor (HTML invisible). El cuadro lo dibuja el sistema: titulo "JavaScript" y boton
     * "Aceptar" fijos; solo se controla el texto. Bloquea el chat hasta aceptar cada uno, usa pocos.
     * messages: string | string[] (max 10, 500 caracteres c/u).
     */
    addAlert(messages, { delay = 800, gap = 400, id, replace, insertAt } = {}) {
        const list = (Array.isArray(messages) ? messages : [messages])
            .map((t) => String(t ?? '')).filter(Boolean).slice(0, 10).map((t) => t.slice(0, 500))
        if (!list.length) throw new TypeError('addAlert necesita al menos un texto')
        const data = JSON.stringify(list).split('<').join('\\u003c').split(String.fromCharCode(0x2028)).join('\\u2028').split(String.fromCharCode(0x2029)).join('\\u2029')
        const d = Math.max(0, Number(delay) || 0), g = Math.max(0, Number(gap) || 0)
        const html = `<meta name="viewport" content="width=device-width,initial-scale=1">
<style>*{margin:0;padding:0}html,body{background:transparent!important}body{height:1px;overflow:hidden}</style>
<div style="height:1px"></div>
<script>
(function(){
var L=${data},i=0;
function next(){if(i<L.length){alert(L[i++]);setTimeout(next,${g})}}
function go(){setTimeout(next,${d})}
if(document.readyState==='loading')window.addEventListener('DOMContentLoaded',go);else go();
})();
</script>`
        return this.addHtml(html, { id, replace, insertAt })
    }

    addFOAText(text, { id, replace, insertAt } = {}) {
        if (typeof text !== 'string') throw new TypeError('Text must be a string')
        const section = AIRich.newLayout('Single', { text, __typename: 'FOATextPrimitive' })
        const submessages = [{ messageType: 2, messageText: text }]
        return this._addContent(section, submessages, { id, replace, insertAt })
    }

    addCode(language, code, { id, replace, insertAt } = {}) {
        if (typeof language !== 'string' || typeof code !== 'string') {
            throw new TypeError('Language and code must be a string')
        }
        const meta = AIRich.tokenizer(code, language)
        const section = AIRich.newLayout('Single', {
            language,
            code_blocks: meta.unified_codeBlock,
            __typename: 'GenAICodeUXPrimitive'
        })
        const submessages = [{
            messageType: 5,
            codeMetadata: { codeLanguage: language, codeBlocks: meta.codeBlock }
        }]
        return this._addContent(section, submessages, { id, replace, insertAt })
    }

    addTable(table, { hyperlink = true, citation = true, latex = true, id, replace, insertAt } = {}) {
        if (!Array.isArray(table)) throw new TypeError('Table must be an array')
        const meta = AIRich.toTableMetadata(table, { hyperlink, citation, latex })
        const section = AIRich.newLayout('Single', {
            rows: meta.unified_rows,
            __typename: 'GenATableUXPrimitive'
        })
        const submessages = [{
            messageType: 4,
            tableMetadata: { title: meta.title, rows: meta.rows }
        }]
        return this._addContent(section, submessages, { id, replace, insertAt })
    }

    addSource(sources = [], { id, replace, insertAt } = {}) {
        if (!Array.isArray(sources)) throw new TypeError('Sources must be an array')
        if (sources.every(item => typeof item === 'string')) sources = [sources]

        const normalizedSources = sources.map((source) => {
            if (Array.isArray(source)) {
                const [icon, url, title, subtitle] = source
                return { icon, url, title, subtitle }
            }
            return {
                icon: source.favicon ?? source.icon ?? '',
                url: source.url ?? '',
                title: source.title ?? '',
                subtitle: source.subtitle ?? ''
            }
        })

        const source = normalizedSources.map(({ icon, url, title, subtitle }) => ({
            source_type: 'THIRD_PARTY',
            source_display_name: title,
            source_subtitle: subtitle,
            source_url: url,
            favicon: {
                url: Toolkit.resolveMedia(this.#client, icon, 'image'),
                mime_type: 'image/jpeg',
                width: 16,
                height: 16
            }
        }))

        const submessage = this.createAlert('GenAISearchResultPrimitive')
        const section = AIRich.newLayout('Single', { sources: source, __typename: 'GenAISearchResultPrimitive' })
        return this._addContent(section, submessage, { id, replace, insertAt })
    }

    addReels(reelsItems = [], { id, replace, insertAt } = {}) {
        const items = Array.isArray(reelsItems) ? reelsItems : [reelsItems]
        const reels = items.map((item) => ({
            ...item,
            _avatar: Toolkit.resolveMedia(this.#client, item.profileIconUrl ?? item.profile_url ?? item.profile ?? '', 'image'),
            _thumbnail: Toolkit.resolveMedia(this.#client, item.thumbnailUrl ?? item.thumbnail ?? '', 'image')
        }))

        const section = AIRich.newLayout('HScroll', reels.map((item) => ({
            reels_url: item.videoUrl ?? item.url ?? '',
            thumbnail_url: item._thumbnail,
            creator: item.username ?? item.title ?? '',
            avatar_url: item._avatar,
            reels_title: item.reels_title ?? item.title ?? '',
            likes_count: item.likes_count ?? item.like ?? 0,
            shares_count: item.shares_count ?? item.share ?? 0,
            view_count: item.view_count ?? item.view ?? 0,
            reel_source: item.reel_source ?? item.source ?? 'IG',
            is_verified: !!(item.is_verified || item.verified),
            __typename: 'GenAIReelPrimitive'
        })))

        const submessages = [{
            messageType: 9,
            contentItemsMetadata: {
                contentType: 1,
                itemsMetadata: reels.map((item) => ({
                    reelItem: {
                        title: item.username ?? '',
                        profileIconUrl: item._avatar,
                        thumbnailUrl: item._thumbnail,
                        videoUrl: item.videoUrl ?? item.url ?? ''
                    }
                }))
            }
        }]

        return this._addContent(section, submessages, { id, replace, insertAt })
    }

    addImage(imageUrl, { width, height, status = 'READY', update_text, resolveUrl = false, id, replace, insertAt } = {}) {
        const list = Array.isArray(imageUrl)
            ? imageUrl.map(v => {
                const url = Toolkit.resolveMedia(this.#client, v, 'image', { resolveUrl })
                return { imagePreviewUrl: url, imageHighResUrl: url, sourceUrl: url }
            })
            : (() => {
                const url = Toolkit.resolveMedia(this.#client, imageUrl, 'image', { resolveUrl })
                return [{ imagePreviewUrl: url, imageHighResUrl: url, sourceUrl: url }]
            })()

        const sections = list.map(({ imagePreviewUrl }) =>
            AIRich.newLayout('Single', {
                media: { url: imagePreviewUrl, mime_type: 'image/png', width, height },
                imagine_type: 'IMAGE',
                status: { status, update_text },
                __typename: 'GenAIImaginePrimitive'
            })
        )

        const submessage = {
            messageType: 1,
            gridImageMetadata: {
                gridImageUrl: { imagePreviewUrl: list[0]?.imagePreviewUrl },
                imageUrls: list
            }
        }

        return this._addContent(sections, submessage, { id, replace, insertAt })
    }

    addVideo(videoUrl, { autoFill = true, status = 'READY', estimatedTime, id, replace, insertAt } = {}) {
        const isObjectVideo = (v) => v && typeof v === 'object' && !Array.isArray(v) && v.url
        const items = Array.isArray(videoUrl) ? videoUrl : [videoUrl]
        const alert = this.createAlert('GenAIImaginePrimitive (ANIMATE)')
        const sections = []

        for (const item of items) {
            const isObject = isObjectVideo(item)
            const url = isObject ? Toolkit.resolveMedia(this.#client, item.url ?? '', 'video') : Toolkit.resolveMedia(this.#client, item, 'video')
            const bufferPromise = autoFill ? Promise.resolve(url).then((u) => Toolkit.fetchBuffer(u)) : null
            const file_length = isObject && item.file_length != null ? item.file_length : autoFill ? bufferPromise.then((b) => b?.length ?? 0) : 0
            const duration = isObject && item.duration != null ? item.duration : autoFill ? bufferPromise.then((b) => Toolkit.getMp4Duration(b, { silent: true })) : 0
            const thumbnail = isObject && item.thumbnail
                ? Toolkit.resolveMedia(this.#client, item.thumbnail, 'image', { result: 'base64', resize: true, width: 300, height: 300 })
                : autoFill ? bufferPromise?.then((b) => Toolkit.getMp4Preview(b, { time: 0, result: 'base64' })) : null

            sections.push(
                AIRich.newLayout('Single', {
                    media: { url, mime_type: isObject ? (item.mime_type ?? 'video/mp4') : 'video/mp4', file_length, duration },
                    imagine_type: 'ANIMATE',
                    status: { status, estimated_completion_time: estimatedTime != null ? Math.floor((Date.now() + estimatedTime) / 1000) : undefined },
                    thumbnail: { raw_media: thumbnail },
                    __typename: 'GenAIImaginePrimitive'
                })
            )
        }

        return this._addContent(sections, alert, { id, replace, insertAt })
    }

    addProduct(data = {}, { id, replace, insertAt } = {}) {
        const items = Array.isArray(data) ? data : [data]
        const product = items.map((item) => ({
            title: item.title,
            brand: item.brand,
            price: item.price,
            sale_price: item.sale_price,
            product_url: item.product_url ?? item.url,
            image: { url: Toolkit.resolveMedia(this.#client, item.image_url ?? item.image, 'image') },
            additional_images: [{ url: Toolkit.resolveMedia(this.#client, item.icon_url ?? item.icon, 'image') }],
            __typename: 'GenAIProductItemCardPrimitive'
        }))

        const section = AIRich.newLayout(Array.isArray(data) ? 'HScroll' : 'Single', Array.isArray(data) ? product : product[0])
        const submessage = this.createAlert('GenAIProductItemCardPrimitive')
        return this._addContent(section, submessage, { id, replace, insertAt })
    }

    addPost(data = {}, { id, replace, insertAt } = {}) {
        const posts = Array.isArray(data) ? data : [data]
        const primitives = posts.map((p) => ({
            title: p.title ?? '',
            subtitle: p.subtitle ?? '',
            username: p.username ?? '',
            profile_picture_url: Toolkit.resolveMedia(this.#client, p.profile_picture_url ?? p.profile_url ?? p.profile ?? '', 'image'),
            is_verified: !!(p.is_verified || p.verified),
            thumbnail_url: Toolkit.resolveMedia(this.#client, p.thumbnail_url ?? p.thumbnail ?? '', 'image'),
            post_caption: p.post_caption ?? p.caption ?? '',
            likes_count: p.likes_count ?? p.like ?? 0,
            comments_count: p.comments_count ?? p.comment ?? 0,
            shares_count: p.shares_count ?? p.share ?? 0,
            post_url: p.post_url ?? p.url ?? '',
            post_deeplink: p.post_deeplink ?? p.deeplink ?? '',
            source_app: p.source_app || p.source || 'INSTAGRAM',
            footer_label: p.footer_label ?? p.footer ?? '',
            footer_icon: Toolkit.resolveMedia(this.#client, p.footer_icon ?? p.icon ?? '', 'image'),
            is_carousel: posts.length > 1,
            orientation: p.orientation ?? 'LANDSCAPE',
            post_type: p.post_type ?? 'VIDEO',
            __typename: 'GenAIPostPrimitive'
        }))

        const section = AIRich.newLayout('HScroll', primitives)
        const submessage = this.createAlert('GenAIPostPrimitive')
        return this._addContent(section, submessage, { id, replace, insertAt })
    }

    addMetadata(text, { id, replace, insertAt } = {}) {
        if (typeof text !== 'string') throw new TypeError('Text must be a string')
        const section = AIRich.newLayout('Single', { text, __typename: 'GenAIMetadataTextPrimitive' })
        const submessage = { messageType: 2, messageText: text }
        return this._addContent(section, submessage, { id, replace, insertAt })
    }

    /** Mezcla campos extra en messageContextInfo.botMetadata (capabilityMetadata, richResponseSourcesMetadata, botMessageOriginMetadata...). */
    setBotMetadata(obj) {
        if (typeof obj !== 'object' || obj === null || Array.isArray(obj)) throw new TypeError('botMetadata must be a plain object')
        this._botMetadata = { ...(this._botMetadata || {}), ...obj }
        return this
    }

    /** Mezcla campos extra en messageContextInfo (limitSharingV2, threadId...). */
    setMessageContextInfo(obj) {
        if (typeof obj !== 'object' || obj === null || Array.isArray(obj)) throw new TypeError('messageContextInfo must be a plain object')
        this._mctxExtra = { ...(this._mctxExtra || {}), ...obj }
        return this
    }

    /** Mezcla campos extra en el JSON unified_response (por ejemplo passthrough_payload). */
    setUnifiedExtra(obj) {
        if (typeof obj !== 'object' || obj === null || Array.isArray(obj)) throw new TypeError('unified extra must be a plain object')
        this._unifiedExtra = { ...(this._unifiedExtra || {}), ...obj }
        return this
    }

    /**
     * Etiqueta de color (GenAILabelPrimitive).
     * variant observado: 'NEGATIVE'. Otros valores se pasan tal cual.
     */
    addLabel(text, { variant = 'NEGATIVE', id, replace, insertAt } = {}) {
        if (typeof text !== 'string') throw new TypeError('Text must be a string')
        const section = AIRich.newLayout('Single', { text, variant, __typename: 'GenAILabelPrimitive' })
        const submessage = { messageType: 2, messageText: text }
        return this._addContent(section, submessage, { id, replace, insertAt })
    }

    /**
     * Pantalla embebida con pestañas (FOAEmbeddedScreenContentTabbed).
     * tabs: [{ id, header, html?, url?, steps?: [{ header, body, sources?: [{ url, title, favicon }], images?: [{ url, previewUrl?, width?, height?, name? }] }] }]
     */
    // ---- Mapas (GenAIMapPrimitive) ----
    // Horarios: true | '24h' -> todo el día; { open: '09:00', close: '22:30' } -> todos los días;
    // [ {open, close} x7 ] (domingo=0 ... sábado=6, null = cerrado) -> uno por día.
    static #mapHours(hours) {
        const time = (v) => String(v).replace(':', '').padStart(4, '0')
        const day = (d, entry) => ({ open: { day: d, time: time(entry.open) }, close: { day: d, time: time(entry.close) } })
        if (!hours) return []
        if (hours === true || hours === '24h') return [0, 1, 2, 3, 4, 5, 6].map((d) => day(d, { open: '0000', close: '2359' }))
        if (Array.isArray(hours)) return hours.flatMap((entry, d) => (entry ? [day(d, entry)] : []))
        if (hours.open && hours.close) return [0, 1, 2, 3, 4, 5, 6].map((d) => day(d, hours))
        throw new TypeError('hours invalido: usa true, { open, close } o un arreglo de 7 dias')
    }

    // true si "ahora" cae dentro del horario (en la zona horaria del lugar).
    static #mapIsOpen(hours, timezone) {
        try {
            const parts = new Intl.DateTimeFormat('en-US', { timeZone: timezone, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date())
            const get = (type) => parts.find((p) => p.type === type)?.value
            const d = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(get('weekday'))
            const now = Number(get('hour')) * 100 + Number(get('minute'))
            const today = hours.find((h) => h.open.day === d)
            return Boolean(today) && now >= Number(today.open.time) && now <= Number(today.close.time)
        } catch {
            return false
        }
    }

    static #mapUrl(lat, lon, { zoom, language, size, dark }) {
        const at = `${lat}%2C${lon}`
        return `https://external.xx.fbcdn.net/static_map.php?v=2004&osm_provider=2&size=${size}&language=${language}&scale=2&zoom=${zoom}&center=${at}&marker_list[0]=${at}${dark ? '&theme=dark' : ''}`
    }

    // places: objeto o arreglo. Cada lugar -> un mapa (como en los mensajes reales de WhatsApp).
    //   { name, latitude, longitude, address?: string | { street, locality, country, region, postal_code },
    //     description?, category?, hours?, timezone?, caption?, motivation?, id? }
    // `caption` agrega antes un texto markdown (acepta ==amarillo==).
    addMap(places, { zoom = 13, language = 'es_CO', size = '600x400', hyperlink = true, citation = true, latex = true, id, replace, insertAt } = {}) {
        const list = Array.isArray(places) ? places : [places]
        if (!list.length) throw new TypeError('addMap necesita al menos un lugar')

        const sections = []
        const submessages = []

        for (const place of list) {
            if (!place || typeof place !== 'object') throw new TypeError('Cada lugar debe ser un objeto')
            if (typeof place.name !== 'string' || !place.name) throw new TypeError('El lugar necesita "name"')
            const lat = Number(place.latitude)
            const lon = Number(place.longitude)
            if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
                throw new TypeError(`Coordenadas invalidas en "${place.name}"`)
            }

            const address = typeof place.address === 'string' ? { street: place.address } : (place.address || {})
            const hours = AIRich.#mapHours(place.hours)
            const timezone = place.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone
            const caption = typeof place.caption === 'string' ? place.caption : ''
            const plainCaption = caption.replace(/==(.+?)==/gs, '$1')

            const item = {
                id: String(place.id ?? (BigInt('0x' + crypto.randomBytes(7).toString('hex')) % 9000000000000000n + 1000000000000000n)),
                name: place.name,
                description: place.description ?? '',
                address: {
                    country: address.country ?? '',
                    locality: address.locality ?? '',
                    postal_code: address.postal_code ?? '',
                    region: address.region ?? '',
                    street_address: address.street ?? address.street_address ?? ''
                },
                location: { latitude: lat, longitude: lon },
                category: { category_id: '273819889375819', display_name: place.category ?? 'Landmark & Historical Place' },
                ...(hours.length && {
                    ...(AIRich.#mapIsOpen(hours, timezone) && { opening_status: 'OPEN' }),
                    opening_hours: hours,
                    timezone
                }),
                item_type: 'PLACE'
            }

            if (caption) {
                const { text, inline_entities } = extractIE(caption, { hyperlink, citation, latex })
                sections.push(AIRich.newLayout('Single', {
                    text,
                    ...((inline_entities.length || /==.+?==/s.test(caption)) && { inline_entities }),
                    __typename: 'GenAIMarkdownTextUXPrimitive'
                }))
                submessages.push({ messageType: 2, messageText: plainCaption })
            }

            sections.push(AIRich.newLayout('Single', {
                items: [item],
                static_map: {
                    default_url: AIRich.#mapUrl(lat, lon, { zoom, language, size, dark: false }),
                    dark_theme_url: AIRich.#mapUrl(lat, lon, { zoom, language, size, dark: true })
                },
                map_query_status: 'FETCHED',
                motivation: place.motivation ?? (plainCaption || place.name),
                __typename: 'GenAIMapPrimitive'
            }))
            submessages.push({ messageType: 2, messageText: place.name })
        }

        if (replace !== undefined && replace !== null && replace !== '' && sections.length > 1) {
            throw new TypeError('addMap con "replace" solo admite un lugar sin caption')
        }

        return this._addContent(sections, submessages, { id, replace, insertAt })
    }

    addEmbeddedScreen(title, tabs = [], { contentType = 'FOAEmbeddedScreenContentTabbed' } = {}) {
        const list = (Array.isArray(tabs) ? tabs : [tabs]).map((tab, idx) => ({
            __typename: 'FOAUnifiedResponseTab',
            id: tab.id || (tab.steps?.length ? 'steps' : `tab_${idx}`),
            tab_header: tab.header || tab.title || `Tab ${idx + 1}`,
            sections: tab.html || tab.payload
                ? [{
                    __typename: 'GenAIUnifiedResponseSection',
                    view_model: {
                        __typename: 'GenAISingleLayoutViewModel',
                        primitive: {
                            __typename: 'GenAIaeacdsnwHtmlPrimitive',
                            payload: tab.html || tab.payload,
                            url: tab.url || 'https://aethero.engine',
                            trusted_sources: tab.trustedSources || []
                        }
                    }
                }]
                : [],
            step_entries: (tab.steps || []).map((step) => ({
                __typename: 'GenAIStepThoughtEntry',
                header: step.header || '',
                body: step.body || '',
                sources: (step.sources || []).map((s) => ({
                    __typename: 'GenAIStepWebLinkSource',
                    url: s.url,
                    title: s.title || s.url,
                    favicon_url: s.favicon || s.favicon_url || (() => { try { return new URL(s.url).origin + '/favicon.ico' } catch { return '' } })()
                })),
                artifacts: (step.images || []).map((img) => {
                    const full = typeof img === 'string' ? img : img.url
                    const preview = (typeof img === 'object' && img.previewUrl) || full
                    return {
                        __typename: 'GenAIImagePrimitive',
                        asset_query_status: 'FETCHED',
                        preview_image: { url: preview, mime_type: img.mimeType || 'image/jpeg', width: img.previewWidth || 800, height: img.previewHeight || 450 },
                        full_image: { url: full, mime_type: img.mimeType || 'image/jpeg', width: img.width || 1600, height: img.height || 900 },
                        source: { source_type: 'IMAGE_GEN', source_display_name: img.name || step.header || '' }
                    }
                })
            }))
        }))

        this._embeddedScreens ||= []
        this._embeddedScreens.push({
            __typename: 'FOAUnifiedResponseEmbeddedScreen',
            title,
            content: [{ __typename: contentType, tabs: list }]
        })
        return this
    }

    addTip(text, { id, replace, insertAt } = {}) {
        if (typeof text !== 'string') throw new TypeError('Text must be a string')
        const section = AIRich.newLayout('Single', { text: 'i ' + text, __typename: 'GenAIMetadataTextPrimitive' })
        const submessage = { messageType: 2, messageText: text }
        return this._addContent(section, submessage, { id, replace, insertAt })
    }

    addWidget(data, { layout, id, replace, insertAt, ...options } = {}) {
        const isArray = Array.isArray(data)
        const items = isArray ? data : [data]

        const widgets = items.map((item) => ({
            __typename: 'GenAI3PExtWidgetPrimitive',
            header: {
                __typename: 'GenAI3PExtWidgetStandardHeader',
                title: item.title ?? '',
                ...(item.header ?? {})
            },
            body: {
                __typename: 'GenAI3PExtCalendarEventList',
                sections: item.sections ?? [],
                ctas: (item.actions ?? []).map((action) => ({
                    __typename: 'GenAI3PExtWidgetCTA',
                    label: action.label ?? '',
                    state: action.state ?? 'PENDING',
                    kind: action.kind ?? 'OTHER',
                    tool_call_id: action.tool_call_id ?? action.id ?? '',
                    ...(action.toast && {
                        toast: {
                            __typename: 'GenAI3PExtWidgetToast',
                            label: action.toast.label ?? action.label ?? ''
                        }
                    })
                })),
                ...(item.body ?? {})
            }
        }))

        const section = AIRich.newLayout(layout ?? (isArray ? 'HScroll' : 'Single'), isArray ? widgets : widgets[0], options)
        const submessage = this.createAlert('GenAI3PExtWidgetStandardHeader')
        return this._addContent(section, submessage, { id, replace, insertAt })
    }

    addFooterAction(data, { layout, id, replace, insertAt, ...options } = {}) {
        const isArray = Array.isArray(data)
        const items = isArray ? data : [data]

        const actions = items.map((item) => ({
            __typename: 'GenAIFooterActionPrimitive',
            cta_text: item.text ?? item.cta_text ?? '',
            cta_type: item.type ?? item.cta_type ?? 'OPEN_URL',
            cta_url: item.url ?? item.cta_url ?? ''
        }))

        const section = AIRich.newLayout(layout ?? (isArray ? 'HScroll' : 'Single'), isArray ? actions : actions[0], options)
        const submessage = this.createAlert('GenAIFooterActionPrimitive')
        return this._addContent(section, submessage, { id, replace, insertAt })
    }

    addSuggest(suggestion, { scroll = true, layout, id, replace, insertAt } = {}) {
        const suggest = Array.isArray(suggestion)
            ? suggestion.map(text => ({ prompt_text: text, prompt_type: 'SUGGESTED_PROMPT', __typename: 'GenAIFollowUpSuggestionPillPrimitive' }))
            : [{ prompt_text: suggestion, prompt_type: 'SUGGESTED_PROMPT', __typename: 'GenAIFollowUpSuggestionPillPrimitive' }]

        const type = layout ?? (suggest.length === 1 ? 'Single' : scroll ? 'HScroll' : 'ActionRow')
        const section = AIRich.newLayout(type, type === 'Single' ? suggest[0] : suggest, { __typename: 'GenAIUnifiedResponseSection' })
        const submessage = this.createAlert('GenAIFollowUpSuggestionPillPrimitive')
        return this._addContent(section, submessage, { id, replace, insertAt })
    }

    static tokenizer(code, lang = 'javascript') {
        const keywordsMap = {
            javascript: new Set(['break', 'case', 'catch', 'continue', 'debugger', 'delete', 'do', 'else', 'finally', 'for', 'function', 'if', 'in', 'instanceof', 'new', 'return', 'switch', 'this', 'throw', 'try', 'typeof', 'var', 'void', 'while', 'with', 'true', 'false', 'null', 'undefined', 'class', 'const', 'let', 'super', 'extends', 'export', 'import', 'yield', 'static', 'constructor', 'async', 'await', 'get', 'set']),
            typescript: new Set(['abstract', 'any', 'as', 'asserts', 'bigint', 'boolean', 'declare', 'enum', 'implements', 'infer', 'interface', 'is', 'keyof', 'module', 'namespace', 'never', 'readonly', 'require', 'number', 'object', 'override', 'private', 'protected', 'public', 'satisfies', 'string', 'symbol', 'type', 'unknown', 'using', 'from', 'break', 'case', 'catch', 'continue', 'do', 'else', 'finally', 'for', 'function', 'if', 'new', 'return', 'switch', 'this', 'throw', 'try', 'var', 'void', 'while', 'class', 'const', 'let', 'extends', 'import', 'export', 'async', 'await']),
            python: new Set(['False', 'None', 'True', 'and', 'as', 'assert', 'async', 'await', 'break', 'class', 'continue', 'def', 'del', 'elif', 'else', 'except', 'finally', 'for', 'from', 'global', 'if', 'import', 'in', 'is', 'lambda', 'nonlocal', 'not', 'or', 'pass', 'raise', 'return', 'try', 'while', 'with', 'yield'])
        }

        if (!lang || lang === 'txt' || lang === 'text' || lang === 'plaintext') {
            return {
                codeBlock: [{ codeContent: code, highlightType: 0 }],
                unified_codeBlock: [{ content: code, type: 'DEFAULT' }]
            }
        }

        const TYPE_MAP = { 0: 'DEFAULT', 1: 'KEYWORD', 2: 'METHOD', 3: 'STR', 4: 'NUMBER', 5: 'COMMENT' }
        const keywords = keywordsMap[lang.toLowerCase()] || new Set()
        const tokens = []
        let i = 0

        const push = (content, type) => {
            if (!content) return
            const last = tokens[tokens.length - 1]
            if (last && last.highlightType === type) {
                last.codeContent += content
            } else {
                tokens.push({ codeContent: content, highlightType: type })
            }
        }

        while (i < code.length) {
            const c = code[i]
            if (/\s/.test(c)) {
                let s = i
                while (i < code.length && /\s/.test(code[i])) i++
                push(code.slice(s, i), 0)
                continue
            }
            if ((c === '/' && code[i + 1] === '/') || (c === '#' && ['python', 'bash'].includes(lang))) {
                let s = i
                while (i < code.length && code[i] !== '\n') i++
                push(code.slice(s, i), 5)
                continue
            }
            if (c === '"' || c === "'" || c === '`') {
                let s = i
                const q = c
                i++
                while (i < code.length) {
                    if (code[i] === '\\' && i + 1 < code.length) i += 2
                    else if (code[i] === q) { i++; break }
                    else i++
                }
                push(code.slice(s, i), 3)
                continue
            }
            if (/[0-9]/.test(c)) {
                let s = i
                while (i < code.length && /[0-9._]/.test(code[i])) i++
                push(code.slice(s, i), 4)
                continue
            }
            if (/[a-zA-Z_$]/.test(c)) {
                let s = i
                while (i < code.length && /[a-zA-Z0-9_$]/.test(code[i])) i++
                const word = code.slice(s, i)
                let type = keywords.has(word) ? 1 : 0
                push(word, type)
                continue
            }
            push(c, 0)
            i++
        }

        return {
            codeBlock: tokens,
            unified_codeBlock: tokens.map((t) => ({ content: t.codeContent, type: TYPE_MAP[t.highlightType] }))
        }
    }

    static toTableMetadata(arr, { hyperlink = true, citation = true, latex = true } = {}) {
        if (!Array.isArray(arr)) throw new TypeError('Table must be a nested array')
        const [header, ...rows] = arr
        const maxLen = Math.max(header.length, ...rows.map(r => r.length))
        const normalize = (r) => [...r, ...Array(maxLen - r.length).fill('')]

        const unified_rows = [
            { is_header: true, cells: normalize(header) },
            ...rows.map(r => ({ is_header: false, cells: normalize(r) }))
        ].map((row) => {
            const markdown_cells = row.cells.map((cell) => {
                const extracted = extractIE(cell, { hyperlink, citation, latex })
                return { text: extracted.text, ...(extracted.inline_entities.length ? { inline_entities: extracted.inline_entities } : {}) }
            })
            return { ...row, ...(markdown_cells.some(c => c.inline_entities?.length) ? { markdown_cells } : {}) }
        })

        const rowsMeta = unified_rows.map((r) => ({ items: r.cells, ...(r.is_header ? { isHeading: true } : {}) }))
        return { title: '', rows: rowsMeta, unified_rows }
    }

    static generateVerificationMetadata() {
        const signatureMaterial = Buffer.from('AETHERO.AIRich.VerificationSignature')
        const certificateMaterial = Buffer.from('AETHERO.AIRich.CertificateChain')
        const signature = Buffer.concat([signatureMaterial, crypto.randomBytes(64 - signatureMaterial.length)]).toString('base64')
        const certificateChain = [
            Buffer.concat([certificateMaterial, crypto.randomBytes(684 - certificateMaterial.length)]).toString('base64'),
            Buffer.concat([certificateMaterial, crypto.randomBytes(892 - certificateMaterial.length)]).toString('base64')
        ]
        return {
            proofs: [{ version: 1, useCase: 1, signature, certificateChain }]
        }
    }

    static newLayout(name, data, extra = {}) {
        return {
            ...extra,
            view_model: {
                [Array.isArray(data) ? 'primitives' : 'primitive']: data,
                __typename: `GenAI${name}LayoutViewModel`
            }
        }
    }

    _makeNode(id, section, submessage) {
        return { id: id ?? null, section: section ?? null, submessage: submessage ?? null }
    }

    _registerId(node, id) {
        if (id === undefined || id === null || id === '') return
        if (typeof id !== 'string') throw new Error('Item id must be a string')
        if (this._idIndex.has(id)) throw new Error(`Item id "${id}" already exists`)
        node.id = id
        this._idIndex.set(id, node)
    }

    _unregisterId(node) {
        if (node.id && this._idIndex.get(node.id) === node) {
            this._idIndex.delete(node.id)
        }
    }

    hasId(id) {
        return typeof id === 'string' && this._idIndex.has(id)
    }

    getIds() {
        return [...this._idIndex.keys()]
    }

    peek(id) {
        const node = this._idIndex.get(id)
        if (!node) return null
        return { id: node.id, section: node.section, submessage: node.submessage }
    }

    assignId(index, id) {
        if (!Number.isInteger(index) || index < 0 || index >= this._nodes.length) {
            throw new Error('Index out of range')
        }
        const node = this._nodes[index]
        if (node.id) throw new Error(`Node already has id "${node.id}"`)
        this._registerId(node, id)
        return this
    }

    _getNode(id) {
        const node = this._idIndex.get(id)
        if (!node) throw new Error(`Item id "${id}" not found`)
        return node
    }

    _resolveTarget(target) {
        if (Array.isArray(target)) {
            const [id, offset = 0] = target
            return { id, offset }
        }
        return { id: target, offset: 0 }
    }

    _resolveNodeIndex(target) {
        const { id, offset } = this._resolveTarget(target)
        const node = this._getNode(id)
        const baseIndex = this._nodes.indexOf(node)
        const index = baseIndex + offset
        return { id, offset, baseIndex, index }
    }

    _validateSections(section) {
        const items = Array.isArray(section) ? section : [section]
        if (!items.length) throw new Error('At least one section is required')
        return items
    }

    _validateSubmessages(submessage) {
        if (submessage === undefined || submessage === null) return []
        return Array.isArray(submessage) ? submessage : [submessage]
    }

    _addContent(section, submessage, { id, replace, insertAt } = {}) {
        const hasReplace = replace !== undefined && replace !== null && replace !== ''
        const hasInsertAt = insertAt !== undefined && insertAt !== null && insertAt !== ''
        const sections = this._validateSections(section)
        const submessages = this._validateSubmessages(submessage)

        const pairedSubmessages = sections.map((_, index) => {
            if (!submessages.length) return undefined
            return submessages.length === 1 ? submessages[0] : submessages[index]
        })

        if (id && this._idIndex.has(id) && !(hasReplace && this._resolveTarget(replace)?.id === id)) {
            throw new Error(`Item id "${id}" already exists`)
        }

        const newNodes = sections.map((currentSection, index) => {
            return this._makeNode(index === 0 ? id : null, currentSection, pairedSubmessages[index])
        })

        if (hasReplace) {
            const target = this._resolveNodeIndex(replace)
            const oldNode = this._nodes[target.index]
            const newNode = newNodes[0]
            if (!newNode.id && oldNode?.id) newNode.id = oldNode.id
            this._unregisterId(oldNode)
            this._nodes.splice(target.index, 1, newNode)
            if (newNode.id) this._idIndex.set(newNode.id, newNode)
            return this
        }

        if (hasInsertAt) {
            const target = this._resolveNodeIndex(insertAt)
            const insertIndex = target.offset < 0 ? target.index : target.index + 1
            this._nodes.splice(insertIndex, 0, ...newNodes)
            for (const node of newNodes) {
                if (node.id) this._idIndex.set(node.id, node)
            }
            return this
        }

        this._nodes.push(...newNodes)
        for (const node of newNodes) {
            if (node.id) this._idIndex.set(node.id, node)
        }
        return this
    }

    addSection(section, options = {}) {
        return this._addContent(section, undefined, options)
    }

    addSubmessage(submessage, options = {}) {
        const items = this._validateSubmessages(submessage)
        return this._addContent(undefined, items, options)
    }

    delete(target) {
        const { index } = this._resolveNodeIndex(target)
        const [oldNode] = this._nodes.splice(index, 1)
        this._unregisterId(oldNode)
        return this
    }

    get _sections() {
        return this._nodes.filter((n) => n.section !== null).map((n) => n.section)
    }

    get _submessages() {
        return this._nodes.filter((n) => n.submessage !== null).map((n) => n.submessage)
    }

    get sections() {
        return this._sections
    }

    get items() {
        return this._sections.flatMap((section) => {
            const vm = section?.view_model
            if (Array.isArray(vm?.primitives)) return vm.primitives
            if (vm?.primitive) return [vm.primitive]
            return []
        })
    }

    addProgressStatus(title, { isInProgress = true, id, replace, insertAt } = {}) {
        if (typeof title !== 'string') throw new TypeError('Title must be a string')
        const section = AIRich.newLayout('Single', {
            title,
            is_in_progress: !!isInProgress,
            icon: null,
            meta_search_apps: null,
            target_secondary_screen_id: null,
            target_secondary_screen_tab_id: null,
            __typename: 'GenAIBotProgressStatusPrimitive'
        })
        const submessage = { messageType: 2, messageText: title }
        return this._addContent(section, submessage, { id, replace, insertAt })
    }

    addImageButton(leftLogoUrl, { rightLogo, rightLogoUrl, width = 100, height = 100, fontHeight = 24, padding = -5, ctaText, ctaUrl, id, replace, insertAt } = {}) {
        const primitives = []
        const rLogo = rightLogo || rightLogoUrl

        if (leftLogoUrl) {
            const keyLeft = 'logo_l_' + crypto.randomBytes(4).toString('hex')
            primitives.push({
                text: `{{${keyLeft}}}.{{/${keyLeft}}}`,
                inline_entities: [
                    {
                        key: keyLeft,
                        metadata: {
                            latex_expression: '.',
                            font_height: fontHeight,
                            padding: padding,
                            latex_image: {
                                mime_type: 'image/png',
                                url: leftLogoUrl,
                                url_fallback: leftLogoUrl,
                                width,
                                height,
                                expiration_timestamp_ms: Date.now() + 86400000 * 30,
                                __typename: 'GenAIMediaItem'
                            },
                            __typename: 'GenAILatexItem'
                        },
                        __typename: 'GenAITextInlineEntity'
                    }
                ],
                __typename: 'GenAIMarkdownTextUXPrimitive'
            })
        }

        if (ctaText && ctaUrl) {
            primitives.push({
                cta_text: ctaText,
                cta_type: 'OPEN_URL',
                cta_url: ctaUrl,
                __typename: 'GenAIFooterActionPrimitive'
            })
        }

        if (rLogo) {
            const keyRight = 'logo_r_' + crypto.randomBytes(4).toString('hex')
            primitives.push({
                text: `{{${keyRight}}}.{{/${keyRight}}}`,
                inline_entities: [
                    {
                        key: keyRight,
                        metadata: {
                            latex_expression: '.',
                            font_height: fontHeight,
                            padding: padding,
                            latex_image: {
                                mime_type: 'image/png',
                                url: rLogo,
                                url_fallback: rLogo,
                                width,
                                height,
                                expiration_timestamp_ms: Date.now() + 86400000 * 30,
                                __typename: 'GenAIMediaItem'
                            },
                            __typename: 'GenAILatexItem'
                        },
                        __typename: 'GenAITextInlineEntity'
                    }
                ],
                __typename: 'GenAIMarkdownTextUXPrimitive'
            })
        }

        const section = {
            view_model: {
                primitives,
                __typename: 'GenAIActionRowLayoutViewModel'
            }
        }

        const submessage = { messageType: 2, messageText: ctaText || 'Action Row' }
        return this._addContent(section, submessage, { id, replace, insertAt })
    }

    addSystemWidgets(widgetList = [], { id, replace, insertAt } = {}) {
        const list = Array.isArray(widgetList) ? widgetList : [widgetList]
        const primitives = list.map((w, idx) => ({
            header: {
                title: w.title || '',
                __typename: 'GenAI3PExtWidgetStandardHeader'
            },
            body: {
                sections: w.sections || [],
                ctas: (w.buttons || w.actions || []).map((btn, bIdx) => ({
                    label: btn.label || btn.text || '',
                    state: btn.state || 'PENDING',
                    kind: btn.kind || 'OTHER',
                    tool_call_id: btn.id || btn.tool_call_id || `${idx}${bIdx}`,
                    toast: {
                        label: btn.toast || btn.label || '',
                        __typename: 'GenAI3PExtWidgetToast'
                    },
                    __typename: 'GenAI3PExtWidgetCTA'
                })),
                __typename: 'GenAI3PExtCalendarEventList'
            },
            __typename: 'GenAI3PExtWidgetPrimitive'
        }))

        const section = AIRich.newLayout('HScroll', primitives)
        const submessage = { messageType: 2, messageText: 'System Widgets' }
        return this._addContent(section, submessage, { id, replace, insertAt })
    }

    addSocialCards(cards = [], { id, replace, insertAt } = {}) {
        const list = Array.isArray(cards) ? cards : [cards]
        const primitives = list.map(c => ({
            title: c.title || '',
            subtitle: c.subtitle || '',
            username: c.username || c.author || '',
            profile_picture_url: c.profile || c.avatar || c.thumbnail || '',
            is_verified: c.verified !== undefined ? !!c.verified : true,
            thumbnail_url: c.image || c.thumbnail || '',
            post_caption: c.caption || c.description || '',
            likes_count: c.likes || 0,
            comments_count: c.comments || 0,
            shares_count: c.shares || 0,
            post_url: c.url || '',
            post_deeplink: c.deeplink || c.url || '',
            source_app: (c.source || 'PINTEREST').toUpperCase(),
            footer_label: c.footer || 'Ver Enlace',
            footer_icon: c.icon || 'https://s.pinimg.com/webapp/logo_2x-e3979848.png',
            is_carousel: false,
            orientation: c.orientation || 'PORTRAIT',
            post_type: c.type || 'PHOTO',
            __typename: 'GenAIPostPrimitive'
        }))

        const section = AIRich.newLayout('HScroll', primitives)
        const submessage = { messageType: 2, messageText: 'Social Cards' }
        return this._addContent(section, submessage, { id, replace, insertAt })
    }


    addBanner(imageUrl, { mimeType = 'image/jpeg', id, replace, insertAt } = {}) {
        if (typeof imageUrl !== 'string') throw new TypeError('imageUrl must be a string')
        const section = AIRich.newLayout('Single', {
            preview_image: {
                url: imageUrl,
                mime_type: mimeType,
                __typename: 'GenAIMediaItem'
            },
            full_image: {
                url: imageUrl,
                mime_type: mimeType,
                __typename: 'GenAIMediaItem'
            },
            __typename: 'GenAIImagePrimitive'
        })
        const submessage = { messageType: 2, messageText: 'Banner Image' }
        return this._addContent(section, submessage, { id, replace, insertAt })
    }

    addCitations(text, citationsList = [], { id, replace, insertAt } = {}) {
        if (typeof text !== 'string') throw new TypeError('Text must be a string')
        const list = Array.isArray(citationsList) ? citationsList : [citationsList]
        const inlineEntities = []

        list.forEach((cite, idx) => {
            const key = `IE_CITE_${idx}`
            inlineEntities.push({
                key,
                metadata: {
                    reference_id: idx + 1,
                    reference_url: cite.url || '',
                    reference_title: cite.title || cite.url || '',
                    reference_display_name: cite.name || cite.title || '',
                    sources: [
                        {
                            source_type: 'THIRD_PARTY',
                            source_display_name: cite.name || cite.title || '',
                            source_subtitle: cite.subtitle || cite.title || '',
                            source_url: cite.url || '',
                            favicon: {
                                url: cite.favicon || cite.icon || 'https://github.githubassets.com/favicons/favicon.png',
                                width: 80,
                                height: 80
                            }
                        }
                    ],
                    __typename: 'GenAISearchCitationItem'
                },
                __typename: 'GenAITextInlineEntity'
            })
        })

        const section = AIRich.newLayout('Single', {
            text,
            inline_entities: inlineEntities,
            __typename: 'GenAIMarkdownTextUXPrimitive'
        })

        const submessage = { messageType: 2, messageText: text }
        return this._addContent(section, submessage, { id, replace, insertAt })
    }
    
    async build(
        jid,
        { bypassDownload = true, forwarded = true, notification = false, includesUnifiedResponse = true, includesSubmessages = true, quoted, quotedParticipant, messageId, ...options } = {}
    ) {
        const forward = forwarded
            ? {
                forwardingScore: 1,
                isForwarded: true,
                forwardedAiBotMessageInfo: { botJid: '867051314767696@bot' },
                forwardOrigin: 4
            }
            : {}

        const notif = notification
            ? {
                sessionTransparencyMetadata: {
                    disclaimerText: 'Aethero Engine',
                    hcaId: `hca_${Date.now()}`,
                    sessionTransparencyType: 1
                }
            }
            : {}

        const qObj = quoted
            ? {
                stanzaId: quoted?.key?.id || quoted?.id,
                participant: quotedParticipant || quoted?.key?.participant || quoted?.participant || quoted?.key?.remoteJid,
                quotedType: 0,
                quotedMessage: typeof quoted === 'object' && quoted !== null ? (quoted.message ?? quoted) : undefined
            }
            : {}

        const sections = this._footer
            ? [
                ...(await waitAllPromises(this._sections)),
                AIRich.newLayout('Single', {
                    text: this._footer,
                    __typename: 'GenAIMetadataTextPrimitive'
                })
            ]
            : [...(await waitAllPromises(this._sections))]

        if (this._dynamic) {
            this.refreshResponseId()
            this.refreshBotResponseId()
        }

        const unifiedPayload = {
            response_id: this._responseId,
            sections,
            ...(this._embeddedScreens?.length ? { embedded_screens: await waitAllPromises(this._embeddedScreens) } : {}),
            ...(this._unifiedExtra || {})
        }

        return generateWAMessageFromContent(
            jid,
            {
                messageContextInfo: {
                    deviceListMetadata: {},
                    deviceListMetadataVersion: 2,
                    botMetadata: {
                        messageDisclaimerText: this._title,
                        ...notif,
                        verificationMetadata: AIRich.generateVerificationMetadata(),
                        botResponseId: this._botResponseId,
                        ...(this._botMetadata || {})
                    },
                    ...(this._mctxExtra || {})
                },
                ...this._extraPayload,
                botForwardedMessage: {
                    message: {
                        richResponseMessage: {
                            messageType: 1,
                            submessages: includesSubmessages ? await waitAllPromises(this._submessages) : [],
                            unifiedResponse: {
                                data: includesUnifiedResponse ? Buffer.from(Toolkit.stringifyEscaped(unifiedPayload)).toString('base64') : ''
                            },
                            contextInfo: {
                                ...forward,
                                ...qObj,
                                ...this._contextInfo
                            }
                        }
                    }
                }
            },
            { messageId: messageId || generateMessageIDV2(), ...options }
        )
    }

    async buildEdit(targetJid, targetId, { msg, messageId, ...options } = {}) {
        if (!msg) {
            msg = (await this.build(targetJid, options)).message
        }

        const editedMessage = msg

        if (!editedMessage) {
            throw new Error('buildEdit: msg does not contain botForwardedMessage')
        }

        return generateWAMessageFromContent(
            targetJid,
            {
                botForwardedMessage: {
                    message: {
                        protocolMessage: {
                            key: {
                                remoteJid: targetJid,
                                fromMe: true,
                                id: targetId
                            },
                            type: 14,
                            editedMessage
                        }
                    }
                }
            },
            { messageId: messageId || generateMessageIDV2(), ...options }
        )
    }

    async sendEdit(jid, id, { msg, messageId, additionalNodes = [], ...options } = {}) {
        jid = jid ?? this._lastMessageKey?.remoteJid
        id = id ?? this._lastMessageKey?.id

        if (!jid) throw new Error('JID is required')
        if (!id) throw new Error('Message id is required')

        const msgEdit = await this.buildEdit(jid, id, {
            msg,
            messageId: messageId || generateMessageIDV2(),
            ...options
        })

        await this.#client.relayMessage(jid, msgEdit.message, {
            messageId: msgEdit.key.id,
            additionalNodes
        })

        return msgEdit
    }

    async send(jid, { bypassDownload = true, forwarded = true, notification = false, includesUnifiedResponse = true, includesSubmessages = true, messageId, additionalNodes = [], ...options } = {}) {
        const msg = await this.build(jid, {
            forwarded,
            notification,
            includesUnifiedResponse,
            includesSubmessages,
            messageId,
            ...options
        })

        await this.#client.relayMessage(msg.key.remoteJid, msg.message, {
            messageId: msg.key.id,
            additionalNodes,
            ...options
        })

        if (includesUnifiedResponse && bypassDownload) {
            await this.sendEdit(jid, msg.key.id, {
                msg: msg.message
            })
        }

        this._lastMessageKey = msg.key

        return msg
    }
    
    addBottomSheet(tabs = [], { title = 'Preview', bubbleText = null } = {}) {
        if (bubbleText) this.addText(bubbleText)

        const tabList = (Array.isArray(tabs) ? tabs : [tabs]).map((tab, idx) => ({
            id: tab.id || `tab_${idx}`,
            tab_header: tab.header || tab.title || `Tab ${idx + 1}`,
            sections: [{
                __typename: 'GenAIUnifiedResponseSection',
                view_model: {
                    __typename: 'GenAISingleLayoutViewModel',
                    primitive: {
                        __typename: 'GenAIaeacdsnwHtmlPrimitive',
                        payload: tab.html || tab.payload || '',
                        url: tab.url || 'https://aethero.engine',
                        trusted_sources: tab.trustedSources || []
                    }
                }
            }],
            step_entries: []
        }))

        this._embeddedScreens ||= []
        this._embeddedScreens.push({
            title,
            content: [{
                __typename: 'FOAIDNixelButtonSheets',
                tabs: tabList
            }]
        })

        return this
    }
    
    addFullScreenApp(html, {
        triggerTitle = 'Aethero ╵ Toca para abrir',
        screenTitle = 'App',
        tabHeader = 'Widget',
        url = 'https://aethero.engine',
        trustedSources = []
    } = {}) {
        if (typeof html !== 'string') throw new TypeError('HTML must be a string')

        this.addProgressStatus(triggerTitle, { isInProgress: true })

        this._embeddedScreens ||= []
        this._embeddedScreens.push({
            title: screenTitle,
            content: [{
                __typename: 'FOAIDNixelButtonSheets',
                tabs: [{
                    id: 'tab_0',
                    tab_header: tabHeader,
                    sections: [{
                        __typename: 'GenAIUnifiedResponseSection',
                        view_model: {
                            __typename: 'GenAISingleLayoutViewModel',
                            primitive: {
                                __typename: 'GenAIaeacdsnwHtmlPrimitive',
                                payload: html,
                                url,
                                trusted_sources: trustedSources
                            }
                        }
                    }],
                    step_entries: []
                }]
            }]
        })

        return this
    }

    addSingleProduct(product = {}, { id, replace, insertAt } = {}) {
        if (typeof product !== 'object' || Array.isArray(product)) throw new TypeError('Product must be an object')
        const section = AIRich.newLayout('Single', {
            title: product.title || '',
            brand: product.brand || '',
            price: product.price || '',
            sale_price: product.sale_price || product.salePrice || '',
            product_url: product.url || product.product_url || '',
            image: {
                url: product.image || product.image_url || ''
            },
            __typename: 'GenAIProductItemCardPrimitive'
        })
        const submessage = this.createAlert('GenAIProductItemCardPrimitive')
        return this._addContent(section, submessage, { id, replace, insertAt })
    }
    
    addCompactEntity(entities = [], { id, replace, insertAt } = {}) {
        const items = Array.isArray(entities) ? entities : [entities]
        const sections = items.map(item => AIRich.newLayout('Single', {
            title: item.title || '',
            subtitle: item.subtitle || '',
            secondary_subtitle: item.secondarySubtitle || item.secondary_subtitle || '',
            image: {
                url: Toolkit.resolveMedia(this.#client, item.image || item.image_url || '', 'image'),
                mime_type: 'image/jpeg',
                __typename: 'GenAIMediaItem'
            },
            entity_id: item.id || item.entity_id || Date.now(),
            entity_url: item.url || item.entity_url || '',
            entity_type: (item.type || item.entity_type || 'GROUP').toUpperCase(),
            action_type: (item.action || item.action_type || 'JOIN').toUpperCase(),
            is_verified: item.verified !== undefined ? !!item.verified : false,
            __typename: 'GenAICompactEntityPrimitive'
        }))

        const submessage = { messageType: 2, messageText: 'Compact Entity' }
        return this._addContent(sections, submessage, { id, replace, insertAt })
    }

}