// ./core/library/subbotManager.js
import path from 'path'
import { Manager } from 'baileys-ipc'
import { shouldIgnore, buildMessage, sortHandlers, runHandlers } from './pipeline.js'
import { dbStorage, createDbInstance } from './hyperDBAdapter.js'
import socketExtensions from '../../library/socket.extensions.js'

let subbotManagerInstance = null
const subDbInstances = new Map()

export async function initSubbotManager({ modules, mainLogic }) {
    if (subbotManagerInstance) return subbotManagerInstance

    const storagePath = path.resolve('./storage/subs')
    const manager = new Manager({ storage: storagePath })

    const getSubDb = async (instanceId) => {
        if (subDbInstances.has(instanceId)) return subDbInstances.get(instanceId)
        
        const subFolder = path.resolve(`./storage/subs/${instanceId}/store`)
        const subDb = createDbInstance(subFolder)
        await subDb.start()
        
        subDbInstances.set(instanceId, subDb)
        return subDb
    }

    const sockOf = (session) => session.mutableSock

    const setupSubbotUser = (session) => {
        const creds = manager.creds(session.id)
        const rawId = (creds?.me?.id || session.id).split('@')[0].split(':')[0]
        const rawLid = creds?.me?.lid ? creds.me.lid.split('@')[0].split(':')[0] : null

        const sock = sockOf(session)
        sock.user = {
            id: `${rawId}@s.whatsapp.net`,
            lid: rawLid ? `${rawLid}@lid` : null,
            name: creds?.me?.name || 'Sub-Bot'
        }
        sock.conn = sock
    }

    const bindSubbotSocket = async (session) => {
        const sock = sockOf(session)
        setupSubbotUser(session)

        if (sock._extensionsBound) return

        if (global.sock?.waUploadToServer) {
            sock.waUploadToServer = global.sock.waUploadToServer
        }

        sock.db = await getSubDb(session.id)

        sock.isSubbot = true
        sock.plugins = modules.getFolder('plugins')
        sock.modules = modules
        await socketExtensions(sock)

        sock.profilePictureUrl = async (jid, type = 'image') => {
            try {
                if (typeof global.sock?.profilePictureUrl === 'function') {
                    return await global.sock.profilePictureUrl(jid, type)
                }
            } catch {}
            return 'https://files.catbox.moe/obz4b4.jpg'
        }

        sock._extensionsBound = true
    }

    const attachPipeline = (session) => {
        const sock = sockOf(session)

        session.on('error', (e) => console.error(`[SubBot:${session.id}] ${e.code}: ${e.message}`))

        session.on('baileys:messages.upsert', async (rawMessages) => {
            const messages = rawMessages?.messages
            if (!Array.isArray(messages)) return
            const upsertType = rawMessages?.type

            if (!sock._extensionsBound) {
                await bindSubbotSocket(session)
            }

            const subDb = await getSubDb(session.id)

            for (const rawMessage of messages) {
                if (!rawMessage || !rawMessage.message) continue
                if (shouldIgnore(rawMessage, upsertType)) continue

                // Sin loadQuoted: en un sub-bot, m.quoted se arma solo con lo que trae la cita.
                const m = await buildMessage(rawMessage, { sock })
                m.sock = sock

                try {
                    await dbStorage.run(subDb, () => runHandlers(m, {
                        handlers: sortHandlers(mainLogic.query({ enabled: true })),
                        getSock: () => sock,
                        args: { conn: sock, modules }
                    }))
                } catch (err) {
                    console.error(`[SubBot:${session.id}] Error en pipeline:`, err.stack || err)
                }
            }
        })

        session.on('open', async () => {
            console.log(`[SubBot:${session.id}] Sesion conectada con exito`)
            await bindSubbotSocket(session)
            void global.bus?.emit('subbot.open', { id: session.id })
        })

        session.on('close', ({ statusCode, loggedOut }) => {
            void global.bus?.emit('subbot.close', { id: session.id, statusCode, loggedOut })
            if (loggedOut) console.log(`[SubBot:${session.id}] Sesion cerrada desde WhatsApp (${statusCode})`)
        })
    }

    for (const id of manager.stored()) {
        try {
            console.log(`[SubBot Manager] Restaurando sesion de SQLite: ${id}`)
            const session = manager.create(id, { auth: { mode: 'qr' } })
            await bindSubbotSocket(session)
            attachPipeline(session)
            await session.start()
        } catch (e) {
            console.error(`[SubBot Manager] Error restaurando ${id}:`, e.message)
        }
    }

    manager.spawnSubbot = async (id, options) => {
        const session = manager.create(id, options)
        await bindSubbotSocket(session)
        attachPipeline(session)
        await session.start()
        return session
    }

    subbotManagerInstance = manager
    return manager
}
