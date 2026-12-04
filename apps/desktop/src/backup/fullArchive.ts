import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { copyFile, mkdir, readdir, rename, stat } from 'node:fs/promises'
import path from 'node:path'
import { backup, DatabaseSync } from 'node:sqlite'
import { pipeline } from 'node:stream/promises'
import { createGunzip } from 'node:zlib'
import { SUPPLIER_PHOTO_CACHE } from '../supplierCopy/photoMirror'
import { PRICE_COPY_FILE } from '../supplierCopy/priceCopyStore'
import { runExportWorker } from './exportWorkerHost'
import { gzipVerified } from './externalBackup'

/**
 * Повний архів на флешку (04.12.2026, слово власника: «вся база зі всіма прайсами, фото, картками клієнтів,
 * знижками і взагалі вся важлива інформація, навіть опис до товарів — резервна копія на флешку»).
 *
 * На флешці в теці «Forsage-копії» лежить:
 *  1. Forsage-<дата>.db.gz — знімок бази каси (товари з описами, цінами, крос-номерами; клієнти зі знижками, бонусами,
 *     авто; продажі, замовлення, накладні, працівники, налаштування) і ВСЕРЕДИНІ нього — фото карток товарів
 *     (таблиця backup_assets; штатне «Відновити» повертає їх у теку photos).
 *  2. Прайси-постачальників.db.gz — копія прайсів (cache/supplier-prices.db).
 *  3. Фото-постачальників\ — фото товарів постачальників (cache/supplier-photos), файл до файлу.
 *  4. Товари_….xlsx і Клієнти_….xlsx — для перегляду на будь-якому комп'ютері.
 * Робоча база й робочі файли лише читаються; усе тимчасове — у cache/flash-work.
 */
export const FLASH_PRICES_FILE = 'Прайси-постачальників.db.gz'
export const FLASH_PHOTOS_DIR = 'Фото-постачальників'
export const FLASH_README_FILE = 'ЩО ТУТ ЛЕЖИТЬ.txt'
export const FLASH_WORK_DIR = path.join('cache', 'flash-work')
/** Фото постачальників на головному ПК (їх завантажує supplierCopy/photoMirror.ts). */
export const SUPPLIER_PHOTOS_DIR = SUPPLIER_PHOTO_CACHE
/** Закриваючи касу, прайси переписуємо, лише якщо на флешці вони старші за це (прайси оновлюються раз на 3 години). */
export const PRICES_FRESH_MS = 3 * 60 * 60_000
/** Закриваючи касу, на фото постачальників даємо не більше цього; решту допише фонова звірка. */
export const QUICK_PHOTOS_MS = 15_000
const RESTORE_SUFFIX = '.restore'

const removeQuietly = (file: string) => { try { rmSync(file, { force: true }) } catch { /* тимчасовий файл лишиться до наступного разу */ } }
const workDir = (dataRoot: string) => { const dir = path.join(dataRoot, FLASH_WORK_DIR); mkdirSync(dir, { recursive: true }); return dir }

/** Фото карток усередину знімка — в окремому потоці (68 МБ фото не мають зупиняти вікно каси). */
export const embedInWorker = (snapshot: string, dataRoot: string) =>
  runExportWorker({ snapshot, dataRoot, embedOnly: true }, 180_000, 'Перевищено час пакування фото карток', 'Пакування фото карток перервано')

/**
 * Приватний знімок для флешки: копія перевіреної копії бази + фото карток усередині.
 * Саму перевірену копію (вона лежить у backups) не змінюємо. Фото не вклались — на флешку йде база без фото,
 * а причина потрапляє в журнал проблем: копія бази важливіша.
 */
export async function prepareFullSnapshot(source: string, dataRoot: string,
  embed: (snapshot: string, dataRoot: string) => Promise<unknown> = embedInWorker,
  onError?: (error: unknown) => void): Promise<{ file: string; cleanup: () => void }> {
  const work = workDir(dataRoot)
  // Залишки перерваної спроби (вимкнули ПК): одночасно йде лише одна копія, тож усе тут — сміття.
  for (const name of readdirSync(work)) removeQuietly(path.join(work, name))
  const file = path.join(work, 'snapshot-' + randomUUID().slice(0, 8) + '.db')
  await copyFile(source, file)
  try { await embed(file, dataRoot) } catch (error) {
    onError?.(new Error('Фото карток не потрапили в копію на флешку: ' + (error instanceof Error ? error.message : String(error))))
    await copyFile(source, file)
  }
  return { file, cleanup: () => { for (const suffix of ['', '-journal', '-wal', '-shm']) removeQuietly(file + suffix) } }
}

