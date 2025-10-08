import makeWASocket, { useMultiFileAuthState } from "@whiskeysockets/baileys"
import qrcode from "qrcode-terminal"

async function startBot() {
    const { state, saveCreds } = await useMultiFileAuthState('auth_info')
    const sock = makeWASocket({ auth: state })

    // Show QR code for login
    sock.ev.on("connection.update", (update) => {
        const { qr, connection, lastDisconnect } = update

        if (qr) {
            console.log("📱 Scan this QR code to log in:")
            qrcode.generate(qr, { small: true })
        }

        if (connection === "close") {
            const shouldReconnect =
                lastDisconnect?.error?.output?.statusCode !== 401
            console.log("Connection closed. Reconnecting:", shouldReconnect)
            if (shouldReconnect) startBot()
        } else if (connection === "open") {
            console.log("✅ Connected to WhatsApp!")
        }
    })

    sock.ev.on('creds.update', saveCreds)

    // prevent duplicate triggers
    const handledMessages = new Set()

    sock.ev.on('messages.upsert', async (m) => {
        const msg = m.messages[0]
        if (!msg.message || !msg.key.remoteJid.endsWith('@g.us')) return // only groups

        // Ignore messages from the bot itself
        if (msg.key.fromMe) return

        // Prevent re-processing same message
        if (handledMessages.has(msg.key.id)) return
        handledMessages.add(msg.key.id)

        const text = msg.message.conversation || msg.message.extendedTextMessage?.text
        if (!text) return

        // Detect "@everyone"
        if (text.toLowerCase().includes('@everyone')) {
            const groupId = msg.key.remoteJid
            const senderId = msg.key.participant || msg.key.remoteJid
            const groupMetadata = await sock.groupMetadata(groupId)

            // Get list of admins
            const admins = groupMetadata.participants
                .filter(p => p.admin)
                .map(p => p.id)

            // Normalize IDs for comparison
            const clean = id => id.replace(/[^0-9]/g, '')
            const isAdmin = admins.some(admin => clean(admin) === clean(senderId))

            if (!isAdmin) {
                await sock.sendMessage(groupId, {
                    text: `🚫 Sorry, only *group admins* can use @everyone.`,
                    mentions: [senderId]
                })
                return
            }

            // Mention everyone
            const participants = groupMetadata.participants.map(p => p.id)
            await sock.sendMessage(groupId, {
                text: `👋 @everyone was called by an admin!\n${participants
                    .map(p => `@${p.split('@')[0]}`)
                    .join(' ')}`,
                mentions: participants
            })

            // ✅ Confirmation message
            await sock.sendMessage(groupId, {
                text: "✅ Everyone tagged successfully!"
            })
        }
    })
}

startBot().catch(err => console.error("❌ Bot crashed:", err))
