import { registerSupplierOffersRelay, type SupplierOffersRelayDeps, type SupplierPriceCopyReader } from '../link/supplierOffersRelay'
import { PhotoMirrorRunner, readLocalPhoto } from './photoMirror'
import { adoptRestoredPrices } from './priceCopyRestore'
import { PURCHASE_ROLES, searchCopy } from './priceCopySearch'
import { PriceCopyStore } from './priceCopyStore'
import { copyCheckedAt, copyReady, PriceCopyRunner, type CopyRequest } from './priceCopySync'
import { SupplierAccessStore, type ProtectedStorage } from '../supplierDirect/accessStore'
import { registerSupplierAccessChannels } from '../supplierDirect/channels'
import { DirectSupplierSearch } from '../supplierDirect/liveSearch'
import type { SupplierRetailSettings } from '../supplierDirect/retail'
import { verifyAccess } from '../supplierDirect/verify'

/**
 * Товари постачальників на головному ПК — одне місце підключення (винесено з main.ts 04.12.2026; main.ts понад 1 500 рядків):
 *  - команда бланка замовлення `desktop:supplier-offers:get` (сервер, а без зв'язку — копія прайсів);
 *  - фонове завантаження копії прайсів у окремий файл (cache/supplier-prices.db);
 *  - фото постачальників із нашого сховища — на диск головного ПК (cache/supplier-photos) і команда
 *    `desktop:supplier-offers:photo`, якою екран бере фото з диска (ПК менеджера — через локальну мережу).
 * На ПК менеджера нічого з цього не працює: команду він передає головному ПК, а завантаження не запускається.
 */
export interface SupplierOffersWiringDeps extends Pick<SupplierOffersRelayDeps, 'handle' | 'session' | 'isMainTill'> {
  link: () => ReturnType<SupplierOffersRelayDeps['link']> & { priceCopy: (query: Record<string, string>) => Promise<unknown> }
  /** Тека даних програми (%LOCALAPPDATA%\Forsage); null — ще не відома. */
  dataRoot: () => string | null
  /** Базу каси зараз не обслуговують (відновлення, перевірка) — тоді фонова робота чекає. */
  canSync: () => boolean
  /** Сервер сховища цієї збірки (ім'я сервера); null — невідомий, тоді фото не завантажуємо й не віддаємо. */
  photoHost?: () => string | null
  onEvent?: (event: string, details: Record<string, unknown>) => void
  /** 07.12.2026 (пакет 181): захищене сховище Windows — для доступів постачальників на головному ПК (supplierDirect/). */
  safeStorage?: ProtectedStorage
  /** Сітка націнок і округлення з налаштувань каси — ціна продажу живих рядків постачальника. */
  retailSettings?: () => SupplierRetailSettings | null
}

/** Запит завантаження → параметри адреси сервера. */
export function copyQuery(request: CopyRequest): Record<string, string> {
  if (request.mode === 'head') return { mode: 'head' }
  if (request.mode === 'full') return { mode: 'full', connection: request.connection, after: request.after }
  return { mode: 'changes', since: request.since, ...(request.cursor ? { u: request.cursor.u, c: request.cursor.c, e: request.cursor.e } : {}) }
}

export const SUPPLIER_PHOTO_CHANNEL = 'desktop:supplier-offers:photo'

