import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  CARD_PHOTOS_LIST, FLASH_CARD_PHOTOS_DIR, attachCardPhotosFromFlash, mirrorCardPhotos, type CardPhotosList,
} from '../src/backup/cardPhotosFolder'
import { FINGERPRINT_IGNORED_META_KEYS, dataFingerprint } from '../src/backup/dataFingerprint'
import { embedBackupPhotos } from '../src/backup/embeddedPhotos'
import {
  EXTERNAL_FOLDER_NAME, EXTERNAL_INTERVAL_MS, ExternalBackupService, importExternalCopy, listExternalCopies, readExternalConfig,
  setExternalFolder, writeExternalConfig, type FlashArchiveParts,
} from '../src/backup/externalBackup'
import { archiveOnTillClose } from '../src/backup/tillCloseArchive'
import { LocalDatabase } from '../src/db/localDatabase'
import { safeDiagnosticDetails } from '../src/diagnostics/blackBoxData'
import { LocalCatalogRepository } from '../src/repositories/catalogRepository'

/**
 * 05.12.2026, слово власника: «часто виходжу й заходжу в програму… щоразу чекати копію — довго», «може, зробити,
 * щоб копія була стиснутою — так швидше копіюватиметься» → фото карток окремою текою на флешці (база їде без них)
 * і пропуск копії, коли в базі нічого не змінилось.
 */
