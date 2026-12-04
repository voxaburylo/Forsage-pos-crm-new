import { desktopBridge, type ForsageDesktopBridge } from '@/lib/desktopBridge'

/**
 * Фото товару постачальника для бланка замовлення (04.12.2026, слово власника: «всі фото від Омеги також на
 * головному ПК», «програму робимо більш локальною»).
 *
 * Спершу — з диска головного ПК (програма на касі й на ПК менеджера через локальну мережу): працює без інтернету
 * й не витрачає трафік. На диску фото ще немає або це веб — звичайна адреса в мережі.
 */
type Bridge = Pick<ForsageDesktopBridge, 'supplierOffers'> | null
const MAX_REMEMBERED = 300
const remembered = new Map<string, Promise<string | null>>()

export function resetSupplierPhotos(): void { remembered.clear() }

/** Фото з диска головного ПК як data-адреса; null — на диску його немає або програма цього не вміє. */
export function localSupplierPhoto(url: string, bridge: Bridge = desktopBridge()): Promise<string | null> {
  const ask = bridge?.supplierOffers?.photo
  if (!ask) return Promise.resolve(null)
  const known = remembered.get(url)
  if (known) return known
  const asked = ask({ url }).then(
    answer => (answer && typeof answer.data_url === 'string' && answer.data_url.startsWith('data:image/') ? answer.data_url : null),
    () => null)
  if (remembered.size >= MAX_REMEMBERED) remembered.delete(remembered.keys().next().value as string)
  remembered.set(url, asked)
  // «Немає» не запам'ятовуємо: фото може довантажитись на головний ПК за кілька хвилин.
  void asked.then(value => { if (value === null && remembered.get(url) === asked) remembered.delete(url) })
  return asked
}

/** Що поставити в картинку: фото з диска головного ПК, інакше адреса в мережі (лише https). */
export async function supplierPhotoSource(url: string | null | undefined, bridge: Bridge = desktopBridge()): Promise<string | null> {
  if (!url) return null
  return (await localSupplierPhoto(url, bridge)) ?? (url.startsWith('https://') ? url : null)
}
