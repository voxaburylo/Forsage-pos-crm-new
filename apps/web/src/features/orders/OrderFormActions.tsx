import { useEffect } from 'react'
import { FileText, Truck } from 'lucide-react'
import { Button } from '@/components/ui'
import { refreshSellerRequisites } from './sellerRequisitesShared'

/**
 * Нижня панель бланка замовлення (винесено з OrderFormPage.tsx 28.11.2026, пакет 6 плану замовлень).
 * Рішення власника 27.11.2026: до оплати — рахунок-фактура, при видачі — видаткова накладна (акт не потрібен).
 * Тому обидва документи — окремими кнопками на виду, а бланк і текст для клієнта — у «Ще».
 */
export function OrderFormActions(props: {
  hasValidItems: boolean
  saving: boolean
  isDesktop: boolean
  editing: boolean
  draft: boolean
  onPrint: (kind: 'invoice' | 'delivery' | 'form') => void
  onCopyForClient: () => void
  onDetails: () => void
  onSave: (action: 'save' | 'order') => void
}) {
  const { hasValidItems, saving, isDesktop, editing, draft, onPrint, onCopyForClient, onDetails, onSave } = props
  // Реквізити продавця — спільні для ПК каси; друк читає копію, тож оновлюємо її при відкритті бланка.
  useEffect(() => { void refreshSellerRequisites() }, [])
  return (
    <div className="bg-white border border-gray-200 rounded-xl p-4 shadow-sm space-y-3 lg:sticky lg:bottom-4 z-10" data-order-form-actions>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" icon={<FileText size={14} />} disabled={!hasValidItems} onClick={() => onPrint('invoice')} title="Рахунок клієнту до оплати">
            Рахунок-фактура
          </Button>
          <Button variant="secondary" icon={<Truck size={14} />} disabled={!hasValidItems} onClick={() => onPrint('delivery')} title="Документ при видачі товару">
            Видаткова накладна
          </Button>
          <details className="relative">
            <summary className="cursor-pointer rounded-lg border border-gray-200 px-3 py-2 text-sm font-medium">Ще</summary>
            <div className="absolute bottom-full left-0 mb-2 min-w-56 rounded-xl border border-gray-200 bg-white p-2 shadow-lg flex flex-col gap-1">
              <Button variant="secondary" disabled={!hasValidItems} onClick={() => onPrint('form')}>Бланк замовлення</Button>
              <Button variant="secondary" disabled={!hasValidItems} onClick={onCopyForClient}>Копіювати для клієнта</Button>
            </div>
          </details>
        </div>
        <div className="flex gap-2 flex-wrap">
          {!isDesktop && <Button variant="secondary" onClick={onDetails}>До деталей</Button>}
          <Button variant={editing && !draft ? 'primary' : 'secondary'} disabled={!hasValidItems || saving} onClick={() => onSave('save')}>
            {saving ? 'Збереження…' : editing ? 'Зберегти зміни' : 'Зберегти чернетку'}
          </Button>
          {(!editing || draft) && <Button disabled={!hasValidItems || saving} onClick={() => onSave('order')}>
            Оформити замовлення
          </Button>}
        </div>
      </div>
      <p className="text-xs text-gray-500">
        {draft
          ? 'Чернетка товар не бронює. «Оформити замовлення» бронює складські позиції. Замовлення постачальнику менеджер робить окремо.'
          : 'Збереження оновлює бронь складських позицій. Замовлення постачальнику менеджер робить окремо.'}
      </p>
    </div>
  )
}
