import { desktopBridge } from '@/lib/desktopBridge'
import { EMPTY_SELLER, loadSellerRequisites, saveSellerRequisites, type SellerRequisites } from './orderDocuments'

/**
 * 28.11.2026 (план замовлень, пакет 6): реквізити продавця для рахунку-фактури й видаткової накладної були лише в
 * пам'яті браузера одного ПК — на ПК менеджера документи друкувались без реквізитів. Тепер на касі вони лежать у
 * налаштуваннях магазину в базі головного ПК (shop_settings.seller_requisites; ПК менеджера читає їх через головний ПК).
 * Сервер це поле не приймає (лише дозволені ключі) — у вебі лишається копія цього пристрою, як і раніше.
 * Друк читає копію (loadSellerRequisites) синхронно, тому перед друком її оновлюємо з бази (refreshSellerRequisites).
 */
const FIELDS = Object.keys(EMPTY_SELLER) as Array<keyof SellerRequisites>

export function normalizeSellerRequisites(value: unknown): SellerRequisites | null {
  if (!value || typeof value !== 'object') return null
  const source = value as Record<string, unknown>
  const result = { ...EMPTY_SELLER }
  for (const field of FIELDS) result[field] = typeof source[field] === 'string' ? (source[field] as string).slice(0, 300) : ''
  return result
}

/** Реквізити з бази головного ПК (каса, ПК менеджера). Немає в базі — копія цього пристрою (і її переносимо в базу). */
export async function refreshSellerRequisites(): Promise<SellerRequisites> {
  const catalog = desktopBridge()?.catalog
  if (!catalog?.getSettings) return loadSellerRequisites()
  try {
    const settings = await catalog.getSettings() as { seller_requisites?: unknown } | null
    const shared = normalizeSellerRequisites(settings?.seller_requisites)
    if (shared) { saveSellerRequisites(shared); return shared }
    const local = loadSellerRequisites()
    // Раніше заповнені лише на цьому ПК — один раз кладемо в спільні налаштування, щоб бачили інші ПК.
    if (FIELDS.some(field => local[field].trim()) && catalog.updateSettings) await catalog.updateSettings({ seller_requisites: local })
    return local
  } catch {
    return loadSellerRequisites()
  }
}

/** Зберегти: на касі — у базу головного ПК (і копію пристрою), у вебі — як раніше, лише на цьому пристрої. */
export async function saveSharedSellerRequisites(value: SellerRequisites): Promise<{ shared: boolean }> {
  const normalized = normalizeSellerRequisites(value) ?? { ...EMPTY_SELLER }
  saveSellerRequisites(normalized)
  const update = desktopBridge()?.catalog?.updateSettings
  if (!update) return { shared: false }
  await update({ seller_requisites: normalized })
  return { shared: true }
}
