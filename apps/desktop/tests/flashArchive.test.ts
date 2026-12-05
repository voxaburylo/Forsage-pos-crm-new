import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { gunzipSync } from 'node:zlib'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { CARD_PHOTOS_LIST, FLASH_CARD_PHOTOS_DIR, attachCardPhotosFromFlash, mirrorCardPhotos } from '../src/backup/cardPhotosFolder'
import {
  EXTERNAL_FOLDER_NAME, EXTERNAL_KEEP, ExternalBackupService, externalStatus, importExternalCopy, listExternalCopies,
  readExternalConfig, setExternalFolder, writeExternalConfig, type FlashArchiveParts,
} from '../src/backup/externalBackup'
import { driveCandidates, relocateExternalFolder } from '../src/backup/flashDrive'
import {
  copyPricesToFlash, FLASH_PHOTOS_DIR, FLASH_PRICES_FILE, FLASH_README_FILE, flashExtras, mirrorPhotos,
  stagePricesFromFlash, SUPPLIER_PHOTOS_DIR, syncSupplierPhotos,
} from '../src/backup/fullArchive'
import { backgroundTaskInstalled } from '../src/background/backgroundTask'
import { archiveOnTillClose, finishFlashCopyOnQuit, tillCloseCopyMode } from '../src/backup/tillCloseArchive'
import { LocalDatabase } from '../src/db/localDatabase'
import { LocalCatalogRepository } from '../src/repositories/catalogRepository'
import { adoptRestoredPrices } from '../src/supplierCopy/priceCopyRestore'
import { PRICE_COPY_FILE, PriceCopyStore, type CopyRow } from '../src/supplierCopy/priceCopyStore'

const OMEGA = '6fcf91f5-3f47-4e08-a36e-ef3fe463d6a1'
const priceRow = (over: Partial<CopyRow>): CopyRow => ({ c: OMEGA, e: '-150126', n: 'W 79', k: 'W79', b: 'MANN-FILTER', t: 'Фільтр масляний s', bc: null,
  i: null, p: 22000, r: 31500, s: [{ w: 'Київ', q: 5 }], q: 5, pid: null, ...over })
function fillPrices(dataRoot: string, rows: CopyRow[]) {
  const store = PriceCopyStore.open(dataRoot)
  try {
    store.saveHead([{ id: OMEGA, name: 'Омега', supplier_id: null, provider: 'omega', total: rows.length }], [{ c: OMEGA, w: 'Київ', city: 'Київ', d: 1, a: true }], 300_000)
    store.applyRows(rows, 1)
    store.finishFull(OMEGA, 1, '2026-12-04T10:00:00.000Z')
  } finally { store.close() }
}
const sha = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex')