export function wireSupplierOffers(deps: SupplierOffersWiringDeps): { runner: PriceCopyRunner; photos: PhotoMirrorRunner; reader: SupplierPriceCopyReader; close: () => void } {
  let store: PriceCopyStore | null = null
  let failed = false
  // Файл копії відкриваємо лише на головному ПК і лише коли він справді потрібен.
  const open = (): PriceCopyStore | null => {
    if (store || failed) return store
    const root = deps.dataRoot()
    if (!root || !deps.isMainTill()) return null
    try {
      // Прайси, повернуті з флешки разом із базою, беремо до відкриття файлу (priceCopyRestore.ts).
      if (adoptRestoredPrices(root)) deps.onEvent?.('price-copy-restored-from-flash', {})
      store = PriceCopyStore.open(root)
    } catch (error) {
      failed = true
      deps.onEvent?.('price-copy-open-failed', { error: error instanceof Error ? error.message : String(error) })
    }
    return store
  }
  const reader: SupplierPriceCopyReader = {
    search: (query, role) => {
      try {
        const current = open()
        if (!current || !copyReady(current)) return null
        const at = copyCheckedAt(current)
        return { offers: searchCopy(current, query, PURCHASE_ROLES.includes(role), at ?? new Date(0).toISOString()), at }
      } catch (error) {
        deps.onEvent?.('price-copy-search-failed', { error: error instanceof Error ? error.message : String(error) })
        return null
      }
    },
  }
  // 07.12.2026 (пакет 181, «програми повинні працювати напряму без версель»): доступи постачальників на головному ПК і
  // живий пошук Автотехнікса без сервера (supplierDirect/). Файл доступів — %LOCALAPPDATA%\Forsage\keys, не база каси.
  let access: SupplierAccessStore | null = null
  const accessStore = (): SupplierAccessStore | null => {
    if (access || !deps.safeStorage) return access
    const root = deps.dataRoot()
    if (!root) return null
    access = new SupplierAccessStore(root, deps.safeStorage)
    return access
  }
  const direct = new DirectSupplierSearch({
    access: () => deps.isMainTill() ? accessStore() : null,
    copy: () => { try { return open() } catch { return null } },
    retailSettings: () => { try { return deps.retailSettings?.() ?? null } catch { return null } },
    onEvent: deps.onEvent,
  })
  registerSupplierOffersRelay({ handle: deps.handle, session: deps.session, isMainTill: deps.isMainTill, link: deps.link,
    copy: () => deps.isMainTill() ? reader : null,
    direct: () => deps.isMainTill() && accessStore()?.get('autotechnics') ? direct : null })
  registerSupplierAccessChannels({ handle: deps.handle, session: deps.session, isMainTill: deps.isMainTill, store: accessStore,
    verify: (provider, value) => verifyAccess(provider, value), live: () => direct.status(),
    changed: provider => { if (provider === 'autotechnics') direct.reset() }, onEvent: deps.onEvent })
  const runner = new PriceCopyRunner({
    get store() { const current = open(); if (!current) throw new Error('Файл копії прайсів недоступний'); return current },
    fetch: request => deps.link().priceCopy(copyQuery(request)),
    canRun: () => deps.isMainTill() && deps.canSync() && deps.link().available() && open() !== null,
    onEvent: deps.onEvent,
  })
  // Перший крок — за дві хвилини після запуску: спершу каса відкривається й робить свою роботу.
  runner.start(2 * 60_000)
  const photoHost = () => { try { return deps.photoHost?.() ?? null } catch { return null } }
  // Фото з диска головного ПК: лише читання файлу з теки кешу; чужу адресу чи відсутній файл — null (екран бере з мережі).
  deps.handle(SUPPLIER_PHOTO_CHANNEL, (_event, input) => {
    deps.session()
    if (!deps.isMainTill()) return null
    return readLocalPhoto(deps.dataRoot(), (input as { url?: unknown } | null)?.url, photoHost())
  })
  const photos = new PhotoMirrorRunner({
    open: () => {
      const current = open(), root = deps.dataRoot()
      return current && root ? { store: current, root, host: photoHost(), onEvent: deps.onEvent } : null
    },
    // Фото качаються з нашого сховища без ключа ПК — досить, щоб це був головний ПК і базу не обслуговували.
    canRun: () => deps.isMainTill() && deps.canSync(),
    onEvent: deps.onEvent,
  })
  // Після прайсів: перша спроба — за п'ять хвилин після запуску.
  photos.start(5 * 60_000)
  return { runner, photos, reader, close: () => { runner.stop(); photos.stop(); store?.close(); store = null } }
}