const sha = (bytes: string | Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const PRODUCT = '00000000-0000-4000-8000-000000000166'

describe('a flash copy is not rewritten when nothing changed in the base', () => {
  let root: string, dataRoot: string, usb: string, source: string, backups: number, print: string
  const database = { listBackups: () => [], backupNow: async () => { backups++; return source } }
  const events: string[] = []
  const service = (parts: FlashArchiveParts = {}, errors: unknown[] = []) => new ExternalBackupService(dataRoot, database, error => errors.push(error),
    async () => null, { fingerprint: async () => print, onEvent: event => events.push(event), ...parts })
  const flashFiles = () => readdirSync(path.join(usb, EXTERNAL_FOLDER_NAME)).filter(name => name.endsWith('.db.gz'))
  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'forsage-flash-fast-'))
    dataRoot = path.join(root, 'Forsage'); usb = path.join(root, 'usb'); backups = 0; print = 'a'.repeat(64); events.length = 0
    mkdirSync(path.join(dataRoot, 'backups'), { recursive: true }); mkdirSync(usb)
    source = path.join(dataRoot, 'backups', 'Forsage-2026-12-05_10-00-00-000-abcdef12.db')
    writeFileSync(source, Buffer.alloc(90_000, 'forsage-database-page s '))
    setExternalFolder(dataRoot, usb)
  })
  afterEach(() => { if (path.basename(root).startsWith('forsage-flash-fast-')) rmSync(root, { recursive: true, force: true }) })

  it('opened and closed the till without doing anything: the same copy stays, nothing is written', async () => {
    const flash = service()
    const first = await flash.runNow({ fresh: true })
    expect(first.unchanged).toBeUndefined()
    expect(readExternalConfig(dataRoot).current).toEqual({ file: first.fileName, sha256: first.sha256, bytes: first.sizeBytes, fingerprint: print })
    const written = statSync(path.join(usb, EXTERNAL_FOLDER_NAME, first.fileName)).mtimeMs
    const lastCopyAt = readExternalConfig(dataRoot).last_copy_at

    expect(await flash.tillClosed(10_000)).toBe('unchanged')
    expect(backups).toBe(2)
    expect(flashFiles()).toEqual([first.fileName])
    expect(statSync(path.join(usb, EXTERNAL_FOLDER_NAME, first.fileName)).mtimeMs).toBe(written)
    // Черга «потрібна свіжа копія» знята, а час останньої копії лишився часом справжнього запису.
    expect(readExternalConfig(dataRoot)).toMatchObject({ pending_since: null, last_error: null, last_copy_at: lastCopyAt })
    expect(events).toEqual(['flash-copy-done', 'flash-copy-unchanged'])
  })

  it('any change in the base, a missing or replaced file on the flash, or the owner\'s button — the copy is written', async () => {
    const flash = service()
    const first = await flash.runNow({ fresh: true })

    // У базі щось змінилось — інший відбиток.
    print = 'b'.repeat(64)
    expect(await flash.tillClosed(10_000)).toBe('done')
    const second = listExternalCopies(usb)[0]
    expect(second.fileName).not.toBe(first.fileName)
    expect(flashFiles()).toEqual([second.fileName])

    // Кнопка «Записати копію зараз» і вибір флешки пишуть завжди.
    const forced = await flash.runNow({ fresh: true, force: true })
    expect(forced.unchanged).toBeUndefined()
    expect(forced.fileName).not.toBe(second.fileName)

    // Копію з флешки стерли (або це інша флешка з тією самою текою) — пишемо.
    rmSync(path.join(usb, EXTERNAL_FOLDER_NAME, forced.fileName))
    expect((await flash.runNow({ fresh: true })).unchanged).toBeUndefined()
    // Файл на місці, але не той (інший розмір чи контрольна сума поруч) — пишемо.
    const fourth = listExternalCopies(usb)[0]
    writeFileSync(path.join(usb, EXTERNAL_FOLDER_NAME, fourth.fileName + '.sha256'), 'f'.repeat(64) + '  ' + fourth.fileName + '\n')
    expect((await flash.runNow({ fresh: true })).unchanged).toBeUndefined()
    expect(flashFiles()).toHaveLength(1)
  })

  it('once a day the copy is rewritten and read back even without changes; a broken fingerprint never blocks the copy', async () => {
    const flash = service()
    const first = await flash.runNow({ fresh: true })
    writeExternalConfig(dataRoot, { ...readExternalConfig(dataRoot), last_copy_at: new Date(Date.now() - EXTERNAL_INTERVAL_MS - 60_000).toISOString() })
    const daily = await flash.runIfDue()
    expect(daily).not.toBeNull()
    expect(daily!.unchanged).toBeUndefined()
    expect(daily!.fileName).not.toBe(first.fileName)
    // Годинник ПК перевели назад (остання копія «в майбутньому») — теж пишемо.
    writeExternalConfig(dataRoot, { ...readExternalConfig(dataRoot), last_copy_at: new Date(Date.now() + 3 * 60 * 60_000).toISOString() })
    expect((await flash.runNow({ fresh: true })).unchanged).toBeUndefined()

    // Відбиток не порахувався — копія пишеться, як раніше; у налаштуваннях вона «невідома», помилок власнику немає.
    const errors: unknown[] = []
    const blind = service({ fingerprint: async () => { throw new Error('потік не відповів') } }, errors)
    expect((await blind.runNow({ fresh: true })).unchanged).toBeUndefined()
    expect(readExternalConfig(dataRoot).current).toBeNull()
    expect(errors).toEqual([])
    expect(events).toContain('flash-fingerprint-failed')
    // Після «невідомої» копії наступна теж пишеться, навіть із тим самим відбитком.
    expect((await flash.runNow({ fresh: true })).unchanged).toBeUndefined()
    expect((await flash.runNow({ fresh: true })).unchanged).toBe(true)
  })

  it('a failed attempt followed by an unchanged base clears the queue; another flash drive always gets a full copy', async () => {
    const flash = service()
    const first = await flash.runNow({ fresh: true })
    // Закрили касу, а копію зняти не вдалося — черга лишається.
    const broken = new ExternalBackupService(dataRoot, { listBackups: () => [], backupNow: async () => { throw new Error('диск зайнятий') } }, () => undefined, async () => null)
    expect(await broken.tillClosed(10_000)).toBe('failed')
    expect(readExternalConfig(dataRoot).pending_since).not.toBeNull()
    expect(await flash.runIfDue()).toMatchObject({ fileName: first.fileName, unchanged: true })
    expect(readExternalConfig(dataRoot)).toMatchObject({ pending_since: null, last_error: null })

    const other = path.join(root, 'usb-2'); mkdirSync(other)
    expect(setExternalFolder(dataRoot, other).current).toBeNull()
    expect((await flash.runNow({ fresh: true })).unchanged).toBeUndefined()
    expect(listExternalCopies(other)).toHaveLength(1)
  })

  it('tells the person closing the till that nothing had to be written', async () => {
    const log: string[] = []
    const notice = { progress: (_fraction: number, text: string) => { log.push(text) }, close: () => { log.push('closed') } }
    const waits: number[] = []
    expect(await archiveOnTillClose({ service: { tillClosed: async (_cap, onStart) => { onStart?.(); return 'unchanged' } },
      openNotice: async () => notice, wait: async ms => { waits.push(ms) } })).toBe('unchanged')
    expect(log).toEqual(['перевіряю й записую, не виймайте флешку', 'змін немає — копія на флешці вже свіжа', 'closed'])
    expect(waits[0]).toBeLessThan(1_000)
  })
})