describe('the full archive on a flash drive, rewritten every time the till is closed (04.12.2026)', () => {
  let root: string, dataRoot: string, usb: string, source: string, backups: number
  const database = { listBackups: () => [{ filePath: source, createdAt: new Date().toISOString() }], backupNow: async () => { backups++; return source } }
  const service = (parts: FlashArchiveParts = {}, errors: unknown[] = []) =>
    new ExternalBackupService(dataRoot, database, error => errors.push(error), async () => null, parts)
  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'forsage-flash-archive-'))
    dataRoot = path.join(root, 'Forsage'); usb = path.join(root, 'usb'); backups = 0
    mkdirSync(path.join(dataRoot, 'backups'), { recursive: true }); mkdirSync(usb)
    source = path.join(dataRoot, 'backups', 'Forsage-2026-12-04_10-00-00-000-abcdef12.db')
    writeFileSync(source, Buffer.alloc(120_000, 'forsage-database-page s '))
  })
  afterEach(() => { if (path.basename(root).startsWith('forsage-flash-archive-')) rmSync(root, { recursive: true, force: true }) })

  it('keeps exactly one copy: the previous one disappears only after the new one is written and verified', async () => {
    expect(EXTERNAL_KEEP).toBe(1)
    setExternalFolder(dataRoot, usb)
    const flash = service()
    const first = await flash.runNow({ fresh: true })
    await new Promise(resolve => setTimeout(resolve, 20))
    const second = await flash.runNow({ fresh: true })
    expect(listExternalCopies(usb).map(copy => copy.fileName)).toEqual([second.fileName])
    expect(second.fileName).not.toBe(first.fileName)
    expect(gunzipSync(readFileSync(path.join(usb, EXTERNAL_FOLDER_NAME, second.fileName))).equals(readFileSync(source))).toBe(true)

    // Нова копія не вдалась (базу не вдалося зняти) — стара лишається на флешці.
    const broken = new ExternalBackupService(dataRoot, { listBackups: () => [], backupNow: async () => { throw new Error('диск зайнятий') } }, () => undefined, async () => null)
    await expect(broken.runNow({ fresh: true })).rejects.toThrow('диск зайнятий')
    expect(listExternalCopies(usb).map(copy => copy.fileName)).toEqual([second.fileName])
    expect(readExternalConfig(dataRoot).last_error).toContain('диск зайнятий')
  })

  it('closing the shift asks for a fresh copy; without the flash it waits and is written as soon as the flash appears', async () => {
    const errors: unknown[] = []
    const flash = service({}, errors)
    // Флешку ще не вибрано: закриття зміни нічого не ставить у чергу й нічого не ламає.
    expect(flash.requestFresh(60_000)).toBe(false)
    expect(readExternalConfig(dataRoot).pending_since).toBeNull()

    const absent = path.join(root, 'not-inserted')
    setExternalFolder(dataRoot, absent)
    expect(flash.requestFresh(60_000)).toBe(true)
    expect(readExternalConfig(dataRoot).pending_since).not.toBeNull()
    expect(await flash.runIfDue()).toBeNull()
    expect(externalStatus(dataRoot)).toMatchObject({ available: false, pending: true })
    expect(errors).toEqual([])

    // Флешку вставили: наступна перевірка сама пише копію — і саме свіжу (не погодинну).
    mkdirSync(absent)
    expect(await flash.runIfDue()).not.toBeNull()
    expect(backups).toBe(1)
    expect(readExternalConfig(dataRoot)).toMatchObject({ pending_since: null, last_error: null })
    expect(listExternalCopies(absent)).toHaveLength(1)
    // Копія свіжа й каси не закривали — зайвих копій не пишемо.
    expect(await flash.runIfDue()).toBeNull()
    expect(backups).toBe(1)
  })

  it('a failed attempt is not repeated every minute (each attempt takes a fresh copy of the base)', async () => {
    setExternalFolder(dataRoot, usb)
    let attempts = 0
    const errors: unknown[] = []
    const flash = new ExternalBackupService(dataRoot, { listBackups: () => [], backupNow: async () => { attempts++; throw new Error('немає місця') } },
      error => errors.push(error), async () => null)
    flash.markPending()
    const now = Date.now()
    expect(await flash.runIfDue(now)).toBeNull()
    expect(await flash.runIfDue(now + 60_000)).toBeNull()
    expect(attempts).toBe(1)
    expect(errors).toHaveLength(1)
    expect(await flash.runIfDue(Date.now() + 11 * 60_000)).toBeNull()
    expect(attempts).toBe(2)
  })

  it('closing the till window: no flash chosen, flash absent, copy written, flash hanging', async () => {
    const flash = service()
    expect(await flash.tillClosed(5_000)).toBe('not-configured')

    setExternalFolder(dataRoot, path.join(root, 'not-inserted'))
    let shown = 0
    expect(await flash.tillClosed(5_000, () => { shown++ })).toBe('no-flash')
    expect(shown).toBe(0)
    expect(readExternalConfig(dataRoot).pending_since).not.toBeNull()

    setExternalFolder(dataRoot, usb)
    const modes: Array<{ quick: boolean }> = []
    const withExtras = service({ extras: async (_dir, mode) => { modes.push(mode) } })
    expect(await withExtras.tillClosed(5_000, () => { shown++ })).toBe('done')
    expect(shown).toBe(1)
    expect(backups).toBe(1)
    expect(modes).toEqual([{ quick: true, skipPhotos: false }])
    expect(readExternalConfig(dataRoot).pending_since).toBeNull()
    expect(listExternalCopies(usb)).toHaveLength(1)

    // Флешка «зависла»: каса не чекає довше межі, копія лишається в черзі, завершення програми не блокується.
    const hanging = service({ cardPhotos: () => new Promise(() => undefined) })
    expect(await hanging.tillClosed(30)).toBe('timeout')
    expect(readExternalConfig(dataRoot).pending_since).not.toBeNull()
    await hanging.stop()
  })

  it('shows the small window only while a copy is really being written and never breaks the shutdown', async () => {
    const log: string[] = []
    const notice = { progress: (_fraction: number, text: string) => { log.push(text) }, close: () => { log.push('closed') } }
    const run = (outcome: 'not-configured' | 'no-flash' | 'done' | 'failed' | 'timeout', start = true) => archiveOnTillClose({
      service: { tillClosed: async (_cap, onStart) => { if (start && outcome !== 'not-configured' && outcome !== 'no-flash') onStart?.(); return outcome } },
      openNotice: async () => { log.push('opened'); return notice }, wait: async () => undefined })
    expect(await run('no-flash')).toBe('no-flash')
    expect(await run('not-configured')).toBe('not-configured')
    expect(log).toEqual([])
    expect(await run('done')).toBe('done')
    expect(log).toEqual(['opened', 'перевіряю й записую, не виймайте флешку', 'записано й перевірено', 'closed'])
    log.length = 0
    expect(await run('timeout')).toBe('timeout')
    expect(log.at(-2)).toContain('при наступному запуску')
    // Служба кинула помилку або вікно не відкрилось — закриття каси триває.
    expect(await archiveOnTillClose({ service: { tillClosed: async () => { throw new Error('boom') } }, openNotice: async () => notice })).toBe('failed')
    expect(await archiveOnTillClose({ service: { tillClosed: async (_cap, onStart) => { onStart?.(); return 'done' } },
      openNotice: async () => { throw new Error('no display') }, wait: async () => undefined })).toBe('done')
  })

  // 04.12.2026 (власник: «часто виходжу й заходжу, щоразу чекати копію по 30 секунд — довго»).
  it('does not hold the till window when the background mode will write the copy', async () => {
    const yes = () => true, no = () => false
    expect(tillCloseCopyMode({ mainTillWindow: true, backgroundMode: false, backgroundInstalled: yes })).toBe('leave')
    expect(tillCloseCopyMode({ mainTillWindow: true, backgroundMode: false, backgroundInstalled: no })).toBe('wait')
    // Сам фон завершується (відкривають вікно каси) — теж не чекає: копію допише вікно.
    expect(tillCloseCopyMode({ mainTillWindow: false, backgroundMode: true, backgroundInstalled: no })).toBe('leave')
    // ПК менеджера або вихід заради оновлення: лише дочекатись копії, що вже йде.
    expect(tillCloseCopyMode({ mainTillWindow: false, backgroundMode: false, backgroundInstalled: yes })).toBe('finish')

    const calls: string[] = []
    const fake = (outcome: 'done' | 'failed' = 'done') => ({
      tillClosed: async (_cap: number, onStart?: () => void) => { calls.push('tillClosed'); onStart?.(); return outcome },
      stop: async () => { calls.push('stop') }, abandon: () => { calls.push('abandon') },
    })
    const notice = { progress: () => undefined, close: () => { calls.push('notice-closed') } }
    const base = { openNotice: async () => { calls.push('notice'); return notice }, wait: async () => undefined }
    expect(await finishFlashCopyOnQuit({ ...base, service: fake(), mode: 'leave' })).toBe('leave')
    expect(calls).toEqual(['abandon'])
    calls.length = 0
    await finishFlashCopyOnQuit({ ...base, service: fake(), mode: 'wait' })
    expect(calls).toEqual(['tillClosed', 'notice', 'notice-closed', 'stop'])
    calls.length = 0
    await finishFlashCopyOnQuit({ ...base, service: fake(), mode: 'finish' })
    expect(calls).toEqual(['stop'])
    // Флешка чи служба кинули помилку — завершення програми триває.
    const broken = { tillClosed: async () => 'done' as const, stop: async () => { throw new Error('usb s gone') }, abandon: () => { throw new Error('boom') } }
    expect(await finishFlashCopyOnQuit({ ...base, service: broken, mode: 'leave' })).toBe('leave')
    expect(await finishFlashCopyOnQuit({ ...base, service: broken, mode: 'finish' })).toBe('finish')
  })

  it('an abandoned copy stays queued and is not reported as a failure', async () => {
    setExternalFolder(dataRoot, usb)
    const errors: unknown[] = []
    let release: (() => void) | null = null
    const slow = new ExternalBackupService(dataRoot, {
      listBackups: () => [],
      backupNow: () => new Promise<string>((_resolve, reject) => { release = () => reject(new Error('database is closed')) }),
    }, error => { errors.push(error) })
    expect(slow.markPending()).toBe(true)
    const attempt = slow.runIfDue()
    slow.abandon()
    release!()
    expect(await attempt).toBeNull()
    expect(errors).toEqual([])
    const config = readExternalConfig(dataRoot)
    expect(config.pending_since).not.toBeNull()
    expect(config.last_error).toBeNull()
    // Наступний запуск (фон або вікно) бачить позначку й пише копію.
    expect(await service().runIfDue()).not.toBeNull()
    expect(readExternalConfig(dataRoot).pending_since).toBeNull()
  })

  it('asks the Windows scheduler whether the background mode is installed; any doubt means «no»', () => {
    const seen: string[][] = []
    const run = (status: number | null) => (_command: string, args: string[]) => { seen.push(args); return { status } }
    expect(backgroundTaskInstalled(run(0), 'win32')).toBe(true)
    expect(seen[0]).toEqual(['/Query', '/TN', '\\Forsage\\TillBackground'])
    expect(backgroundTaskInstalled(run(1), 'win32')).toBe(false)
    expect(backgroundTaskInstalled(run(null), 'win32')).toBe(false)
    expect(backgroundTaskInstalled(run(0), 'linux')).toBe(false)
    expect(backgroundTaskInstalled(() => { throw new Error('no scheduler') }, 'win32')).toBe(false)
  })

  it('finds the same flash drive under another letter and offers newly inserted drives', () => {
    const e = path.join(root, 'drive-e'), f = path.join(root, 'drive-f'), g = path.join(root, 'drive-g')
    mkdirSync(path.join(e, EXTERNAL_FOLDER_NAME), { recursive: true })
    setExternalFolder(dataRoot, e)
    const roots = () => [e, f, g]
    expect(externalStatus(dataRoot, Date.now(), roots)).toMatchObject({ available: true, candidates: [] })

    // Флешку вийняли: видно, що її немає; вставлені диски пропонуються для вибору.
    rmSync(e, { recursive: true })
    mkdirSync(g)
    expect(externalStatus(dataRoot, Date.now(), roots)).toMatchObject({ available: false, candidates: [g] })
    // Та сама флешка з іншою буквою: папка з копіями впізнається, місце запам'ятовується.
    mkdirSync(path.join(f, EXTERNAL_FOLDER_NAME), { recursive: true })
    expect(relocateExternalFolder(e, dataRoot, EXTERNAL_FOLDER_NAME, roots())).toBe(f)
    expect(externalStatus(dataRoot, Date.now(), roots)).toMatchObject({ available: true, folder: f })
    expect(readExternalConfig(dataRoot).folder).toBe(f)
    // Дві флешки з копіями — не вгадуємо.
    mkdirSync(path.join(g, EXTERNAL_FOLDER_NAME))
    expect(relocateExternalFolder(e, dataRoot, EXTERNAL_FOLDER_NAME, roots())).toBeNull()
    // Диск програми флешкою не пропонується.
    expect(driveCandidates(dataRoot, [path.parse(path.resolve(dataRoot)).root, g])).toEqual([g])
  })

  it('old settings without the new field still read, and choosing no flash clears the queue', () => {
    writeFileSync(path.join(dataRoot, 'external-backup.json'), JSON.stringify({ folder: usb, last_copy_at: '2026-12-01T10:00:00.000Z', last_error: null }))
    expect(readExternalConfig(dataRoot)).toEqual({ folder: usb, last_copy_at: '2026-12-01T10:00:00.000Z', last_error: null, pending_since: null, current: null })
    writeExternalConfig(dataRoot, { ...readExternalConfig(dataRoot), pending_since: '2026-12-04T18:00:00.000Z' })
    expect(setExternalFolder(dataRoot, null)).toMatchObject({ folder: null, pending_since: null })
  })

  // 05.12.2026: фото карток більше не вкладаються в знімок бази — вони лежать на флешці окремою текою.
  it('puts card photos next to the copy of a real base and brings them back on restore; the verified backup itself is untouched', async () => {
    const db = new LocalDatabase(dataRoot)
    let restored: LocalDatabase | undefined
    try {
      const photo = path.join(dataRoot, 'photos', 'card.jpg')
      mkdirSync(path.dirname(photo), { recursive: true }); writeFileSync(photo, 'photo-bytes-of-the-card s')
      new LocalCatalogRepository(db).saveProduct({ id: '00000000-0000-4000-8000-000000000161', sku: 'W79', name: 'Фільтр масляний W79 s', unit: 'шт',
        qty_on_hand: 4, purchase_price: 22000, retail_price: 31500, photo_url: pathToFileURL(photo).href })
      const backup = await db.backupNow()
      const before = sha(backup)
      setExternalFolder(dataRoot, usb)
      const errors: unknown[] = []
      const copyDir = path.join(usb, EXTERNAL_FOLDER_NAME)
      const flash = new ExternalBackupService(dataRoot, { listBackups: () => [], backupNow: async () => backup }, error => errors.push(error), async () => null,
        { cardPhotos: (snapshot, dir) => mirrorCardPhotos(snapshot, dataRoot, dir) })
      const copy = await flash.runNow({ fresh: true })
      expect(errors).toEqual([])
      expect(sha(backup)).toBe(before)
      // База на флешці — той самий знімок, без фото всередині; фото лежить поруч під назвою своєї контрольної суми.
      expect(gunzipSync(readFileSync(path.join(copyDir, copy.fileName))).equals(readFileSync(backup))).toBe(true)
      const photoSha = createHash('sha256').update('photo-bytes-of-the-card s').digest('hex')
      expect(readdirSync(path.join(copyDir, FLASH_CARD_PHOTOS_DIR)).sort()).toEqual([photoSha + '.jpg', CARD_PHOTOS_LIST].sort())

      const imported = await importExternalCopy(usb, copy.fileName, path.join(root, 'new-pc', 'backups'), file => LocalDatabase.assertBackupIsUsable(file),
        new Date(), file => attachCardPhotosFromFlash(file, copyDir))
      const target = path.join(root, 'new-pc')
      expect(readdirSync(path.join(target, 'backups'))).toEqual([imported.fileName])
      mkdirSync(path.join(target, 'data'), { recursive: true })
      writeFileSync(path.join(target, 'data', 'forsage.db'), readFileSync(path.join(target, 'backups', imported.fileName)))
      restored = new LocalDatabase(target)
      const product = new LocalCatalogRepository(restored).findById('00000000-0000-4000-8000-000000000161')! as unknown as { qty_on_hand: number; photo_url: string }
      expect(product.qty_on_hand).toBe(4)
      expect(fileURLToPath(product.photo_url).startsWith(path.join(target, 'photos'))).toBe(true)
      expect(readFileSync(fileURLToPath(product.photo_url), 'utf8')).toBe('photo-bytes-of-the-card s')
    } finally { restored?.close(); db.close() }
  })

  it('still writes the base when card photos cannot be written, and says so', async () => {
    setExternalFolder(dataRoot, usb)
    const errors: unknown[] = []
    const flash = service({ fingerprint: async () => 'a'.repeat(64), cardPhotos: async () => { throw new Error('Фото картки на носії записалось із помилкою. Перевірте флешку.') } }, errors)
    const copy = await flash.runNow({ fresh: true })
    expect(gunzipSync(readFileSync(path.join(usb, EXTERNAL_FOLDER_NAME, copy.fileName))).equals(readFileSync(source))).toBe(true)
    expect(String(errors[0])).toContain('Фото картки на носії записалось із помилкою')
    // Копія неповна — «тією самою» її не вважаємо: наступного разу пишемо знову, хоча база не змінилась.
    expect(readExternalConfig(dataRoot).current).toBeNull()
    expect(existsSync(path.join(usb, EXTERNAL_FOLDER_NAME, copy.fileName))).toBe(true)
  })

  it('copies supplier prices next to the base and restores them on a PC that has none', async () => {
    const copyDir = path.join(usb, EXTERNAL_FOLDER_NAME)
    mkdirSync(copyDir)
    // Копії прайсів ще немає або вона порожня — на флешку нічого не пишемо.
    expect(await copyPricesToFlash(dataRoot, copyDir)).toBeNull()
    fillPrices(dataRoot, [])
    expect(await copyPricesToFlash(dataRoot, copyDir)).toBeNull()

    fillPrices(dataRoot, [priceRow({}), priceRow({ e: '-150127', n: '20011244B', k: '20011244B', b: 'CORTECO', t: 'Сальник s' })])
    // Файл прайсів відкритий фоновим завантаженням — знімок усе одно цілісний.
    const busy = PriceCopyStore.open(dataRoot)
    try { expect(await copyPricesToFlash(dataRoot, copyDir)).toMatchObject({ rows: 2 }) } finally { busy.close() }
    const archive = path.join(copyDir, FLASH_PRICES_FILE)
    expect(readFileSync(archive + '.sha256', 'utf8')).toBe(`${sha(archive)}  ${FLASH_PRICES_FILE}\n`)
    expect(readdirSync(path.join(dataRoot, 'cache', 'flash-work'))).toEqual([])

    // Новий комп'ютер: прайси з флешки стають робочою копією при наступному запуску.
    const fresh = path.join(root, 'new-pc')
    expect(await stagePricesFromFlash(copyDir, fresh)).toBe(true)
    expect(adoptRestoredPrices(fresh)).toBe(true)
    const store = PriceCopyStore.open(fresh)
    try { expect(store.byNumber('W79', 10).map(offer => offer.external_id)).toEqual(['-150126']); expect(store.fullAt()).toBe('2026-12-04T10:00:00.000Z') } finally { store.close() }
    expect(existsSync(path.join(fresh, PRICE_COPY_FILE) + '.restore')).toBe(false)

    // На ПК, де своя копія прайсів уже є, файл із флешки її не замінює.
    fillPrices(dataRoot, [priceRow({ e: 'own', n: 'OC90', k: 'OC90' })])
    expect(await stagePricesFromFlash(copyDir, dataRoot)).toBe(true)
    expect(adoptRestoredPrices(dataRoot)).toBe(false)
    expect(existsSync(path.join(dataRoot, PRICE_COPY_FILE) + '.restore')).toBe(false)

    // Зіпсований файл на флешці не використовується.
    writeFileSync(archive, Buffer.concat([readFileSync(archive), Buffer.from('x')]))
    expect(await stagePricesFromFlash(copyDir, path.join(root, 'third-pc'))).toBe(false)
  })

  it('mirrors supplier photos file by file: only missing ones, never deleting, both ways', async () => {
    const local = path.join(dataRoot, SUPPLIER_PHOTOS_DIR, OMEGA), copyDir = path.join(usb, EXTERNAL_FOLDER_NAME)
    const flash = path.join(copyDir, FLASH_PHOTOS_DIR, OMEGA)
    mkdirSync(local, { recursive: true })
    for (const name of ['-1.jpg', '-2.jpg', '-3.jpg']) writeFileSync(path.join(local, name), 'photo ' + name)
    writeFileSync(path.join(local, '-4.jpg.partial'), 'half')

    // Закриття каси: час вийшов після першого файлу — решта лишається на фонову звірку.
    let clock = 0
    const quick = await mirrorPhotos(path.dirname(local), path.dirname(flash), { deadline: 1, now: () => clock++ })
    expect(quick).toEqual({ copied: 1, left: 2, total: 3 })
    const rest = await mirrorPhotos(path.dirname(local), path.dirname(flash))
    expect(rest).toEqual({ copied: 2, left: 0, total: 3 })
    expect(readdirSync(flash).sort()).toEqual(['-1.jpg', '-2.jpg', '-3.jpg'])
    expect(readFileSync(path.join(flash, '-2.jpg'), 'utf8')).toBe('photo -2.jpg')
    expect(await mirrorPhotos(path.dirname(local), path.dirname(flash))).toEqual({ copied: 0, left: 0, total: 3 })

    // Фото зникло з ПК (новий комп'ютер) — звірка повертає його з флешки; з флешки нічого не зникає.
    rmSync(path.join(local, '-1.jpg'))
    writeFileSync(path.join(local, '-5.jpg'), 'new photo')
    const synced = await syncSupplierPhotos(dataRoot, copyDir)
    expect(synced.toFlash.copied).toBe(1)
    expect(synced.toPc.copied).toBe(1)
    expect(readdirSync(flash).sort()).toEqual(['-1.jpg', '-2.jpg', '-3.jpg', '-5.jpg'])
    expect(readFileSync(path.join(local, '-1.jpg'), 'utf8')).toBe('photo -1.jpg')
  })

  it('writes everything in one run: base, prices, supplier photos and a note on what lies on the flash', async () => {
    fillPrices(dataRoot, [priceRow({})])
    const local = path.join(dataRoot, SUPPLIER_PHOTOS_DIR, OMEGA)
    mkdirSync(local, { recursive: true }); writeFileSync(path.join(local, '-150126.jpg'), 'omega photo')
    setExternalFolder(dataRoot, usb)
    const events: string[] = [], errors: unknown[] = []
    const flash = service({ extras: flashExtras(dataRoot, event => events.push(event)), onEvent: event => events.push(event) }, errors)
    await flash.runNow({ fresh: true })
    expect(errors).toEqual([])
    const dir = path.join(usb, EXTERNAL_FOLDER_NAME)
    expect(readdirSync(dir).filter(name => name.endsWith('.db.gz')).sort()).toEqual([listExternalCopies(usb)[0].fileName, FLASH_PRICES_FILE].sort())
    expect(readFileSync(path.join(dir, FLASH_PHOTOS_DIR, OMEGA, '-150126.jpg'), 'utf8')).toBe('omega photo')
    const note = readFileSync(path.join(dir, FLASH_README_FILE), 'utf8')
    expect(note).toContain(FLASH_CARD_PHOTOS_DIR + ' — фото карток товарів')
    expect(note).not.toContain('усередині цього файлу')
    expect(note).toContain(FLASH_PRICES_FILE)
    expect(note).toContain('(1 шт.)')
    expect(events).toEqual(['flash-extras-done', 'flash-copy-done'])
    // Список копій для відновлення показує лише базу: прайси не видаються за копію бази.
    expect(listExternalCopies(usb)).toHaveLength(1)

    // Закриття каси одразу після цього: прайси на флешці свіжі — не переписуємо їх.
    const stamp = readFileSync(path.join(dir, FLASH_PRICES_FILE + '.sha256'), 'utf8')
    const pricesBefore = sha(path.join(dir, FLASH_PRICES_FILE))
    expect(await flash.tillClosed(10_000)).toBe('done')
    expect(sha(path.join(dir, FLASH_PRICES_FILE))).toBe(pricesBefore)
    expect(readFileSync(path.join(dir, FLASH_PRICES_FILE + '.sha256'), 'utf8')).toBe(stamp)
  })

  it('is wired into the till: shift close, window close, the settings commands and the background photo sync', () => {
    const main = readFileSync(path.join(__dirname, '..', 'src', 'main.ts'), 'utf8')
    expect(main.split('externalBackups?.requestFresh()').length - 1).toBe(2)
    expect(main).toContain('createExternalBackups(dataRoot, localDatabase')
    expect(main).toContain('registerExternalBackupIpc({')
    expect(main).not.toContain("'desktop:backup:external-status'")
    // Позначку «потрібна копія» ставимо до будь-якого очікування, а саму копію — поки база ще відкрита.
    const quit = main.slice(main.indexOf("app.on('before-quit'"))
    expect(quit.indexOf('externalBackups?.markPending()')).toBeGreaterThan(0)
    expect(quit.indexOf('externalBackups?.markPending()')).toBeLessThan(quit.indexOf('void (async () => {'))
    expect(quit.indexOf('finishFlashCopyOnQuit({')).toBeLessThan(quit.indexOf('localDatabase?.close()'))
    expect(quit.indexOf('finishFlashCopyOnQuit({')).toBeGreaterThan(quit.indexOf('Promise.allSettled([...activeDesktopCommands])'))
    // 04.12.2026: чи чекати копію — вирішує tillCloseCopyMode; є фон — вікно каси закривається одразу.
    expect(quit).toContain('mode: tillCloseCopyMode({ mainTillWindow: archiveOnClose, backgroundMode, backgroundInstalled: backgroundTaskInstalled })')
    expect(quit).not.toContain('await externalBackups?.stop()')
    // Лише вікно головної каси: не фон, не ПК менеджера, не вихід заради оновлення.
    expect(quit).toContain('const archiveOnClose = restartBackgroundOnQuit(backgroundMode, localNetwork?.getStatus().mode)')
    const ipc = readFileSync(path.join(__dirname, '..', 'src', 'backup', 'externalBackupIpc.ts'), 'utf8')
    for (const channel of ['external-status', 'external-choose', 'external-use', 'external-clear', 'external-run', 'external-import'])
      expect(ipc).toContain(`'desktop:backup:${channel}'`)
    expect(ipc).toContain('topUp:')
    // 05.12.2026: фото карток — окремою текою; база без змін не переписується; кнопки власника пишуть завжди.
    expect(ipc).toContain('fingerprint: fingerprintInWorker,')
    expect(ipc).toContain('await mirrorCardPhotos(snapshot, dataRoot, copyDir)')
    expect(ipc).toContain('attachCardPhotosFromFlash(file, copyDirectory(folder))')
    expect(ipc.split('service.runNow({ fresh: true, force: true })').length - 1).toBe(2)
    expect(ipc).not.toContain('prepare:')
    const worker = readFileSync(path.join(__dirname, '..', 'src', 'backup', 'shiftExportWorker.ts'), 'utf8')
    expect(worker).toContain('workerData.fingerprintOnly ? fingerprintOnly(workerData)')
  })
})

describe('which copy on the flash drive counts as the newest', () => {
  it('never deletes the copy just written, even when the PC clock was moved back', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'forsage-flash-archive-'))
    try {
      const usb = path.join(root, 'usb'), file = path.join(root, 'base.db')
      mkdirSync(usb); writeFileSync(file, Buffer.alloc(50_000, 'forsage s '))
      const { pruneExternalCopies, writeExternalCopy } = await import('../src/backup/externalBackup')
      const later = await writeExternalCopy(file, usb, new Date('2026-12-05T18:00:00'))
      const earlier = await writeExternalCopy(file, usb, new Date('2026-12-04T18:00:00'))
      expect(pruneExternalCopies(usb, 1, undefined, earlier.fileName)).toEqual([later.fileName])
      expect(listExternalCopies(usb).map(copy => copy.fileName)).toEqual([earlier.fileName])
    } finally { rmSync(root, { recursive: true, force: true }) }
  })
})
