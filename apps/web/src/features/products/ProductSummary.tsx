import { Fragment, type ReactNode } from 'react'
import { AlertTriangle, CheckCircle, XCircle } from 'lucide-react'
import type { Product } from '@/types/product'
import { availableStock, kopecksToHryvnia, stockStatus } from '@/types/product'
import { Badge, Card } from '@/components/ui'
import { CopyValue } from '@/components/CopyValue'
import { visibleSku } from './visibleSku'

/**
 * 09.12.2026 (власник: «у картці товару навести порядок, вирівняти, зручно й приємно»): головне — одразу під назвою,
 * одним блоком: є чи нема, скільки доступно (на полиці, у резерві, мінімум), ціна, закупка й маржа, комірка,
 * кнопки друку й резерву. Раніше це було розкидано: залишок і маржа — нижче форми, резерв і друк — у різних місцях.
 */
export function StockBadge({ product }: { product: Product }) {
  const status = stockStatus(product)
  const reserved = Number(product.qty_reserved ?? 0)
  const map = {
    ok: { color: 'green' as const, icon: <CheckCircle size={14} aria-hidden="true" />, label: 'Є в наявності' },
    low: { color: 'orange' as const, icon: <AlertTriangle size={14} aria-hidden="true" />, label: 'Мало' },
    out: { color: 'red' as const, icon: <XCircle size={14} aria-hidden="true" />,
      label: reserved > 0 && reserved > product.qty_on_hand ? 'Бракує для резервів'
        : reserved > 0 && reserved === Number(product.qty_on_hand) ? 'Усе в резерві' : 'Нема' },
  }
  const { color, icon, label } = map[status]
  // Значок і слово — в одному рядку: Badge має inline-block, а іконка (svg) без внутрішнього flex ставала над словом.
  return (
    <Badge color={color} className="text-sm px-3 py-1">
      <span className="inline-flex items-center gap-1 whitespace-nowrap">{icon}{label}</span>
    </Badge>
  )
}

type StockFields = Pick<Product, 'qty_on_hand' | 'reorder_point' | 'unit'> & Partial<Pick<Product, 'qty_available' | 'qty_reserved'>>

/** «Доступно 2 шт · на полиці 3 шт · у резерві 1 шт · мінімум 2 шт»: «на полиці» — лише коли відрізняється від доступного. */
export function stockParts(product: StockFields): string[] {
  const unit = product.unit ? ' ' + product.unit : ''
  const available = availableStock(product)
  const parts = ['Доступно ' + available + unit]
  if (Number(product.qty_on_hand) !== Number(available)) parts.push('на полиці ' + product.qty_on_hand + unit)
  if (Number(product.qty_reserved) > 0) parts.push('у резерві ' + product.qty_reserved + unit)
  if (Number(product.reorder_point) > 0) parts.push('мінімум ' + product.reorder_point + unit)
  return parts
}

/** Маржа — як у колишньому блоці «Маржа»: ціна мінус закупка і частка від ціни. Без закупки — не показуємо. */
export function marginText(product: Pick<Product, 'retail_price' | 'purchase_price'>): string | null {
  if (!(product.purchase_price > 0)) return null
  const percent = product.retail_price > 0 ? Math.round((1 - product.purchase_price / product.retail_price) * 100) + '%' : '—'
  return 'маржа ' + kopecksToHryvnia(product.retail_price - product.purchase_price) + ' ₴ (' + percent + ')'
}

export function ProductSummary({ product, canSeeMargin, actions, note }: {
  product: Product
  /** Закупку й маржу бачить роль або той, кому власник увімкнув «Бачить закупівельні ціни». */
  canSeeMargin: boolean
  /** Кнопки друку й резерву — їх дії живуть на сторінці картки. */
  actions?: ReactNode
  note?: ReactNode
}) {
  const margin = canSeeMargin ? marginText(product) : null
  return (
    <Card padding="sm">
      <div className="space-y-3" data-product-summary>
      {/* У шапці телефона назва обрізана — тут вона повністю (24.12.2026). */}
      <p className="text-base font-semibold leading-snug text-gray-950 [overflow-wrap:anywhere] md:hidden">{product.name}</p>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-1 text-sm text-gray-700">
        <span className="inline-flex min-w-0 items-center gap-1">Артикул {visibleSku(product.sku)
          ? <CopyValue value={product.sku} label="Артикул"><strong className="min-w-0 break-words font-mono text-base text-gray-950">{product.sku}</strong></CopyValue>
          : <strong className="text-gray-950">—</strong>}</span>
        {product.storage_bin && <span className="min-w-0 break-words">Комірка <strong className="font-mono text-base text-gray-950">{product.storage_bin}</strong></span>}
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <StockBadge product={product} />
        {product.is_active === false && <Badge color="red">🚫 Неактивний</Badge>}
        <p className="flex flex-wrap gap-x-2 text-sm text-gray-700">
          {stockParts(product).map((part, index) => (
            <Fragment key={index}>
              {index > 0 && <span className="text-gray-300" aria-hidden="true">·</span>}
              <span className={index === 0 ? 'text-base font-semibold text-gray-900' : ''}>{part}</span>
            </Fragment>
          ))}
        </p>
      </div>
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <span className="text-2xl font-bold text-gray-950">{kopecksToHryvnia(product.retail_price)} ₴</span>
        {canSeeMargin && <span className="text-sm text-gray-600">закупка {kopecksToHryvnia(product.purchase_price)} ₴</span>}
        {margin && <span className={`text-sm font-semibold ${product.retail_price < product.purchase_price ? 'text-red-700' : 'text-green-700'}`}>{margin}</span>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      {note}
      </div>
    </Card>
  )
}