describe('the data fingerprint of a base snapshot', () => {
  let root: string, dataRoot: string
  beforeEach(() => { root = mkdtempSync(path.join(tmpdir(), 'forsage-flash-fast-')); dataRoot = path.join(root, 'Forsage'); mkdirSync(dataRoot, { recursive: true }) })
  afterEach(() => { if (path.basename(root).startsWith('forsage-flash-fast-')) rmSync(root, { recursive: true, force: true }) })
  const edited = (snapshot: string, name: string, sql: string, ...params: Array<string | number>) => {
    const file = path.join(root, name)
    copyFileSync(snapshot, file)
    const db = new DatabaseSync(file)
    try { db.prepare(sql).run(...params) } finally { db.close() }
    return file
  }

  it('is the same after «opened and closed», and different after any real change', async () => {
    const db = new LocalDatabase(dataRoot)
    let snapshot: string
    try {
      new LocalCatalogRepository(db).saveProduct({ id: PRODUCT, sku: 'W712/75', name: 'Фільтр масляний Mann W712/75 s', unit: 'шт',
        qty_on_hand: 11, purchase_price: 18000, retail_price: 26000 })
      snapshot = await db.backupNow()
    } finally { db.close() }
    const base = dataFingerprint(snapshot)
    expect(base).toMatch(/^[a-f0-9]{64}$/)
    expect(dataFingerprint(snapshot)).toBe(base)
    expect(FINGERPRINT_IGNORED_META_KEYS).toEqual(['clean_close', 'windows_day_access', 'windows_day_pin_roster'])

    // Те, що програма переписує при кожному відкритті й закритті (перевірено на копії робочої бази), — не зміна.
    let quiet = snapshot
    for (const key of FINGERPRINT_IGNORED_META_KEYS) {
      quiet = edited(quiet, 'quiet-' + key + '.db', 'INSERT OR REPLACE INTO app_meta(key, value_json, updated_at) VALUES(?, ?, ?)', key, '"нове значення s"', '2026-12-05T08:27:20.497Z')
    }
    expect(dataFingerprint(quiet)).toBe(base)

    // Будь-що інше — зміна: ціна, залишок, назва, налаштування, закупка.
    const changes: Array<[string, ...Array<string | number>]> = [
      ['UPDATE products SET retail_price = retail_price + 100 WHERE id = ?', PRODUCT],
      ['UPDATE products SET qty_on_hand = 10 WHERE id = ?', PRODUCT],
      ['UPDATE products SET name = ? WHERE id = ?', 'Фільтр масляний Mann W712/75', PRODUCT],
      ['INSERT OR REPLACE INTO app_meta(key, value_json, updated_at) VALUES(?, ?, ?)', 'shop_settings', '{"sale_without_stock":true}', '2026-12-05T08:27:20.497Z'],
      ['UPDATE products SET purchase_price = 17000 WHERE id = ?', PRODUCT],
    ]
    const seen = new Set([base])
    changes.forEach(([sql, ...params], index) => {
      const changed = dataFingerprint(edited(snapshot, 'changed-' + index + '.db', sql, ...params))
      expect(seen.has(changed)).toBe(false)
      seen.add(changed)
    })
    // Зміна схеми — теж зміна.
    expect(dataFingerprint(edited(snapshot, 'schema.db', 'CREATE TABLE extra_s(id TEXT)'))).not.toBe(base)
  })
})

