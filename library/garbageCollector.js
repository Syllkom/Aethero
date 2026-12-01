// ./library/garbageCollector.js
import path from 'path'
import fs from 'fs/promises'

const tempFolder = path.resolve('./storage/temp')
const MAX_AGE = 1000 * 60 * 10

setInterval(async () => {
    try {
        const files = await fs.readdir(tempFolder).catch(() => [])
        if (!files.length) return

        const now = Date.now()
        for (const file of files) {
            try {
                const full = path.join(tempFolder, file)
                const stat = await fs.stat(full)
                if (now - stat.mtimeMs < MAX_AGE) continue
                await fs.unlink(full)
            } catch (e) {}
        }
    } catch (e) {}
}, 1000 * 60)
