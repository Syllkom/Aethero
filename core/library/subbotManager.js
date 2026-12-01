// ./core/library/subbotManager.js
import path from 'path'
import { Manager } from 'baileys-ipc'
import { resolveMessage } from './message.js'
import { isOwnEcho, isStale } from './ownEcho.js'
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
                if (rawMessage.key?.fromMe && isOwnEcho(rawMessage.key.id)) continue
                if (upsertType === 'append' && isStale(rawMessage.messageTimestamp)) continue

                const message = resolveMessage(rawMessage.message)

                const m = {
                    key: rawMessage.key,
                    message: rawMessage.message,
                    get raw() { return rawMessage },
                    id: rawMessage.key.id,
                    category: message.category,
                    type: message.type,

                    get messageData() { return message.messageData },
                    contextInfo: message.messageData?.contextInfo,
                    messageTimestamp: rawMessage.messageTimestamp,
                    broadcast: rawMessage.broadcast,
                    pushName: rawMessage.pushName
                }

                if (m.contextInfo?.quotedMessage) {
                    const botId = sock.user?.id?.split(':')[0]
                    const quotedId = m.contextInfo.stanzaId
                    const remoteJid = m.contextInfo.remoteJid || m.raw.key.remoteJid
                    const participant = m.contextInfo.participant || remoteJid
                    const fromMe = participant.split(':')[0] === botId || participant === sock.user?.lid

                    const quotedKey = {
                        remoteJid,
                        fromMe,
                        id: quotedId,
                        participant
                    }

                    const realMessagePayload = m.contextInfo.quotedMessage
                    const quoted = resolveMessage(realMessagePayload)

                    m.quoted = {
                        key: quotedKey,
                        id: quotedId,
                        type: quoted.type,
                        category: quoted.category,
                        get messageData() { return quoted.messageData },
                        contextInfo: quoted.messageData?.contextInfo || m.contextInfo,
                        quotedType: m.contextInfo?.quotedType,
                        message: realMessagePayload,
                        quotedMessage: m.contextInfo.quotedMessage,
                        rawMessage: m.contextInfo.quotedMessage,
                        raw: { key: quotedKey, message: m.contextInfo.quotedMessage },
                        fakeObj: { key: quotedKey, message: realMessagePayload }
                    }
                }

                m.sock = sock

                try {
                    const control = { end: false }
                    const files = mainLogic.query({ enabled: true })
                    const sorted = files.sort((a, b) => (a.priority ?? Infinity) - (b.priority ?? Infinity))

                    await dbStorage.run(subDb, async () => {
                        for (const handler of sorted) {
                            if (control.end) break
                            await handler.script.call(m, {
                                sock,
                                conn: sock,
                                control,
                                modules
                            })
                        }
                    })
                    
                } catch (err) {
                    console.error(`[SubBot:${session.id}] Error en pipeline:`, err.stack || err)
                }
            }
        })

        session.on('open', async () => {
            console.log(`[SubBot:${session.id}] Sesion conectada con exito`)
            await bindSubbotSocket(session)
        })

        session.on('close', ({ statusCode, loggedOut }) => {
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
