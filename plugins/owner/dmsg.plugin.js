// ./plugins/owner/dmsg.plugin.js

export default {
    command: true, usePrefix: true,
    case: ['dmsg', 'delother', 'revokemsg'],
    description: 'Elimina mensajes de otros usuarios en grupos sin necesidad de rol admin (Bypass Protocol).',
    category: 'owner',
    usage: ['dmsg (respondiendo al mensaje a eliminar)'],
    script: async (m, { sock }) => {
        if (!m.sender.role('root', 'owner')) return m.sms('owner')
        if (!m.chat.isGroup) return m.sms('group')
        if (!m.quoted) return m.reply('ⓘ Cita el mensaje o estado que deseas eliminar.')

        await m.react('wait')

        try {
            const chatId = m.chat.id
            
            const targetsToDelete = [m.quoted.id]
            
            if (m.raw?.key?.id && m.raw.key.id !== m.quoted.id) {
                targetsToDelete.push(m.raw.key.id)
            }

            const qType = m.quoted.type || Object.keys(m.quoted.message || {})[0]
            
            let emptyEdit = {}
            if (qType === 'groupStatusMessageV2' || qType === 'groupStatusMessage') {
                emptyEdit = {
                    groupStatusMessageV2: {
                        message: {
                            extendedTextMessage: {
                                text: '\0',
                                contextInfo: { isGroupStatus: true }
                            }
                        }
                    }
                }
            } else if (qType === 'imageMessage') {
                emptyEdit = {
                    imageMessage: {
                        url: '', mimetype: 'image/jpeg',
                        fileSha256: Buffer.alloc(32), fileLength: 0,
                        mediaKey: Buffer.alloc(32), fileEncSha256: Buffer.alloc(32)
                    }
                }
            } else if (qType === 'videoMessage') {
                emptyEdit = {
                    videoMessage: {
                        url: '', mimetype: 'video/mp4',
                        fileSha256: Buffer.alloc(32), fileLength: 0,
                        mediaKey: Buffer.alloc(32), fileEncSha256: Buffer.alloc(32)
                    }
                }
            } else {
                emptyEdit = {
                    extendedTextMessage: {
                        text: '\0',
                        contextInfo: { isGroupStatus: false }
                    }
                }
            }

            const tempsToCleanup = []

            for (const targetId of targetsToDelete) {
                const tempId = await sock.relayMessage(
                    chatId,
                    {
                        groupStatusMessageV2: {
                            message: {
                                extendedTextMessage: {
                                    text: '',
                                    contextInfo: { isGroupStatus: true }
                                }
                            }
                        }
                    },
                    {}
                )

                const tempId2 = await sock.relayMessage(
                    chatId,
                    {
                        protocolMessage: {
                            key: {
                                jid: chatId,
                                remoteJid: chatId,
                                fromMe: true,
                                id: tempId
                            },
                            type: 14,
                            editedMessage: emptyEdit
                        }
                    },
                    { messageId: targetId }
                )

                tempsToCleanup.push(tempId, tempId2)
                
                await new Promise(resolve => setTimeout(resolve, 150))
            }

            await Promise.allSettled(
                tempsToCleanup.map(id => sock.sendMessage(chatId, {
                    delete: {
                        remoteJid: chatId,
                        id: id,
                        fromMe: true
                    }
                }))
            )

            await m.react('done')
        } catch (e) {
            await m.react('error')
            await m.reply(`Error: ${e?.message || e}`)
        }
    }
}
