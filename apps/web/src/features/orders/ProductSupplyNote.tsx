import { availableStock } from './orderUx'
import { availableText, boughtText } from './productSupply'
import { copyLabel } from './supplierOfferSearch'
import type { ProductSupply } from './useProductSupply'

const qtyText = (qty: number) => Number.isInteger(qty) ? String(qty) : qty.toFixed(2)

/**
 * Рядок «звідки товар» під позицією замовлення (11.12.2026): наш залишок (коли читали картку), у кого купували й у кого
 * товар є зараз. Нічого не знаємо — нічого не малюємо.
 */
export function ProductSupplyNote({ supply, showPurchase, className = '' }: { supply: ProductSupply | undefined; showPurchase: boolean; className?: string }) {
  if (!supply) return null
  const parts: Array<{ key: string; label: string; text: string }> = []
  if (supply.card) parts.push({ key: 'stock', label: 'На складі', text: qtyText(availableStock(supply.card)) + ' шт' })
  if (supply.card === null) parts.push({ key: 'gone', label: 'Картка', text: 'товару вже немає в базі (видалено або об’єднано)' })
  if (supply.bought?.length) parts.push({ key: 'bought', label: 'Купували', text: boughtText(supply.bought, showPurchase) })
  else if (supply.bought) parts.push({ key: 'bought', label: 'Купували', text: 'накладних на цей товар немає' })
  const copied = supply.available?.some(option => typeof option.copy_at === 'string')
  const fallback = !copied && typeof supply.copyAt === 'string' ? ` (${copyLabel(supply.copyAt)})` : ''
  if (supply.available?.length) parts.push({ key: 'now', label: copied || fallback ? 'У постачальників' : 'У постачальників зараз', text: availableText(supply.available, showPurchase) + fallback })
  else if (supply.available) parts.push({ key: 'now', label: fallback ? 'У постачальників' : 'У постачальників зараз', text: 'немає' + fallback })
  else if (supply.offline) parts.push({ key: 'now', label: 'У постачальників зараз', text: 'немає звʼязку — не перевірено' })
  if (!parts.length) return null
  return (
    <p className={`text-[13px] leading-5 text-gray-700 ${className}`} data-product-supply>
      {parts.map((part, index) => (
        <span key={part.key} data-product-supply-part={part.key}>
          {index > 0 && ' · '}<span className="text-gray-500">{part.label}:</span> {part.text}
        </span>
      ))}
    </p>
  )
}
