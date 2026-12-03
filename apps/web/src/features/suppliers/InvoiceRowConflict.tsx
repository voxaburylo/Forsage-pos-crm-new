import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { Modal } from '@/components/ui'
import { toast } from '@/components/ui/Toast'
import { desktopBridge, desktopProductToProduct } from '@/lib/desktopBridge'
import type { Product } from '@/types/product'
import type { LineItem } from './invoiceFormModel'
import { conflictCardLabel, conflictReason, rowConflictCards, rowSkuForLookup, type RowConflictCard } from './invoiceRowConflictModel'

// Повна картка підвантажується, лише коли її відкрили (як у InvoiceRowCard.tsx).
const ProductEditor = lazy(() => import('@/features/products/ProductFormPage').then(module => ({ default: module.ProductEditor })))

/**
 * Кнопки в червоному рядку накладної, коли артикул чи штрихкод рядка тримає ІНША картка (03.12.2026, слово власника).
 *  • «Відкрити картку» — та сама повна картка; виправили й зберегли — рядок перевіряється ще раз.
 *  • «Забрати штрихкод» — код знімається з тієї картки (у її примітці лишається запис), рядок під час проведення ставить
 *    його своїй картці.
 *  • «Це той самий товар» — рядок приймається в ту картку.
 * Ціни ніде не знижуються; продаж нижче закупки, як і раніше, не пропустить каса.
 */
export function InvoiceRowConflict({ item, disabled, onChoose, onResolved }: {
  item: LineItem; disabled?: boolean; onChoose: (product: Product) => void; onResolved: () => void
}) {
  const [cards, setCards] = useState<RowConflictCard[] | null>(null)
  const [version, setVersion] = useState(0)
  const [open, setOpen] = useState<Product | null>(null)
  const [releasing, setReleasing] = useState(false)
  const changed = useRef(false)
  const busy = useRef(false)
  const sku = rowSkuForLookup(item), barcode = item.barcode?.trim() ?? ''

  useEffect(() => {
    const catalog = desktopBridge()?.catalog
    if (!catalog?.findByBarcode) { setCards([]); return }
    let alive = true
    Promise.all([
      sku && catalog.findBySku ? catalog.findBySku(sku).catch(() => null) : null,
      barcode ? catalog.findByBarcode(barcode).catch(() => null) : null,
    ]).then(([bySku, byBarcode]) => {
      if (!alive) return
      const found = rowConflictCards(item, bySku ? desktopProductToProduct(bySku) : null, byBarcode ? desktopProductToProduct(byBarcode) : null)
      setCards(found)
      // Після правки чужої картки артикул і штрихкод уже нічиї — червоне знімаємо, рядок можна проводити.
      if (changed.current && !found.length) { changed.current = false; toast.success('Конфлікт знято — проведіть накладну ще раз'); onResolved() }
    })
    return () => { alive = false }
    // item навмисно не в залежностях: шукаємо за кодами рядка, а не за кожною зміною кількості чи ціни.
  }, [sku, barcode, item.product_id, version])

  if (!cards?.length) return null
  const release = async (card: RowConflictCard) => {
    const releaseBarcode = desktopBridge()?.catalog.releaseBarcode
    if (!releaseBarcode) { toast.error('Оновіть програму на головному ПК: ця версія ще не вміє забирати штрихкод. Дані не змінено.'); return }
    if (!window.confirm(`Забрати штрихкод ${barcode} у картки «${card.product.name}»?\n\nУ тієї картки код зникне (у її примітці лишиться запис), а цей рядок під час проведення поставить його своєму товару.`)) return
    setReleasing(true)
    try {
      await releaseBarcode({ productId: card.product.id, barcode, toName: item.product_name })
      changed.current = true
      setVersion(value => value + 1)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Не вдалося забрати штрихкод')
    } finally { setReleasing(false) }
  }
  const close = () => {
    if (busy.current && !window.confirm('Зміни в картці не збережено. Закрити картку?')) return
    busy.current = false
    setOpen(null)
  }

  return (
    <div className="mt-1 space-y-1" data-invoice-row-conflict>
      {cards.map(card => (
        <div key={card.product.id} className="rounded-md bg-white px-2 py-1 font-medium text-gray-800">
          <div>{conflictReason(card, item)}</div>
          <div className="text-gray-500">{conflictCardLabel(card.product)}</div>
          <div className="mt-1 flex flex-wrap gap-1.5">
            <button type="button" disabled={disabled} onClick={() => setOpen(card.product)} data-conflict-open={card.product.id}
              className="rounded-md bg-yellow-400 px-2.5 py-1 text-[11px] font-semibold text-gray-900 hover:bg-yellow-500 disabled:opacity-40">
              Відкрити картку
            </button>
            {card.byBarcode && barcode && (
              <button type="button" disabled={disabled || releasing} onClick={() => void release(card)} data-conflict-release={card.product.id}
                className="rounded-md bg-white px-2.5 py-1 text-[11px] font-semibold text-gray-900 ring-1 ring-gray-300 hover:bg-gray-50 disabled:opacity-40">
                Забрати штрихкод у цієї картки
              </button>
            )}
            <button type="button" disabled={disabled} onClick={() => onChoose(card.product)} data-conflict-same={card.product.id}
              className="rounded-md bg-white px-2.5 py-1 text-[11px] font-semibold text-gray-900 ring-1 ring-gray-300 hover:bg-gray-50 disabled:opacity-40">
              Це той самий товар
            </button>
          </div>
        </div>
      ))}
      <Modal open={Boolean(open)} onClose={close} title="Картка товару" size="xl">
        {/* Вікно — портал, але події React ідуть і крізь портал: «Зберегти» картки не повинно надіслати накладну. */}
        <div onSubmit={event => event.stopPropagation()}>
          {open && (
            <Suspense fallback={<p className="py-6 text-center text-sm text-gray-500">Завантаження картки…</p>}>
              <ProductEditor embedded wide productId={open.id}
                onBusyChange={value => { busy.current = value }}
                onCancel={() => { busy.current = false; setOpen(null) }}
                onSaved={() => { busy.current = false; setOpen(null); changed.current = true; setVersion(value => value + 1) }} />
            </Suspense>
          )}
        </div>
      </Modal>
    </div>
  )
}
