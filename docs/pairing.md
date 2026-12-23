# Vinculación (QR, código de 8 dígitos y Android)

Cómo se vincula el bot principal y qué hacer cuando se atasca. Código: `src/core/index.js` (menú), `src/core/library/waClient.js` y `src/core/library/pairing.js` (código de 8 dígitos).

## Modos ✅

| Modo | Cómo |
|---|---|
| **QR** | Escanéalo en WhatsApp → Dispositivos vinculados → Vincular un dispositivo. |
| **Código de 8 dígitos** | Escribe el número del bot con código de país y sin `+`. En WhatsApp: Dispositivos vinculados → Vincular con el número de teléfono → escribe el código. |

El menú solo aparece si no existe sesión en `storage/creds`.

## Cómo funciona el código de 8 dígitos ✅

`pairing.js` encapsula el flujo para que no dependa de tiempos fijos:

- **Un solo código por sesión de vinculación.** El código se guarda en memoria (`lastPin`) y se **reutiliza** si la conexión se reinicia mientras sigues escribiéndolo. Antes se generaba uno nuevo en cada reinicio y el usuario escribía un código ya invalidado. En consola verás `pin code:` la primera vez y `pin code (el mismo de antes):` al reutilizarlo.
- **Sin QR en este modo.** El QR no se imprime (solo se usa como señal de que el socket está listo para pedir el código), así que no tapa el código en pantalla.
- **Reintentos con espera creciente.** `requestPin` reintenta con 2 s, 4 s, 8 s y 15 s si la petición falla (conexiones lentas, 3G). Si WhatsApp rechaza reutilizar el código (`bad-request`/400), pide uno nuevo.
- **Respaldo.** Si el QR no llega, `createPinFlow` pide el código igualmente tras 25 s (`fallbackMs`).
- **Se detiene solo** al abrir o cerrar la conexión, o cuando la cuenta ya está vinculada (`isPaired`: `registered`, `account` o `signalIdentities`).

Registros que verás en consola:

| Mensaje | Significado |
|---|---|
| `[pairing] El teléfono aceptó el código…` | WhatsApp recibió el código y el teléfono lo validó; falta terminar el emparejamiento. |
| `[pairing] Dispositivo vinculado…` | Vinculación completada (`isNewLogin`). |
| `[pairing] No se pudo pedir el código: …` | Se agotaron los reintentos; revisa la conexión. |
| `[pairing] WhatsApp rechazó reutilizar el código; se generará uno nuevo.` | Normal tras un rechazo; usa el código nuevo. |

API de `src/core/library/pairing.js`: `isValidPin`, `formatPin`, `resetPinMemory`, `isPaired(creds)`, `requestPin({ sock, phone, code, retryDelays, log, wait, stop })`, `createPinFlow({ sock, creds, phone, customCode, emit, log, fallbackMs, retryDelays, wait })`.

## Vincular como Android (`config.platform`) ✅

```js
global.config = { platform: 'android' /* 'default' o 'android' */, … }
```

Con `platform: 'android'`, `waClient.js` usa `browser = ['Android', 'Chrome', '14.0.0']`. Baileys 7.x no admite esto de fábrica, así que `npm install` ejecuta `scripts/patch-baileys.mjs` (script `postinstall`), que parchea `lib/Utils/validate-connection.js` de Baileys:

- Es **idempotente** (se puede repetir) y deja una copia `.orig`.
- Si Baileys cambió y no encuentra los fragmentos esperados, **avisa y no modifica nada**.
- Busca Baileys tanto en el proyecto como dentro de `baileys-ipc`.

⚠️ Si borras `node_modules` o actualizas Baileys, vuelve a ejecutar `npm install` (o `node scripts/patch-baileys.mjs`).

## Vincular a distancia / redes lentas

- Fija la versión de Baileys (ver [Configuración](configuration.md#versiones-recomendadas)): una versión nueva publicada justo antes de instalar puede cambiar el emparejamiento.
- Usa el código de 8 dígitos, no el QR: el QR caduca (~160 s en total) y obliga a reiniciar.
- Escribe el código **cuando WhatsApp lo pida**, sin cerrar la pantalla del teléfono; con datos móviles lentos puede tardar.
- Si se queda en "Iniciando sesión…", detén el bot, borra `storage/creds` y repite (ver [Solución de problemas](troubleshooting.md#se-queda-en-iniciando-sesión-o-no-se-pudo-vincular-el-dispositivo)).

## Sub-bots

Los sub-bots se vinculan por separado con `auth: { mode: 'qr' }` o `auth: { mode: 'pairing', phone }`. Ver [Sub-bots](subbots.md).
