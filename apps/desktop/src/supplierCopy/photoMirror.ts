import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { PriceCopyStore } from './priceCopyStore'

/**
 * Фото товарів постачальників на головному ПК (04.12.2026, слово власника: «всі фото від Омеги також на головному ПК»,
 * «програму робимо більш локальною через часті відключення інтернету»).
 *
 * Фото Омеги сервер уже зберігає у своєму сховищі (supplier-photos), а в копії прайсів на головному ПК лежать їх адреси.
 * Тут — фонове завантаження самих файлів у %LOCALAPPDATA%\Forsage\cache\supplier-photos\<постачальник>\<файл>:
 *  - лише з НАШОГО сховища (адреса сервера цієї збірки); посилання на сайти постачальників (GPL) не качаємо —
 *    це було б масове навантаження на чужий сайт;
 *  - по одному файлу з паузою, без ключів (сховище публічне), до постачальників не звертається взагалі;
 *  - місце зупинки зберігається у файлі копії прайсів: вимкнули ПК чи зник інтернет — продовжує звідти;
 *  - прохід повторюється раз на 3 години й бере лише ті фото, яких на диску ще немає.
 * Ці файли потрапляють в архів на флешку (backup/fullArchive.ts) і віддаються бланку замовлення без інтернету.
 */
export const SUPPLIER_PHOTO_CACHE = path.join('cache', 'supplier-photos')
export const PHOTO_BUCKET_PATH = '/storage/v1/object/public/supplier-photos/'
export const PHOTO_PAGE = 200
export const PHOTO_PAUSE_MS = 150
export const PHOTO_PASS_EVERY_MS = 3 * 60 * 60_000
export const PHOTO_IDLE_CHECK_MS = 5 * 60_000
export const PHOTO_OFFLINE_RETRY_MS = 10 * 60_000
export const PHOTO_MAX_BYTES = 3 * 1024 * 1024
const STATE_KEY = 'photo-mirror'
const SAFE_FILE = /^[A-Za-z0-9._-]{1,120}\.(jpg|jpeg|png|webp)$/i
const SAFE_FOLDER = /^[A-Za-z0-9-]{1,64}$/

export interface PhotoTarget { connection: string; file: string }

/**
 * Адреса фото → місце на диску. null — це не фото з нашого сховища (чужий сайт, інший сервер, дивна назва).
 * host — сервер сховища цієї збірки (без нього не качаємо нічого).
 */
export function photoTarget(url: unknown, host: string | null): PhotoTarget | null {
  if (typeof url !== 'string' || !host || url.length > 600) return null
  let parsed: URL
  try { parsed = new URL(url) } catch { return null }
  if (parsed.protocol !== 'https:' || parsed.hostname.toLowerCase() !== host.toLowerCase() || parsed.search || parsed.hash) return null
  if (!parsed.pathname.startsWith(PHOTO_BUCKET_PATH)) return null
  const parts = parsed.pathname.slice(PHOTO_BUCKET_PATH.length).split('/')
  // <магазин>/<постачальник>/<файл>
  if (parts.length !== 3) return null
  let file: string
  try { file = decodeURIComponent(parts[2]) } catch { return null }
  if (!SAFE_FOLDER.test(parts[1]) || !SAFE_FILE.test(file)) return null
  return { connection: parts[1], file }
}

export const photoPath = (root: string, target: PhotoTarget) => path.join(root, SUPPLIER_PHOTO_CACHE, target.connection, target.file)

const MIME: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' }

/** Справжня картинка, а не сторінка помилки: JPEG, PNG чи WebP за першими байтами. */
export function looksLikeImage(bytes: Uint8Array): boolean {
  if (bytes.length < 100 || bytes.length > PHOTO_MAX_BYTES) return false
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return true
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return true
  return bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 && bytes[8] === 0x57 && bytes[9] === 0x45
}

