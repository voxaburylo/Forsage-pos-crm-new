import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { cardPhotosRoot, readCardPhoto } from './embeddedPhotos'

/**
 * Фото карток товарів на флешці — окремою текою (05.12.2026, слово власника: копія має писатись швидше).
 *
 * Досі всі фото карток (≈68 МБ) щоразу вкладались у знімок бази, і на флешку їхав файл на 96 МБ. Тепер база їде без
 * фото (≈33 МБ), а фото лежать поруч у теці «Фото-карток»: кожне записується один раз, далі дописуються лише нові.
 *
 *  - Назва файлу на флешці — SHA-256 його вмісту + розширення: однакове фото не пишеться двічі, а замінене під тією
 *    самою назвою на ПК — це вже інший файл.
 *  - «список.json» — яке фото якій адресі з бази відповідає (адреса в базі — повний шлях на цьому ПК).
 *    Він переписується останнім, після того як усі нові фото записано й прочитано назад для звірки.
 *  - З теки нічого не видаляється.
 *
 * Відновлення: фото з теки вкладаються в розпаковану копію бази (таблиця backup_assets — той самий вигляд, що мали
 * копії до 05.12.2026), а далі працює штатне «Відновити»: воно кладе фото в теку photos цього ПК і переписує адреси.
 */
export const FLASH_CARD_PHOTOS_DIR = 'Фото-карток'
export const CARD_PHOTOS_LIST = 'список.json'
const PHOTO_FILE = /^[a-f0-9]{64}[.][a-z0-9]{1,5}$/
const SHA256 = /^[a-f0-9]{64}$/

export interface CardPhotosList {
  format: 1
  written_at: string
  photos: Array<{ url: string; file: string; sha256: string; bytes: number }>
  /** Адреси з бази, файлів яких на ПК не знайшлось (картка посилається на видалене фото). */
  missing: Array<{ url: string; error: string }>
}
export interface CardPhotosResult { total: number; copied: number; kept: number; missing: number }

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')

function extension(url: string): string {
  let ext = ''
  try { ext = path.extname(new URL(url).pathname).toLowerCase() } catch { /* без розширення */ }
  return PHOTO_FILE.test('0'.repeat(64) + ext) ? ext : '.jpg'
}

function photoUrls(db: DatabaseSync): string[] {
  return (db.prepare("SELECT DISTINCT photo_url FROM products WHERE photo_url LIKE 'file:%' ORDER BY photo_url").all() as Array<{ photo_url: string }>)
    .map(row => row.photo_url)
}

/**
 * Фото карток, на які посилається знімок бази, → тека на флешці. Пише лише ті, яких там ще немає; кожне записане
 * читає назад і звіряє. Помилка запису (флешку витягли, вона зіпсована) кидається: копія тоді не вважається повною.
 */
export async function mirrorCardPhotos(snapshot: string, dataRoot: string, copyDir: string, now = new Date()): Promise<CardPhotosResult> {
  const probe = new DatabaseSync(snapshot, { readOnly: true })
  let urls: string[]
  try { urls = photoUrls(probe) } finally { probe.close() }
  const dir = path.join(copyDir, FLASH_CARD_PHOTOS_DIR)
  await mkdir(dir, { recursive: true })
  const have = new Set<string>()
  for (const name of await readdir(dir)) {
    // Недописане попередньою спробою — сміття.
    if (name.endsWith('.partial')) await rm(path.join(dir, name), { force: true })
    else have.add(name)
  }
  const root = cardPhotosRoot(dataRoot)
  const list: CardPhotosList = { format: 1, written_at: now.toISOString(), photos: [], missing: [] }
  const result: CardPhotosResult = { total: urls.length, copied: 0, kept: 0, missing: 0 }
  for (const url of urls) {
    const photo = await readCardPhoto(url, root)
    if ('error' in photo) { list.missing.push({ url, error: photo.error }); result.missing++; continue }
    const hash = sha256(photo.bytes), file = hash + extension(url), target = path.join(dir, file)
    // Файл із такою назвою вже лежить і того самого розміру — це те саме фото (назва = контрольна сума вмісту).
    if (have.has(file) && (await stat(target)).size === photo.bytes.length) result.kept++
    else {
      const partial = target + '.partial'
      await writeFile(partial, photo.bytes)
      // Флешка може «прийняти» файл і зіпсувати його: звіряємо те, що реально лежить на носії.
      if (sha256(await readFile(partial)) !== hash) {
        await rm(partial, { force: true })
        throw new Error('Фото картки на носії записалось із помилкою. Перевірте флешку.')
      }
      await rename(partial, target)
      have.add(file)
      result.copied++
    }
    list.photos.push({ url, file, sha256: hash, bytes: photo.bytes.length })
  }
  const listFile = path.join(dir, CARD_PHOTOS_LIST)
  await writeFile(listFile + '.partial', JSON.stringify(list), 'utf8')
  await rename(listFile + '.partial', listFile)
  return result
}

