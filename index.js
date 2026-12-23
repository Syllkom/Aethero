// ./index.js
// Para Mami, Milena, Nadia, Agustina, Canillan, Rosas, 774 y 744. — 374
await import('./config.js')

import path from 'path'
import { CoreI } from './src/core/index.js'

const bot = new CoreI(null, {
    STORAGE: path.resolve('./storage'),
    CONFIG: path.resolve('./config.js'),
    MODULEREGISTRY: [
        {
            folder: path.resolve('./plugins'),
            suffix: '.plugin.js',
            defaultContext: {
                usePrefix: true,
                stubtype: false,
                command: false
            }
        },
        {
            mainLogic: true,
            folder: path.resolve('./src/handlers'),
            suffix: '.handler.js',
            defaultContext: {
                enabled: true
            }
        },
        {
            folder: path.resolve('./src/library/scrapers'),
            suffix: '.scraper.js',
            defaultContext: {
                enable: true
            }
        },
        {
            folder: path.resolve('./src/library'),
            suffix: '.extensions.js',
            defaultContext: {
                enable: true
            }
        },
        {
            folder: path.resolve('./src/library/builders'),
            suffix: '.builder.js',
            defaultContext: {
                enable: true
            }
        }
    ]
})

await bot.start()