/** Фото з диска головного ПК для екрана (і для ПК менеджера через локальну мережу). null — такого фото на диску немає. */
export function readLocalPhoto(root: string | null, url: unknown, host: string | null): { data_url: string } | null {
  const target = root ? photoTarget(url, host) : null
  if (!root || !target) return null
  try {
    const file = photoPath(root, target)
    if (statSync(file).size > PHOTO_MAX_BYTES) return null
    const bytes = readFileSync(file)
    if (!looksLikeImage(bytes)) return null
    const type = MIME[path.extname(target.file).slice(1).toLowerCase()] ?? 'image/jpeg'
    return { data_url: 'data:' + type + ';base64,' + bytes.toString('base64') }
  } catch { return null }
}

export type PhotoDownload = (url: string) => Promise<{ status: number; bytes: Uint8Array }>

/** Звичайне завантаження з нашого сховища: без ключів і cookie, 15 с на файл. */
export const downloadPhoto: PhotoDownload = async url => {
  const response = await fetch(url, { signal: AbortSignal.timeout(15_000), redirect: 'error', credentials: 'omit' })
  if (response.status !== 200) { await response.body?.cancel().catch(() => undefined); return { status: response.status, bytes: new Uint8Array() } }
  const declared = Number(response.headers.get('content-length') ?? 0)
  if (declared > PHOTO_MAX_BYTES) { await response.body?.cancel().catch(() => undefined); return { status: 413, bytes: new Uint8Array() } }
  return { status: 200, bytes: new Uint8Array(await response.arrayBuffer()) }
}

export interface PhotoMirrorState { cursor: { c: string; e: string } | null; passAt: number | null; saved: number; missing: number }
const EMPTY: PhotoMirrorState = { cursor: null, passAt: null, saved: 0, missing: 0 }

export function readPhotoState(store: PriceCopyStore): PhotoMirrorState {
  try {
    const parsed = JSON.parse(store.meta(STATE_KEY) ?? 'null') as Partial<PhotoMirrorState> | null
    if (!parsed || typeof parsed !== 'object') return { ...EMPTY }
    return { cursor: parsed.cursor && typeof parsed.cursor.c === 'string' && typeof parsed.cursor.e === 'string' ? { c: parsed.cursor.c, e: parsed.cursor.e } : null,
      passAt: typeof parsed.passAt === 'number' ? parsed.passAt : null, saved: Number(parsed.saved) || 0, missing: Number(parsed.missing) || 0 }
  } catch { return { ...EMPTY } }
}

export interface PhotoMirrorDeps {
  store: PriceCopyStore
  /** Тека даних програми. */
  root: string
  /** Сервер сховища цієї збірки (лише ім'я сервера). */
  host: string | null
  download?: PhotoDownload
  now?: () => number
  pause?: (ms: number) => Promise<void>
  onEvent?: (event: string, details: Record<string, unknown>) => void
}

export type PhotoStepResult = 'idle' | 'more' | 'offline'

/**
 * Один крок: сторінка адрес із копії прайсів → яких файлів немає, ті завантажити. 'more' — є що робити далі,
 * 'idle' — прохід закінчено (наступний за розкладом), 'offline' — сховище не відповідає: спробуємо пізніше з того ж місця.
 */
