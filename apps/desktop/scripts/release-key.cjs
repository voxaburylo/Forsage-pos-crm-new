#!/usr/bin/env node
/**
 * 07.12.2026 (власник: «обновления чтоб прилетали на все ПК через сервер Supabase»).
 * Ключ підпису версій програми, що публікуються в хмару (publish-release.cjs).
 *
 *   node apps/desktop/scripts/release-key.cjs
 *
 * Закритий ключ — лише на головному ПК: %LOCALAPPDATA%\Forsage\keys\release-signing-ed25519.pem. Його НЕ показуємо,
 * НЕ кладемо в репозиторій і в збірку. Скрипт створює ключ, лише якщо його ще немає (наявний ніколи не перезаписує),
 * і друкує ВІДКРИТИЙ ключ — його вписують у apps/desktop/src/updates/releaseKey.ts.
 * Програма приймає з хмари лише версію, підписану цим ключем. Загубили ключ — нові версії доведеться один раз
 * поставити по-старому (з новим відкритим ключем у збірці).
 */
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')

function releaseKeyPath(env = process.env) {
  if (!env.LOCALAPPDATA) throw new Error('Немає LOCALAPPDATA')
  return path.join(env.LOCALAPPDATA, 'Forsage', 'keys', 'release-signing-ed25519.pem')
}

/** Закритий ключ підпису; null — ключа на цьому ПК немає. */
function loadReleasePrivateKey(file = releaseKeyPath()) {
  if (!fs.existsSync(file)) return null
  const key = crypto.createPrivateKey(fs.readFileSync(file, 'utf8'))
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('Ключ підпису має бути Ed25519')
  return key
}

/** Відкритий ключ у тому вигляді, що й у releaseKey.ts (SPKI DER, base64). */
function publicKeyText(privateKey) {
  return crypto.createPublicKey(privateKey).export({ type: 'spki', format: 'der' }).toString('base64')
}

module.exports = { releaseKeyPath, loadReleasePrivateKey, publicKeyText }

if (require.main === module) {
  const file = releaseKeyPath()
  let key = loadReleasePrivateKey(file)
  if (!key) {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    const pair = crypto.generateKeyPairSync('ed25519')
    // Виключне створення: якщо файл раптом зʼявився паралельно — помилка, а не перезапис.
    fs.writeFileSync(file, pair.privateKey.export({ type: 'pkcs8', format: 'pem' }), { flag: 'wx', mode: 0o600 })
    key = loadReleasePrivateKey(file)
    console.log('Створено ключ підпису:', file)
  } else {
    console.log('Ключ підпису вже є:', file)
  }
  console.log('Відкритий ключ (для releaseKey.ts):', publicKeyText(key))
}
