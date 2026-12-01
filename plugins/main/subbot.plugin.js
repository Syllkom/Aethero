// ./plugins/main/subbot.plugin.js

const BANNER_URL = 'https://files.catbox.moe/0pevpc.png'

const DEFAULTS = {
    codeTimeout: 30_000,   // espera máxima para que el worker genere el código
    linkTimeout: 120_000,  // tiempo para vincular desde el teléfono antes de limpiar la sesión
    cooldown: 60_000,      // espera entre intentos de un mismo usuario (owners no tienen)
    maxInstances: 50       // tope de sub-bots activos a la vez
}
const cfg = () => ({ ...DEFAULTS, ...(global.config?.subbot || {}) })

const CREATE = ['create', 'crear', 'new', 'nuevo', 'link', 'vincular']
const LIST = ['list', 'lista']
const STATUS = ['status', 'estado', 'info']
const STOP = ['stop', 'del', 'delete', 'eliminar']
const OFF = ['off', 'disable', 'desactivar']
const ON = ['on', 'enable', 'activar']
const HELP = ['help', 'ayuda']

const pending = (global.__subbotPending ||= new Map())
const cooldowns = (global.__subbotCooldowns ||= new Map())

const formatUptime = (ms) => {
    if (!ms || ms < 1000) return '0s'
    const s = Math.floor(ms / 1000)
    const d = Math.floor(s / 86400)
    const h = Math.floor((s % 86400) / 3600)
    const min = Math.floor((s % 3600) / 60)
    return [d && `${d}d`, h && `${h}h`, min && `${min}m`, !d && !h && !min && `${s}s`].filter(Boolean).join(' ')
}

const digits = (v) => String(v ?? '').replace(/\D/g, '')
const isValidNumber = (n) => n.length >= 8 && n.length <= 15

const HELP_TEXT = [
    '╭○ *Sub-Bots*',
    '╵ Convierte tu número en un bot.',
    '╰╶╴──────╶╴─╶╴◯',
    '',
    '*.subbot*  ›  vincula tu número',
    '*.subbot create ‹numero›*  ›  vincula otro número',
    '*.subbot status*  ›  estado de tu sesión',
    '*.subbot stop*  ›  elimina tu sesión',
    '*.subbot off / on*  ›  desactiva o activa sub-bots en el grupo (admins)',
    '*.subbot list*  ›  lista de sub-bots (owners)'
].join('\n')

function verifiedNumber(m) {
    const id = m.sender?.id || ''
    if (!id.includes('@lid')) {
        const n = digits(m.sender?.number || id.split('@')[0].split(':')[0])
        return isValidNumber(n) ? n : null
    }
    const k = m.raw?.key || {}
    const alt = [k.participantAlt, k.remoteJidAlt, k.participantPn, k.senderPn]
        .find((v) => typeof v === 'string' && v.endsWith('@s.whatsapp.net'))
    if (alt) {
        const n = digits(alt.split('@')[0].split(':')[0])
        return isValidNumber(n) ? n : null
    }
    return null
}

async function savedNumber(m) {
    try { return (await m.sender.db())?.subbotNumber || null } catch { return null }
}

async function rememberNumber(m, number) {
    try { (await m.sender.db()).subbotNumber = number } catch {}
}

async function safeDestroy(manager, id) {
    try {
        await Promise.race([
            manager.remove(id),
            new Promise((_, rej) => setTimeout(() => rej(new Error('remove timeout')), 15_000))
        ])
    } catch {
        try { await manager.get(id)?.stop() } catch {}
    }
}

function clearPending(id) {
    const p = pending.get(id)
    if (!p) return
    clearTimeout(p.codeTimer)
    clearTimeout(p.linkTimer)
    pending.delete(id)
}