export async function photoMirrorStep(deps: PhotoMirrorDeps): Promise<PhotoStepResult> {
  const now = deps.now ?? Date.now, download = deps.download ?? downloadPhoto
  const pause = deps.pause ?? ((ms: number) => new Promise<void>(resolve => { setTimeout(resolve, ms) }))
  const state = readPhotoState(deps.store)
  const save = (next: PhotoMirrorState) => deps.store.setMeta(STATE_KEY, JSON.stringify(next))
  // Поки прайси ще завантажуються вперше, фото не починаємо: інакше прохід закінчиться на половині товарів.
  if (!deps.host || deps.store.loading()) return 'idle'
  if (!state.cursor && state.passAt !== null && now() - state.passAt < PHOTO_PASS_EVERY_MS) return 'idle'
  const rows = deps.store.photoPage(state.cursor, PHOTO_PAGE)
  if (!rows.length) {
    if (state.cursor || state.passAt === null || state.saved || state.missing) deps.onEvent?.('supplier-photos-pass-done', { saved: state.saved, missing: state.missing })
    save({ cursor: null, passAt: now(), saved: 0, missing: 0 })
    return 'idle'
  }
  const have = new Map<string, Set<string>>()
  const existing = (connection: string) => {
    let names = have.get(connection)
    if (!names) {
      const dir = path.join(deps.root, SUPPLIER_PHOTO_CACHE, connection)
      names = new Set(existsSync(dir) ? readdirSync(dir) : [])
      have.set(connection, names)
    }
    return names
  }
  let cursor = state.cursor, saved = state.saved, missing = state.missing
  for (const row of rows) {
    const target = photoTarget(row.image_url, deps.host)
    // Чуже посилання або фото іншого постачальника в адресі — пропускаємо, не качаємо.
    if (target && target.connection === row.connection_id && !existing(target.connection).has(target.file)) {
      let answer: { status: number; bytes: Uint8Array }
      try { answer = await download(row.image_url) } catch {
        // Немає зв'язку: місце зупинки — перед цим фото.
        save({ cursor, passAt: state.passAt, saved, missing })
        return 'offline'
      }
      if (answer.status >= 500 || answer.status === 429) { save({ cursor, passAt: state.passAt, saved, missing }); return 'offline' }
      if (answer.status === 200 && looksLikeImage(answer.bytes)) {
        const file = photoPath(deps.root, target)
        mkdirSync(path.dirname(file), { recursive: true })
        writeFileSync(file + '.partial', answer.bytes)
        renameSync(file + '.partial', file)
        existing(target.connection).add(target.file)
        saved++
      } else missing++
      await pause(PHOTO_PAUSE_MS)
    }
    cursor = { c: row.connection_id, e: row.external_id }
  }
  save({ cursor, passAt: state.passAt, saved, missing })
  return 'more'
}

/** Скільки фото вже лежить на диску головного ПК (для екрана й протоколу). */
export function countLocalPhotos(root: string): number {
  const dir = path.join(root, SUPPLIER_PHOTO_CACHE)
  if (!existsSync(dir)) return 0
  let total = 0
  for (const group of readdirSync(dir, { withFileTypes: true })) {
    if (!group.isDirectory()) continue
    for (const name of readdirSync(path.join(dir, group.name))) if (!name.endsWith('.partial')) total++
  }
  return total
}

/** Фонова робота: крок за кроком, не заважаючи касі. Зупиняється сама, коли немає зв'язку, і продовжує пізніше. */
export class PhotoMirrorRunner {
  private timer: NodeJS.Timeout | null = null
  private stopped = false
  private busy = false
  constructor(private readonly deps: { open: () => PhotoMirrorDeps | null; canRun: () => boolean; onEvent?: PhotoMirrorDeps['onEvent'] }) {}

  start(initialDelayMs: number) { this.stopped = false; this.schedule(initialDelayMs) }
  stop() { this.stopped = true; if (this.timer) clearTimeout(this.timer); this.timer = null }

  private schedule(ms: number) {
    if (this.stopped) return
    this.timer = setTimeout(() => { void this.tick() }, ms)
    this.timer.unref?.()
  }

  async tick(): Promise<PhotoStepResult | 'skipped'> {
    if (this.busy || this.stopped) return 'skipped'
    this.busy = true
    let result: PhotoStepResult | 'skipped' = 'skipped', next = PHOTO_IDLE_CHECK_MS
    try {
      const deps = this.deps.canRun() ? this.deps.open() : null
      if (deps) {
        result = await photoMirrorStep(deps)
        next = result === 'more' ? 1_000 : result === 'offline' ? PHOTO_OFFLINE_RETRY_MS : PHOTO_IDLE_CHECK_MS
      }
    } catch (error) {
      this.deps.onEvent?.('supplier-photos-error', { error: error instanceof Error ? error.message : String(error) })
      next = PHOTO_OFFLINE_RETRY_MS
    } finally { this.busy = false }
    this.schedule(next)
    return result
  }
}
