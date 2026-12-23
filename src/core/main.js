import path from 'path'
import { pathToFileURL } from 'url'
import chalk from 'chalk'
import fs from 'fs'

chalk.level = 2

const env = {}
for (const key of Object.keys(process.env)) {
    try {
        const parsed = JSON.parse(process.env[key])
        env[key] = parsed
        if (typeof parsed === 'string') process.env[key] = parsed
    } catch {
        env[key] = process.env[key]
    }
}

if (!env.STORAGE) throw new Error('STORAGE missing')

fs.mkdirSync(env.STORAGE, { recursive: true })
for (const _folder of ['creds', 'store', 'temp']) {
    fs.mkdirSync(path.join(env.STORAGE, _folder), { recursive: true })
}

if (env.CONFIG) await import(pathToFileURL(env.CONFIG))

if (!env.MODULEREGISTRY) throw new Error('MODULEREGISTRY missing')
if (!Array.isArray(env.MODULEREGISTRY)) throw new Error('MODULEREGISTRY must be an array')

for (const module of env.MODULEREGISTRY) {
    if (!fs.existsSync(module.folder)) throw new Error(`Folder not found: ${module.folder}`)
}

const mainModule = env.MODULEREGISTRY.find(o => o.mainLogic)
if (!mainModule) throw new Error('Main execution module missing')

import db from './library/hyperDBAdapter.js'
import '../library/garbageCollector.js'
import { MakeClient } from './library/waClient.js'
import { ModuleRegistry } from './library/modules.js'
import socketExtensions from '../library/socket.extensions.js'
import { initSubbotManager } from './library/subbotManager.js'
import { summary as capabilitiesSummary } from './library/capabilities.js'
import { shouldIgnore, buildMessage, sortHandlers, runHandlers } from './library/pipeline.js'
import { createBus } from './library/bus.js'
import { NUMEROS, dedicatoria } from './library/memorial.js'
import { exigirMemorial } from './library/guardian.js'

await exigirMemorial()

global.bus = createBus()

process.on('unhandledRejection', (reason) => {
    console.error('[unhandledRejection]', reason?.stack || reason)
})

process.on('uncaughtException', (err) => {
    console.error('[uncaughtException]', err?.stack || err)
    process.exit(1)
})

await db.start()

const modules = await (new ModuleRegistry(env.MODULEREGISTRY)).start()

global.scraper = modules.getFolder('scrapers')
global.scrapers = modules.getFolder('scrapers')

const mainFolderName = path.basename(mainModule.folder)
const mainLogic = modules.getFolder(mainFolderName)

console.log(dedicatoria())
capabilitiesSummary().then(line => console.log('capacidades:', line)).catch(() => {})

async function bindSocket(sock) {
    if (!sock) return
    global.subbots = await initSubbotManager({ modules, mainLogic })
    sock.plugins = modules.getFolder('plugins')
    sock.modules = modules
    await socketExtensions(sock)
    const presenceStatus = global.config?.alwaysOnline ? 'available' : 'unavailable'
    await sock.sendPresenceUpdate(presenceStatus).catch(() => {})
}

async function StartBot() {
    const mainBot = new MakeClient()

    mainBot.events.on('connection', async (update) => {
        process.send(update)
        if (update.type !== 'open') void global.bus.emit('bot.close', { update })

        if (update.type === 'restart' || (update.type === 'error' && update.reasonCode === 428)) {
            console.log(chalk.yellow('ⓘ Conexión caída detectada. Reiniciando cliente...'))
            const reconnected = await mainBot.restart({
                folderPath: path.join(env.STORAGE, 'creds'),
                ...env.connOptions
            })
            if (reconnected) await bindSocket(reconnected)
            return
        }

        if (update.type === 'open') {
            if (mainBot.sock) {
                await bindSocket(mainBot.sock)
                void global.bus.emit('bot.open', { sock: mainBot.sock })
            }

            if (global.config?.startupNotification && mainBot.sock) {
                try {
                    const rootNumber = Object.keys(global.config.userRoles || {})[0] || ''
                    const rootJid = rootNumber.includes('@') ? rootNumber : rootNumber + '@s.whatsapp.net'
                    const dateStr = new Date().toLocaleString('es-ES', { timeZone: 'America/Lima' })

                    const fakeQ = await mainBot.sock.fakeOrder(rootJid, {
                        orderId: 'AETHERO_V3',
                        itemCount: NUMEROS.yo,
                        message: 'Powered by Syllkom',
                        orderTitle: 'Aethero Store',
                        price: NUMEROS.yo,
                        currency: 'USD'
                    })

                    await mainBot.sock.sendMessage(rootJid, {
                        adMenu: {
                            title: 'Anuncio de Aethero',
                            body: `▢ Aethero Conectado\n● Sistema en línea con éxito.\n- Fecha: ${dateStr}\n- PID: ${process.pid}`
                        }
                    }, { quoted: fakeQ })
                } catch (err) {
                    console.error('Error al enviar la notificación de inicio:', err.message)
                }
            }
        }
    })

    const initialSock = await mainBot.start({
        folderPath: path.join(env.STORAGE, 'creds'),
        ...env.connOptions
    })

    if (initialSock) {
        global.sock = initialSock
        await bindSocket(initialSock)
    }

    mainBot.events.on('messages', async (rawMessages) => {
        const upsertType = rawMessages?.type
        rawMessages = rawMessages?.messages
        const activeSock = mainBot.sock || initialSock
        if (!rawMessages || !activeSock) return

        for (const rawMessage of rawMessages) {
            if (shouldIgnore(rawMessage, upsertType)) continue

            const m = await buildMessage(rawMessage, {
                sock: activeSock,
                loadQuoted: async ({ remoteJid, quotedId, participant }) => {
                    if (!global.db || !global.config?.saveHistory) return null
                    const chatIndex = await global.db.open('@history/' + remoteJid)
                    const sender = chatIndex[quotedId] || participant
                    const userHist = await global.db.open('@history/' + remoteJid + '/' + sender)
                    if (!Array.isArray(userHist.data)) return null
                    return userHist.data.find(msg => msg.key?.id === quotedId) || null
                }
            })

            void global.bus.emit('message.received', { m })

            try {
                await runHandlers(m, {
                    handlers: sortHandlers(mainLogic.query({ enabled: true })),
                    getSock: () => mainBot.sock,
                    args: { modules }
                })
            } catch (e) {
                // 774 también es alguien a quien recuerdo (ver memorial.js)
                if (e.statusCode === 774 || e.output?.statusCode === 428) {
                    console.error('main.js: conexion perdida (428/774), reiniciando proceso...')
                    process.exit(1)
                } else {
                    console.error('main.js', e)
                }
            }
        }
    })

    mainBot.events.on('call', async (call) => {
        const activeSock = mainBot.sock
        const callInfo = call[0]
        if (callInfo?.status === 'offer') void global.bus.emit('call.offer', { id: callInfo.id, from: callInfo.from })
        if (!global.config?.antiCall || !activeSock) return

        if (!callInfo || callInfo.status !== 'offer') return

        const caller = callInfo.from || ''
        const whitelist = global.config?.antiCallWhitelist || []

        const isWhitelisted = whitelist.some(num => {
            const cleanNum = num.replace(/\D/g, '')
            return caller.includes(cleanNum)
        })

        if (isWhitelisted) {
            return console.log(`✆ [Llamada Permitida] De: ${caller}`)
        }

        await activeSock.rejectCall(callInfo.id, callInfo.from).catch(() => {})
    })
}

await StartBot()
