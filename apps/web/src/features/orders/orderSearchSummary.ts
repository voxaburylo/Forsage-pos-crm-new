import { explicitMaker } from './orderMakerHint'
import { primaryPick, type OrderSearchRow } from './orderSearchRows'
import { bestWarehouse, compareOffers } from './orderSupplierRank'
import { codeKey } from './orderAvailabilityModel'
import { cardWithSource } from './orderLineSources'
import { kopecksToHryvnia } from '@/types/product'

/** Не обрізаємо частину довшого номера чи назви. Правило стосується лише відображення. */
export function partHeading(name: string, sku: string, brand = '') {
  const title = name.trim()
  const number = sku.trim()
  if (!number) return { head: title, detail: '' }
  const beforeNumber = title.indexOf(number) > 0 ? title.slice(0, title.indexOf(number)).trim() : ''
  const maker = brand.trim() || explicitMaker(title) || beforeNumber.match(/(?:^|\s)([A-Z][A-Z-]{2,})$/)?.[1] || ''
  const remove = (text: string, word: string) => {
    if (!word) return text
    const safe = word.replace(/[.*+?^$()|[\]{}\\]/g, '\\$&')
    return text.replace(new RegExp('(^|\\s)' + safe + '(?=$|[\\s,)])', 'iu'), ' ').trim()
  }
  const detail = remove(remove(title, number), maker).replace(/\s+/g, ' ')
  return { head: [maker, number].filter(Boolean).join(' '), detail }
}

export function resultSummary(row: OrderSearchRow, query: string, replacing: boolean) {
  const pick = primaryPick(row, replacing)
  const ours = pick?.kind === 'ours'
  const available = row.service || row.oursQty > 0
  const code = row.code || (row.name.split(/\s+/).find(word => codeKey(word) === codeKey(query)) ?? '')
  const heading = partHeading(row.name, code, row.brand)
  const choices = replacing ? [] : row.offers.filter(offer => offer.total_qty > 0 && bestWarehouse(offer)).sort(compareOffers)
  const offer = pick?.kind === 'offer' ? pick.pick.offer : null
  const product = ours ? pick.ours.product : null
  // Показуємо саме ціну й джерело дії «+», зокрема для нашої картки без залишку.
  const seeded = product && !available && !replacing && choices.length ? cardWithSource({
    name: product.name, sku: code, product_id: product.id, supplier_id: '', supplier_hint: '',
    source_type: 'supplier', sell_price: kopecksToHryvnia(product.retail_price),
    buy_price: kopecksToHryvnia(product.purchase_price ?? 0),
  }, choices) : null
  const chosen = offer ?? (seeded && choices.find(item => seeded.supplier_id ? item.supplier_id === seeded.supplier_id : item.supplier === seeded.supplier_hint))
  const other = choices.find(item => item.supplier !== chosen?.supplier)
  const sale = seeded ? Math.round(Number(seeded.sell_price) * 100) : offer ? Math.max(offer.retail_price, offer.purchase_price ?? 0) : row.price
  const purchase = chosen?.purchase_price ?? product?.purchase_price
  const store = row.service ? 'Послуга' : available ? row.oursQty + ' ' + (product?.unit ?? 'шт')
    : chosen?.supplier || (row.ours ? 'Немає' : 'Наявність невідома')
  return { ...heading, sale, purchase, other, available, store, lastPrice: !!row.ours && !available && !chosen,
    ...(!chosen?.live && chosen?.copy_at != null ? { copyAt: chosen.copy_at } : {}) }
}