/** Копія прайсів → флешка. null — копії прайсів на цьому ПК ще немає (або вона порожня). */
export async function copyPricesToFlash(dataRoot: string, copyDir: string): Promise<{ rows: number; bytes: number } | null> {
  const sourceFile = path.join(dataRoot, PRICE_COPY_FILE)
  if (!existsSync(sourceFile)) return null
  const temp = path.join(workDir(dataRoot), 'prices-' + randomUUID().slice(0, 8) + '.db')
  try {
    // Файл прайсів у цей час може дописувати фонове завантаження — беремо цілісний знімок, а не сам файл.
    const source = new DatabaseSync(sourceFile, { readOnly: true, timeout: 5000 })
    try { await backup(source, temp, { rate: 256 }) } finally { source.close() }
    const probe = new DatabaseSync(temp)
    let rows = 0
    try {
      probe.exec('PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode = DELETE;')
      rows = Number((probe.prepare('SELECT COUNT(*) AS n FROM offers').get() as { n: number }).n)
    } finally { probe.close() }
    if (rows === 0) return null
    const target = path.join(copyDir, FLASH_PRICES_FILE)
    await gzipVerified(temp, target)
    return { rows, bytes: statSync(target).size }
  } finally { for (const suffix of ['', '-journal', '-wal', '-shm']) removeQuietly(temp + suffix) }
}

export interface MirrorResult { copied: number; left: number; total: number }

/**
 * Фото з однієї теки в іншу: лише ті, яких там ще немає (за назвою). Нічого не видаляє й не переписує.
 * deadline — до якого часу працювати (закриття каси): решта лишається на наступний раз (left).
 */
export async function mirrorPhotos(from: string, to: string, options: { deadline?: number; now?: () => number } = {}): Promise<MirrorResult> {
  const result: MirrorResult = { copied: 0, left: 0, total: 0 }
  if (!existsSync(from)) return result
  const now = options.now ?? Date.now
  for (const group of await readdir(from, { withFileTypes: true })) {
    if (!group.isDirectory()) continue
    const source = path.join(from, group.name), target = path.join(to, group.name)
    const have = new Set(existsSync(target) ? await readdir(target) : [])
    let made = have.size > 0
    for (const name of await readdir(source)) {
      if (name.endsWith('.partial')) continue
      result.total++
      if (have.has(name)) continue
      if (options.deadline !== undefined && now() >= options.deadline) { result.left++; continue }
      if (!made) { await mkdir(target, { recursive: true }); made = true }
      const partial = path.join(target, name + '.partial')
      await copyFile(path.join(source, name), partial)
      // Флешка може «прийняти» файл і обрізати його: звіряємо розмір записаного.
      if ((await stat(partial)).size !== (await stat(path.join(source, name))).size) { removeQuietly(partial); throw new Error('Фото на носії записалось не повністю. Перевірте флешку.') }
      await rename(partial, path.join(target, name))
      result.copied++
    }
  }
  return result
}

const stamp = (now: Date) => new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 16).replace('T', ' ')

/** Пояснення на самій флешці: що лежить і як відновити. */
export function writeFlashReadme(copyDir: string, info: { prices: boolean; photos: number }, now = new Date()): void {
  const lines = [
    'ФОРСАЖ — резервна копія. Записано ' + stamp(now) + '.',
    '',
    'Що тут лежить:',
    ' - Forsage-….db.gz — уся база каси: товари з описами, цінами й крос-номерами, клієнти зі знижками, бонусами',
    '   й авто, продажі, замовлення, накладні, працівники, налаштування. Фото карток товарів — усередині цього файлу.',
    info.prices ? ' - ' + FLASH_PRICES_FILE + ' — копія прайсів постачальників (ціни й залишки на час запису).'
      : ' - Прайсів постачальників у цій копії немає: на цьому ПК їх ще не завантажено.',
    info.photos > 0 ? ' - ' + FLASH_PHOTOS_DIR + ' — фото товарів постачальників (' + info.photos + ' шт.).'
      : ' - Фото постачальників у цій копії немає: на цьому ПК їх ще не завантажено.',
    ' - Товари_….xlsx і Клієнти_….xlsx — ті самі списки для перегляду в Excel на будь-якому комп\'ютері.',
    ' - Файли .sha256 — контрольні суми: програма звіряє їх перед відновленням.',
    '',
    'Нова копія записується щоразу, коли закривають касу; попередня видаляється після перевірки нової.',
    '',
    'Як відновити: у програмі Форсаж — Налаштування → вкладка «ПК» → «Копії на флешку» → «Вибрати флешку…»,',
    'далі «Відновити» біля копії. Прайси й фото постачальників повертаються разом із базою.',
    '',
    'Копія не зашифрована: зберігайте флешку як ключі від каси.',
  ]
  const target = path.join(copyDir, FLASH_README_FILE)
  writeFileSync(target + '.partial', lines.join('\r\n') + '\r\n', 'utf8')
  renameSync(target + '.partial', target)
}

