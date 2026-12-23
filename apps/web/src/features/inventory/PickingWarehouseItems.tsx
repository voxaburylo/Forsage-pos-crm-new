import { useEffect, useState } from 'react'
import { CheckCircle, CheckSquare, ClipboardList, ImageOff } from 'lucide-react'
import { CopyValue } from '@/components/CopyValue'
import { Button, Card } from '@/components/ui'
import { productApi } from '@/features/products/productApi'
import type { EnrichedOrderItem } from './pickingApi'
import { countLabel, unitsToScan } from './pickingCount'

/**
 * Позиції зі складу в збірці одного замовлення (30.11.2026; винесено з WarehousePicking.tsx разом із переробкою).
 * Для сканера й планшета: фото товару (звірити очима), комірка великим шрифтом, лічильник «2 з 4», кнопки під палець —
 * на вузькому екрані кнопка на всю ширину рядка.
 */

/** Фото карток для рядків збірки: по одному запиту на картку, лише коли замовлення відкрили. Немає фото чи зв'язку — без фото. */
export function usePickingPhotos(items: readonly EnrichedOrderItem[]): Record<string, string> {
  const ids = [...new Set(items.map(item => item.product_id).filter((id): id is string => Boolean(id)))].sort().join(',')
  const [photos, setPhotos] = useState<Record<string, string>>({})
  useEffect(() => {
    let cancelled = false
    setPhotos({})
    for (const id of ids ? ids.split(',') : []) {
      productApi.get(id).then(answer => {
        const url = String((answer.data as { photo_url?: string | null } | null)?.photo_url ?? '')
        if (!cancelled && url) setPhotos(current => ({ ...current, [id]: url }))
      }, () => undefined)
    }
    return () => { cancelled = true }
  }, [ids])
  return photos
}

export function PickingWarehouseItems({ items, counted, photos, onPick, onPickAll }: {
  items: EnrichedOrderItem[]
  counted: Readonly<Record<string, number>>
  photos: Readonly<Record<string, string>>
  onPick: (item: EnrichedOrderItem, picked: boolean) => void
  onPickAll: () => void
}) {
  const pending = items.filter(item => item.item_status === 'pending').length
  return (
    <div className="space-y-3" data-picking-warehouse>
      <div className="flex items-center justify-between gap-2">
        <h4 className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wider text-gray-800">
          <ClipboardList size={16} /> Позиції зі складу
        </h4>
        {pending > 0 && (
          <Button size="sm" variant="secondary" onClick={onPickAll} data-picking-all className="min-h-10 rounded-lg px-3 py-1.5 text-xs font-semibold">
            Позначити всі як зібрані
          </Button>
        )}
      </div>

      {items.length === 0 ? (
        <Card><p className="py-6 text-center text-sm text-gray-400">У цьому замовленні немає товарів зі складу</p></Card>
      ) : (
        <div className="space-y-2">
          {items.map(item => {
            const isPicked = item.item_status === 'arrived' || item.item_status === 'handed'
            const photo = item.product_id ? photos[item.product_id] : ''
            const progress = countLabel(item, counted)
            return (
              <div key={item.id} data-picking-item={item.id} data-picked={isPicked ? 'yes' : 'no'}
                className={`flex flex-col gap-3 rounded-xl border p-3 transition-all sm:flex-row sm:items-center sm:p-4 ${isPicked ? 'border-green-200 bg-green-50/50' : 'border-gray-200 bg-white hover:border-gray-300'}`}>
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  {photo
                    ? <img src={photo} alt="" data-picking-photo draggable={false} className="h-16 w-16 shrink-0 rounded-lg border border-gray-200 bg-white object-contain" />
                    : <span aria-hidden="true" className="flex h-16 w-16 shrink-0 items-center justify-center rounded-lg border border-dashed border-gray-200 bg-gray-50 text-gray-300"><ImageOff size={20} /></span>}
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold leading-snug text-gray-900 md:text-base">{item.name}</p>
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-gray-500">
                      {/* 05.12.2026 (огляд зручності): місце на полиці не заповнене в картках — це не помилка, червоним не лякаємо. */}
                      {item.storage_bin && <span className="rounded bg-yellow-100 px-2 py-0.5 text-sm font-bold text-yellow-900" data-picking-bin>Комірка: {item.storage_bin}</span>}
                      {item.sku && <CopyValue value={item.sku} label="Артикул" className="-my-3 md:-my-2">Артикул: <strong className="font-mono text-gray-700">{item.sku}</strong></CopyValue>}
                      <span>Кількість: <strong className="text-base text-gray-900">{item.qty} шт</strong></span>
                      {progress && <span data-picking-progress className="rounded bg-blue-50 px-2 py-0.5 font-semibold text-blue-800">{progress}</span>}
                      {progress && <strong className="text-amber-800">Ще {unitsToScan(item.qty) - counted[item.id]} шт.</strong>}
                    </div>
                  </div>
                </div>
                <div className="shrink-0">
                  {isPicked ? (
                    <Button variant="secondary" onClick={() => onPick(item, false)}
                      className="flex min-h-12 w-full items-center justify-center gap-1.5 border-none bg-green-100 px-4 text-sm font-semibold text-green-800 hover:bg-green-200 sm:w-auto">
                      <CheckCircle size={16} /> Зібрано · скасувати
                    </Button>
                  ) : (
                    <Button onClick={() => onPick(item, true)} data-picking-take
                      className="flex min-h-12 w-full items-center justify-center gap-1.5 bg-yellow-500 px-5 text-sm font-semibold text-black hover:bg-yellow-600 sm:w-auto">
                      <CheckSquare size={16} /> {progress ? 'Підтвердити всі ' + item.qty + ' шт.' : 'Взято зі складу'}
                    </Button>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