function readList(copyDir: string): CardPhotosList | null {
  const file = path.join(copyDir, FLASH_CARD_PHOTOS_DIR, CARD_PHOTOS_LIST)
  if (!existsSync(file)) return null
  const raw = JSON.parse(readFileSync(file, 'utf8')) as Partial<CardPhotosList>
  if (raw.format !== 1 || !Array.isArray(raw.photos)) throw new Error('Список фото карток на флешці має невідомий вигляд')
  return raw as CardPhotosList
}

export interface AttachedCardPhotos {
  /** Скільки фото вкладено в копію (їх поверне штатне «Відновити»). */
  attached: number
  /** Скільки фото на флешці немає або вони не пройшли звірку: картки лишаться без цих фото. */
  failed: number
  /** Чому фото не повертались узагалі (стара копія з фото всередині, теки на флешці немає, список зіпсований). */
  note: string | null
}

/**
 * Відновлення: фото карток із теки на флешці вкладаються в розпаковану копію бази (dbFile — приватний файл, ще не
 * у списку копій). Кожне фото звіряється з контрольною сумою зі списку; не збіглось — не береться.
 * Копії, записані до 05.12.2026, уже мають фото всередині — їх не чіпаємо.
 */
export async function attachCardPhotosFromFlash(dbFile: string, copyDir: string): Promise<AttachedCardPhotos> {
  const db = new DatabaseSync(dbFile, { timeout: 5_000 })
  try {
    db.exec('PRAGMA journal_mode = DELETE')
    if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='backup_assets'").get()
      && db.prepare('SELECT 1 FROM backup_assets WHERE bytes IS NOT NULL LIMIT 1').get()) {
      return { attached: 0, failed: 0, note: 'фото вже всередині копії' }
    }
    let list: CardPhotosList | null
    try { list = readList(copyDir) } catch (error) { return { attached: 0, failed: 0, note: 'список фото на флешці не читається: ' + (error instanceof Error ? error.message : String(error)).slice(0, 120) } }
    if (!list) return { attached: 0, failed: 0, note: 'теки з фото карток на флешці немає' }
    const wanted = new Set(photoUrls(db))
    const dir = path.join(copyDir, FLASH_CARD_PHOTOS_DIR)
    const result: AttachedCardPhotos = { attached: 0, failed: 0, note: null }
    db.exec('BEGIN; CREATE TABLE IF NOT EXISTS backup_assets(original_url TEXT PRIMARY KEY, sha256 TEXT, bytes BLOB, error TEXT)')
    try {
      const insert = db.prepare('INSERT OR REPLACE INTO backup_assets VALUES(?,?,?,?)')
      for (const entry of list.photos) {
        if (typeof entry?.url !== 'string' || !wanted.has(entry.url)) continue
        wanted.delete(entry.url)
        let bytes: Buffer | null = null
        // Назва файлу береться лише такого вигляду, який програма сама пише: жодних шляхів із чужого списку.
        if (typeof entry.file === 'string' && PHOTO_FILE.test(entry.file) && typeof entry.sha256 === 'string' && SHA256.test(entry.sha256)) {
          try { bytes = await readFile(path.join(dir, entry.file)) } catch { bytes = null }
          if (bytes && sha256(bytes) !== entry.sha256) bytes = null
        }
        if (bytes) { insert.run(entry.url, entry.sha256, bytes, null); result.attached++ }
        else { insert.run(entry.url, null, null, 'Фото на флешці немає або воно пошкоджене'); result.failed++ }
      }
      db.exec('COMMIT')
    } catch (error) { if (db.isTransaction) db.exec('ROLLBACK'); throw error }
    return result
  } finally { db.close() }
}