describe('card photos lie on the flash drive as a folder, written once', () => {
  let root: string, dataRoot: string, copyDir: string, db: LocalDatabase
  const photoPath = (name: string) => path.join(dataRoot, 'photos', PRODUCT, name)
  const addProduct = (id: string, sku: string, photo: string | null) => new LocalCatalogRepository(db).saveProduct({ id, sku, name: 'Фільтр s ' + sku, unit: 'шт',
    qty_on_hand: 1, purchase_price: 100, retail_price: 200, photo_url: photo ? pathToFileURL(photo).href : null })
  const list = () => JSON.parse(readFileSync(path.join(copyDir, FLASH_CARD_PHOTOS_DIR, CARD_PHOTOS_LIST), 'utf8')) as CardPhotosList
  const photoFiles = () => readdirSync(path.join(copyDir, FLASH_CARD_PHOTOS_DIR)).filter(name => name !== CARD_PHOTOS_LIST).sort()
  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'forsage-flash-fast-'))
    dataRoot = path.join(root, 'Forsage'); copyDir = path.join(root, 'usb', EXTERNAL_FOLDER_NAME)
    mkdirSync(path.join(dataRoot, 'photos', PRODUCT), { recursive: true }); mkdirSync(copyDir, { recursive: true })
    db = new LocalDatabase(dataRoot)
  })
  afterEach(() => { db.close(); if (path.basename(root).startsWith('forsage-flash-fast-')) rmSync(root, { recursive: true, force: true }) })

  it('writes only new photos, names them by content, records missing ones and never deletes', async () => {
    writeFileSync(photoPath('a.jpg'), 'photo a s'); writeFileSync(photoPath('b.PNG'), 'photo b s')
    addProduct(PRODUCT, 'A1', photoPath('a.jpg'))
    addProduct('00000000-0000-4000-8000-000000000167', 'B1', photoPath('b.PNG'))
    // Дві картки з тим самим фото, картка з фото, якого вже немає, і картка з фото в інтернеті.
    addProduct('00000000-0000-4000-8000-000000000168', 'A2', photoPath('a.jpg'))
    addProduct('00000000-0000-4000-8000-000000000169', 'C1', photoPath('gone.jpg'))
    new LocalCatalogRepository(db).saveProduct({ id: '00000000-0000-4000-8000-000000000170', sku: 'D1', name: 'Фільтр s D1', unit: 'шт',
      qty_on_hand: 1, purchase_price: 100, retail_price: 200, photo_url: 'https://example.com/d1.jpg' })
    const first = await db.backupNow()
    expect(await mirrorCardPhotos(first, dataRoot, copyDir)).toEqual({ total: 3, copied: 2, kept: 0, missing: 1 })
    expect(photoFiles()).toEqual([sha('photo a s') + '.jpg', sha('photo b s') + '.png'].sort())
    expect(list().photos.map(photo => photo.file).sort()).toEqual(photoFiles())
    expect(list().missing).toEqual([{ url: pathToFileURL(photoPath('gone.jpg')).href, error: 'Файл фото відсутній або недоступний' }])
    expect(readFileSync(path.join(copyDir, FLASH_CARD_PHOTOS_DIR, sha('photo a s') + '.jpg'), 'utf8')).toBe('photo a s')

    // Друга копія: нічого нового — нічого не пишеться.
    const stamp = statSync(path.join(copyDir, FLASH_CARD_PHOTOS_DIR, sha('photo a s') + '.jpg')).mtimeMs
    expect(await mirrorCardPhotos(first, dataRoot, copyDir)).toEqual({ total: 3, copied: 0, kept: 2, missing: 1 })
    expect(statSync(path.join(copyDir, FLASH_CARD_PHOTOS_DIR, sha('photo a s') + '.jpg')).mtimeMs).toBe(stamp)

    // Фото замінили під тією самою назвою і додали нове: пишуться лише вони; старе з флешки не зникає.
    writeFileSync(photoPath('a.jpg'), 'photo a, replaced s'); writeFileSync(photoPath('gone.jpg'), 'photo c s')
    const second = await db.backupNow()
    expect(await mirrorCardPhotos(second, dataRoot, copyDir)).toEqual({ total: 3, copied: 2, kept: 1, missing: 0 })
    expect(photoFiles()).toHaveLength(4)
    expect(list().photos.find(photo => photo.url === pathToFileURL(photoPath('a.jpg')).href)!.sha256).toBe(sha('photo a, replaced s'))
    expect(readdirSync(path.join(copyDir, FLASH_CARD_PHOTOS_DIR)).some(name => name.endsWith('.partial'))).toBe(false)

    // Зіпсований на флешці файл (не той розмір) переписується; недописаний файл попередньої спроби прибирається.
    writeFileSync(path.join(copyDir, FLASH_CARD_PHOTOS_DIR, sha('photo b s') + '.png'), 'x')
    writeFileSync(path.join(copyDir, FLASH_CARD_PHOTOS_DIR, 'half.jpg.partial'), 'half')
    expect(await mirrorCardPhotos(second, dataRoot, copyDir)).toMatchObject({ copied: 1, kept: 2 })
    expect(readFileSync(path.join(copyDir, FLASH_CARD_PHOTOS_DIR, sha('photo b s') + '.png'), 'utf8')).toBe('photo b s')
    expect(existsSync(path.join(copyDir, FLASH_CARD_PHOTOS_DIR, 'half.jpg.partial'))).toBe(false)
  })

  it('restores only verified photos from the folder; a damaged photo does not stop the restore of the base', async () => {
    writeFileSync(photoPath('a.jpg'), 'photo a s'); writeFileSync(photoPath('b.jpg'), 'photo b s')
    addProduct(PRODUCT, 'A1', photoPath('a.jpg'))
    addProduct('00000000-0000-4000-8000-000000000167', 'B1', photoPath('b.jpg'))
    const snapshot = await db.backupNow()
    await mirrorCardPhotos(snapshot, dataRoot, copyDir)
    // Фото «b» на флешці зіпсувалось; у список хтось дописав чужий шлях.
    writeFileSync(path.join(copyDir, FLASH_CARD_PHOTOS_DIR, sha('photo b s') + '.jpg'), 'photo b S')
    const tampered = list()
    tampered.photos.push({ url: 'file:///C:/Windows/system.ini', file: '../../secret.txt', sha256: sha('x'), bytes: 1 })
    writeFileSync(path.join(copyDir, FLASH_CARD_PHOTOS_DIR, CARD_PHOTOS_LIST), JSON.stringify(tampered))

    const imported = path.join(root, 'imported.db')
    copyFileSync(snapshot, imported)
    expect(await attachCardPhotosFromFlash(imported, copyDir)).toEqual({ attached: 1, failed: 1, note: null })
    LocalDatabase.assertBackupIsUsable(imported)
    expect(readdirSync(root).filter(name => name.startsWith('imported.db'))).toEqual(['imported.db'])

    const target = path.join(root, 'new-pc')
    mkdirSync(path.join(target, 'data'), { recursive: true })
    copyFileSync(imported, path.join(target, 'data', 'forsage.db'))
    const restored = new LocalDatabase(target)
    try {
      const catalog = new LocalCatalogRepository(restored)
      const a = catalog.findById(PRODUCT)! as unknown as { photo_url: string }
      expect(fileURLToPath(a.photo_url).startsWith(path.join(target, 'photos'))).toBe(true)
      expect(readFileSync(fileURLToPath(a.photo_url), 'utf8')).toBe('photo a s')
      // Картка з пошкодженим фото лишається з попередньою адресою — без підміни чужим файлом.
      const b = catalog.findById('00000000-0000-4000-8000-000000000167')! as unknown as { photo_url: string }
      expect(b.photo_url).toBe(pathToFileURL(photoPath('b.jpg')).href)
    } finally { restored.close() }
  })

  it('leaves alone a copy written before 05.12.2026 (photos inside) and a flash drive without the photo folder', async () => {
    writeFileSync(photoPath('a.jpg'), 'photo a s')
    addProduct(PRODUCT, 'A1', photoPath('a.jpg'))
    const snapshot = await db.backupNow()
    const plain = path.join(root, 'plain.db')
    copyFileSync(snapshot, plain)
    expect(await attachCardPhotosFromFlash(plain, copyDir)).toEqual({ attached: 0, failed: 0, note: 'теки з фото карток на флешці немає' })

    const old = path.join(root, 'old.db')
    copyFileSync(snapshot, old)
    await embedBackupPhotos(old, dataRoot)
    await mirrorCardPhotos(snapshot, dataRoot, copyDir)
    const before = sha(readFileSync(old))
    expect(await attachCardPhotosFromFlash(old, copyDir)).toMatchObject({ attached: 0, note: 'фото вже всередині копії' })
    const probe = new DatabaseSync(old, { readOnly: true })
    try { expect(probe.prepare('SELECT COUNT(*) AS n FROM backup_assets WHERE bytes IS NOT NULL').get()).toEqual({ n: 1 }) } finally { probe.close() }
    expect(before).toHaveLength(64)

    // Список на флешці не читається — базу все одно можна відновити, причина названа.
    writeFileSync(path.join(copyDir, FLASH_CARD_PHOTOS_DIR, CARD_PHOTOS_LIST), '{ broken s')
    const third = path.join(root, 'third.db')
    copyFileSync(snapshot, third)
    expect((await attachCardPhotosFromFlash(third, copyDir)).note).toContain('список фото на флешці не читається')
    LocalDatabase.assertBackupIsUsable(third)
  })

  it('goes through the whole path of the till: copy → flash → «Відновити» on another PC', async () => {
    writeFileSync(photoPath('a.jpg'), 'photo a s')
    addProduct(PRODUCT, 'A1', photoPath('a.jpg'))
    const usb = path.dirname(copyDir)
    setExternalFolder(dataRoot, usb)
    const errors: unknown[] = []
    const flash = new ExternalBackupService(dataRoot, db, error => errors.push(error), async () => null,
      { fingerprint: async snapshot => dataFingerprint(snapshot), cardPhotos: (snapshot, dir) => mirrorCardPhotos(snapshot, dataRoot, dir) })
    const copy = await flash.runNow({ fresh: true })
    // Те саме ще раз (касу відкрили й закрили) — справжній відбиток справжньої бази збігається.
    expect(await flash.tillClosed(20_000)).toBe('unchanged')
    // Змінили ціну в картці — копія пишеться.
    new LocalCatalogRepository(db).saveProduct({ id: PRODUCT, sku: 'A1', name: 'Фільтр s A1', unit: 'шт', qty_on_hand: 1, purchase_price: 100, retail_price: 250,
      photo_url: pathToFileURL(photoPath('a.jpg')).href })
    expect(await flash.tillClosed(20_000)).toBe('done')
    expect(errors).toEqual([])
    const latest = listExternalCopies(usb)[0]
    expect(latest.fileName).not.toBe(copy.fileName)

    const target = path.join(root, 'new-pc')
    const imported = await importExternalCopy(usb, latest.fileName, path.join(target, 'backups'), file => LocalDatabase.assertBackupIsUsable(file),
      new Date(), file => attachCardPhotosFromFlash(file, copyDir))
    mkdirSync(path.join(target, 'data'), { recursive: true })
    copyFileSync(path.join(target, 'backups', imported.fileName), path.join(target, 'data', 'forsage.db'))
    const restored = new LocalDatabase(target)
    try {
      const product = new LocalCatalogRepository(restored).findById(PRODUCT)! as unknown as { retail_price: number; photo_url: string }
      expect(product.retail_price).toBe(250)
      expect(readFileSync(fileURLToPath(product.photo_url), 'utf8')).toBe('photo a s')
    } finally { restored.close() }
  })

  it('keeps the photo counters in the till journal, so a live copy can be checked afterwards', () => {
    expect(safeDiagnosticDetails({ total: 1298, copied: 1270, kept: 28, missing: 0 })).toEqual({ total: 1298, copied: 1270, kept: 28, missing: 0 })
  })
})