function countPhotos(dir: string): number {
  if (!existsSync(dir)) return 0
  let total = 0
  for (const group of readdirSync(dir, { withFileTypes: true })) if (group.isDirectory()) total += readdirSync(path.join(dir, group.name)).filter(name => !name.endsWith('.partial')).length
  return total
}

function pricesFreshOnFlash(copyDir: string, now: number): boolean {
  try { return now - statSync(path.join(copyDir, FLASH_PRICES_FILE)).mtimeMs < PRICES_FRESH_MS } catch { return false }
}

/** Що кладеться поруч із копією бази. quick — касу закривають: прайси лише якщо застаріли, фото — не довше 15 с. */
export function flashExtras(dataRoot: string, onEvent?: (event: string, details: Record<string, unknown>) => void) {
  return async (copyDir: string, mode: { quick: boolean; skipPhotos?: boolean }): Promise<void> => {
    const hadPrices = existsSync(path.join(copyDir, FLASH_PRICES_FILE))
    const prices = mode.quick && pricesFreshOnFlash(copyDir, Date.now()) ? null : await copyPricesToFlash(dataRoot, copyDir)
    const local = path.join(dataRoot, SUPPLIER_PHOTOS_DIR), flash = path.join(copyDir, FLASH_PHOTOS_DIR)
    const photos = mode.skipPhotos ? { copied: 0, left: 0, total: countPhotos(flash) }
      : await mirrorPhotos(local, flash, mode.quick ? { deadline: Date.now() + QUICK_PHOTOS_MS } : {})
    writeFlashReadme(copyDir, { prices: prices !== null || hadPrices, photos: photos.total - photos.left })
    onEvent?.('flash-extras-done', { prices_rows: prices?.rows ?? null, photos_copied: photos.copied, photos_left: photos.left, quick: mode.quick })
  }
}

/**
 * Фонова звірка фото (раз на годину, коли флешка вставлена): чого бракує на флешці — дописати; чого бракує на ПК,
 * а на флешці є (новий комп'ютер після відновлення) — повернути. Нічого не видаляє.
 */
export async function syncSupplierPhotos(dataRoot: string, copyDir: string): Promise<{ toFlash: MirrorResult; toPc: MirrorResult }> {
  const local = path.join(dataRoot, SUPPLIER_PHOTOS_DIR), flash = path.join(copyDir, FLASH_PHOTOS_DIR)
  const toFlash = await mirrorPhotos(local, flash)
  const toPc = await mirrorPhotos(flash, local)
  return { toFlash, toPc }
}

/**
 * Відновлення з флешки: прайси кладемо поруч із робочим файлом як «…db.restore» — робочий файл у цей час відкритий.
 * Програма після відновлення бази перезапускається й на старті бере цей файл, якщо своєї копії прайсів у неї немає
 * (supplierCopy/priceCopyRestore.ts). false — прайсів на флешці немає або вони не пройшли звірку.
 */
export async function stagePricesFromFlash(copyDir: string, dataRoot: string): Promise<boolean> {
  const source = path.join(copyDir, FLASH_PRICES_FILE)
  if (!existsSync(source)) return false
  let expected: string | null = null
  try { expected = /^([a-f0-9]{64})\b/.exec(readFileSync(source + '.sha256', 'utf8'))?.[1] ?? null } catch { /* без контрольної суми не беремо */ }
  if (!expected) return false
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(source)) hash.update(chunk as Buffer)
  if (hash.digest('hex') !== expected) return false
  const target = path.join(dataRoot, PRICE_COPY_FILE) + RESTORE_SUFFIX
  mkdirSync(path.dirname(target), { recursive: true })
  removeQuietly(target + '.partial')
  try {
    await pipeline(createReadStream(source), createGunzip(), createWriteStream(target + '.partial', { flags: 'wx' }))
    const probe = new DatabaseSync(target + '.partial', { readOnly: true })
    try { if (Number((probe.prepare('SELECT COUNT(*) AS n FROM offers').get() as { n: number }).n) === 0) return false } finally { probe.close() }
    renameSync(target + '.partial', target)
    return true
  } catch { return false } finally { removeQuietly(target + '.partial') }
}