export default {
    command: true, usePrefix: true,
    before: true, priority: 1,
    case: ['subbot', 'jadibot', 'serbot'],
    category: 'main',
    description: 'Gestion, vinculacion y control de Sub-Bots.',
    usage: ['subbot', 'subbot create ‹numero›', 'subbot status', 'subbot list', 'subbot stop', 'subbot off', 'subbot on'],
    script: async (m, { sock, control }) => {
        if (m.chat?.isGroup && sock.isSubbot) {
            const chatDB = await m.chat.db()
            if (chatDB.subbotDisabled) {
                const rawText = (m.content?.text || '').trim()
                const prefixes = global.config?.prefixes || '.¿?¡!#%&/,~@'
                const hasPrefix = Boolean(rawText && prefixes.includes(rawText[0]))
                const clean = hasPrefix ? rawText.slice(1).trim() : rawText
                const [cmd = '', act = ''] = clean.toLowerCase().split(/\s+/)

                const isReactivating = hasPrefix &&
                    ['subbot', 'jadibot', 'serbot'].includes(cmd) &&
                    ON.includes(act) &&
                    (m.sender.isAdmin || m.sender.role('root', 'owner'))

                if (!isReactivating) {
                    if (control) control.end = true
                    return
                }
            }
        }

        if (m.command === undefined) return

        const manager = global.subbots
        if (!manager) return m.reply('[!] El gestor de Sub-Bots no esta disponible en este momento.')

        const isStaff = m.sender.role('root', 'owner')
        const action = (m.args[0] || '').toLowerCase()

        if (HELP.includes(action)) return m.reply(HELP_TEXT)

        if (OFF.includes(action) || ON.includes(action)) {
            if (!m.chat.isGroup) return m.reply('[!] Este ajuste solo se puede aplicar en grupos.')
            if (!m.sender.isAdmin && !isStaff) return m.sms('admin')

            const chatDB = await m.chat.db()
            const off = OFF.includes(action)
            chatDB.subbotDisabled = off
            return m.reply(off
                ? '✦ Sub-bots desactivados en este grupo. Nadie podra usarlos aqui.'
                : '✦ Sub-bots reactivados con exito en este grupo.')
        }

        if (LIST.includes(action)) {
            if (!isStaff) return m.reply('[!] Solo los owners pueden ver la lista completa.\nUsa *.subbot status* para ver tu sesion.')
            await m.react('wait')
            const activeIds = manager.list().map((s) => s.id)
            const totalStored = manager.stored()

            if (!activeIds.length) {
                await m.react('done')
                return m.reply('[!] No hay Sub-Bots conectados actualmente.')
            }

            const rows = activeIds.map((id, i) => {
                const uptime = formatUptime(manager.get(id)?.uptime)
                const wait = pending.has(id) ? ' (vinculando…)' : ''
                return `╵ ${i + 1}. +${id} / Activo: ${uptime}${wait}`
            })

            await m.reply([
                '╭○ *Sub-Bots Activos*',
                `╵ Conectados: ${activeIds.length}`,
                `╵ Guardados en BD: ${totalStored.length}`,
                '╰╶╴──────╶╴─╶╴◯',
                '',
                rows.join('\n'),
                '',
                '╰╶╴──────╶╴─╶╴◯'
            ].join('\n'))
            return await m.react('done')
        }

        const argNumber = digits(m.args[CREATE.includes(action) || STOP.includes(action) || STATUS.includes(action) ? 1 : 0])
        const hasArgNumber = /^\d+$/.test(argNumber) && argNumber.length > 0
        const verified = verifiedNumber(m)
        const saved = await savedNumber(m)
        const own = verified || saved

        if (STATUS.includes(action)) {
            const target = isStaff && hasArgNumber ? argNumber : own
            if (!target) return m.reply('[!] No tienes ninguna sesion registrada.\nUsa *.subbot* para vincular tu numero.')
            if (pending.has(target)) return m.reply(`✦ +${target}: vinculacion en curso. Ingresa el codigo en tu telefono.`)
            if (manager.has(target)) {
                const up = formatUptime(manager.get(target)?.uptime)
                return m.reply(`✦ +${target}: *activo* (${up}).`)
            }
            if (manager.hasStored(target)) return m.reply(`[!] +${target}: hay una sesion guardada pero no esta en ejecucion.\nUsa *.subbot stop* y vuelve a vincular.`)
            return m.reply(`[!] +${target}: sin sesion.`)
        }

        if (STOP.includes(action)) {
            await m.react('wait')
            const target = hasArgNumber ? argNumber : own

            if (!target) {
                await m.react('error')
                return m.reply('[!] No se encontro ninguna sesion tuya. Si usas @lid, indica el numero:\n*.subbot stop ‹numero›*')
            }
            if (!isStaff && target !== own) {
                await m.react('error')
                return m.reply('[!] Solo puedes eliminar tu propia sesion.')
            }
            if (!manager.hasStored(target) && !manager.has(target)) {
                await m.react('error')
                return m.reply(`[!] No existe ninguna sesion de Sub-Bot para +${target}.`)
            }

            clearPending(target)
            await safeDestroy(manager, target)
            await m.react('done')
            return m.reply(`✦ Sesion del Sub-Bot (+${target}) eliminada correctamente.`)
        }

        if (action && !CREATE.includes(action) && !hasArgNumber) {
            return m.reply(`[!] Opcion desconocida: *${action}*\n\n${HELP_TEXT}`)
        }

        const targetNumber = hasArgNumber ? argNumber : own

        if (!targetNumber) {
            await m.react('error')
            return m.reply([
                '[!] No pude detectar tu numero (tu cuenta usa @lid).',
                '',
                'Escribelo con codigo de pais, solo esta vez:',
                '*.subbot create 51999999999*'
            ].join('\n'))
        }
        if (!isValidNumber(targetNumber)) {
            await m.react('error')
            return m.reply('[!] Numero invalido. Usa codigo de pais y solo digitos.\n*.subbot create 51999999999*')
        }
        if (!isStaff && verified && targetNumber !== verified) {
            await m.react('error')
            return m.reply('[!] Solo puedes vincular tu propio numero.')
        }
        if (!isStaff && !verified && saved && targetNumber !== saved) {
            await m.react('error')
            return m.reply('[!] Solo puedes vincular el numero que usaste antes. Usa *.subbot stop* si quieres cambiarlo.')
        }

        const settings = cfg()

        if (pending.has(targetNumber)) {
            await m.react('error')
            return m.reply('[!] Ya hay una vinculacion en curso para ese numero. Ingresa el codigo en tu telefono.')
        }
        if (manager.has(targetNumber)) {
            await m.react('error')
            return m.reply('[!] Ya tienes una sesion activa en ejecucion.\nUsa *.subbot stop* para cerrarla.')
        }
        if (manager.hasStored(targetNumber)) {
            await m.react('error')
            return m.reply('[!] Hay una sesion guardada sin conectar para ese numero.\nUsa *.subbot stop* y vuelve a vincular.')
        }
        if (!isStaff) {
            const wait = (cooldowns.get(m.sender.id) || 0) + settings.cooldown - Date.now()
            if (wait > 0) {
                await m.react('error')
                return m.reply(`[!] Espera ${Math.ceil(wait / 1000)}s antes de intentarlo de nuevo.`)
            }
        }
        if (manager.list().length >= settings.maxInstances) {
            await m.react('error')
            return m.reply('[!] Se alcanzo el limite de Sub-Bots activos. Intentalo mas tarde.')
        }

        await m.react('wait')
        cooldowns.set(m.sender.id, Date.now())

        try {
            await m.reply('[!] Generando codigo de vinculacion... Espera unos segundos.')

            const session = await manager.spawnSubbot(targetNumber, {
                auth: { mode: 'pairing', phone: targetNumber }
            })

            const state = { codeSent: false }
            const fail = async (text) => {
                clearPending(targetNumber)
                await safeDestroy(manager, targetNumber)
                await m.react('error')
                await m.reply(text)
            }

            pending.set(targetNumber, {
                codeTimer: setTimeout(() => {
                    if (!state.codeSent) fail('[!] No se pudo generar el codigo. Revisa que el numero sea correcto y vuelve a intentarlo.')
                }, settings.codeTimeout),
                linkTimer: null
            })

            session.on('pairing', async ({ code }) => {
                if (state.codeSent) return
                state.codeSent = true
                const pend = pending.get(targetNumber)
                if (pend) {
                    clearTimeout(pend.codeTimer)
                    pend.linkTimer = setTimeout(
                        () => fail('[!] El codigo expiro sin vincular. Usa *.subbot* para pedir uno nuevo.'),
                        settings.linkTimeout
                    )
                }

                const rawCode = String(code).replace(/[^a-zA-Z0-9]/g, '')
                const formattedCode = rawCode.match(/.{1,4}/g)?.join('-') || rawCode

                const promptText = [
                    '╭○ *Codigo de Vinculacion*',
                    `╵ Numero: +${targetNumber}`,
                    `╵ Codigo: *${formattedCode}*`,
                    '╰╶╴──────╶╴─╶╴◯',
                    '',
                    '1. Abre WhatsApp en tu telefono.',
                    '2. Ve a Dispositivos vinculados.',
                    '3. Toca en "Vincular con numero de telefono".',
                    '4. Toca el boton inferior para copiar el codigo e ingresalo.',
                    '',
                    '[!] Expira en 60 segundos.'
                ].join('\n')

                try {
                    await sock.sendMessage(m.chat.id, {
                        mediaMenu: {
                            image: BANNER_URL,
                            title: 'Aethero Sub-Bot',
                            subtitle: `+${targetNumber}`,
                            body: promptText,
                            footer: 'Aethero Engine / Baileys-IPC',
                            buttons: [{ type: 'copy', text: 'Copiar Codigo', payload: rawCode }]
                        }
                    }, { quoted: m.raw })
                } catch {
                    await m.reply(`✦ *Codigo de Vinculacion*\n\nNumero: +${targetNumber}\nCodigo: *${formattedCode}*`)
                }
            })

            session.on('open', async () => {
                clearPending(targetNumber)
                state.opened = true
                await rememberNumber(m, targetNumber)
                await m.react('done')
                await m.reply(`✦ *Sub-Bot conectado con exito* (+${targetNumber}). Tu cuenta ya puede responder comandos.`)
            })

            session.on('close', async ({ willRestart }) => {
                if (willRestart) return
                const wasPending = pending.has(targetNumber)
                clearPending(targetNumber)
                if (state.opened || wasPending) {
                    state.opened = false
                    await safeDestroy(manager, targetNumber)
                    await m.reply(`[!] La sesion de +${targetNumber} se cerro. Usa *.subbot* para vincularla de nuevo.`)
                }
            })

            session.on('pairing:error', (e) => {
                if (!state.codeSent) fail(`[!] No se pudo generar el codigo: ${e.message}`)
            })
        } catch (err) {
            console.error('[SubBot Spawn Error]:', err)
            clearPending(targetNumber)
            await safeDestroy(manager, targetNumber)
            await m.react('error')
            await m.reply(`[!] Error al iniciar el Sub-Bot: ${err.message}`)
        }
    }
        }
        
