import { useEffect, useRef } from 'react'
import { FileText, Truck } from 'lucide-react'
import { Button } from '@/components/ui'
import { refreshSellerRequisites } from './sellerRequisitesShared'
import { formatMoney } from '@/lib/utils'

/**
 * Нижня панель бланка замовлення (винесено з OrderFormPage.tsx 28.11.2026, пакет 6 плану замовлень).
 * Рішення власника 27.11.2026: до оплати — рахунок-фактура, при видачі — видаткова накладна (акт не потрібен).
 * Тому обидва документи — окремими кнопками на виду, а бланк і текст для клієнта — у «Ще».
 *
 * 30.11.2026 (план замовлень, пакет А): панель НЕ була закріплена. Вона стояла всередині останнього розділу
 * («Завершення оформлення»), а «прилипання» діє лише в межах батьківського блока — тож панель з'являлась, тільки
 * коли долистаєш до кінця, і перекривала заголовок розділу. Тепер вона — останній елемент усієї форми
 * (OrderFormPage.tsx), один рядок заввишки: сума, документи, «Чернетка», «Оформити». Ctrl+Enter — головна дія.
 */
export function orderFormMainAction(editing: boolean, draft: boolean): 'save' | 'order' {
  return !editing || draft ? 'order' : 'save'
}

export function OrderFormActions(props: {
  hasValidItems: boolean
  saving: boolean
  /** 29.11.2026 (план замовлень, пакет 2, п. 6): сума й кількість позицій — завжди на виду в панелі. */
  totalKop?: number
  lineCount?: number
  isDesktop: boolean
  editing: boolean
  draft: boolean
  onPrint: (kind: 'invoice' | 'delivery' | 'form') => void
  onCopyForClient: () => void
  onDetails: () => void
  onSave: (action: 'save' | 'order') => void
}) {
  const { hasValidItems, saving, isDesktop, editing, draft, onPrint, onCopyForClient, onDetails, onSave, totalKop, lineCount } = props
  // Реквізити продавця — спільні для ПК каси; друк читає копію, тож оновлюємо її при відкритті бланка.
  useEffect(() => { void refreshSellerRequisites() }, [])

  // Ctrl+Enter з будь-якого поля бланка — головна дія панелі («Оформити замовлення» або «Зберегти зміни»).
  const latest = useRef({ ready: false, action: 'order' as 'save' | 'order', onSave })
  useEffect(() => { latest.current = { ready: hasValidItems && !saving, action: orderFormMainAction(editing, draft), onSave } })
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey) || event.repeat) return
      event.preventDefault()
      if (latest.current.ready) latest.current.onSave(latest.current.action)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const hint = draft
    ? 'Чернетка товар не бронює. «Оформити замовлення» бронює складські позиції. Замовлення постачальнику менеджер робить окремо.'
    : 'Збереження оновлює бронь складських позицій. Замовлення постачальнику менеджер робить окремо.'
  return (
    <div className="sticky bottom-0 z-20 rounded-xl border border-gray-200 bg-white px-3 py-2 shadow-[0_-6px_16px_-6px_rgba(0,0,0,0.18)] sm:px-4" data-order-form-actions>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="flex flex-wrap items-center gap-2">
          {totalKop !== undefined && (
            <p className="mr-1 whitespace-nowrap text-sm text-gray-700" data-order-form-total>
              Разом: <b className="text-base text-gray-900">{formatMoney(totalKop)}</b>{lineCount ? <span className="text-gray-500"> · позицій: {lineCount}</span> : ''}
            </p>
          )}
          <Button size="sm" variant="secondary" icon={<FileText size={14} />} disabled={!hasValidItems} onClick={() => onPrint('invoice')} title="Рахунок клієнту до оплати">
            <span className="hidden sm:inline">Рахунок-фактура</span><span className="sm:hidden">Рахунок</span>
          </Button>
          <Button size="sm" variant="secondary" icon={<Truck size={14} />} disabled={!hasValidItems} onClick={() => onPrint('delivery')} title="Документ при видачі товару">
            <span className="hidden sm:inline">Видаткова накладна</span><span className="sm:hidden">Накладна</span>
          </Button>
          <details className="relative">
            <summary className="cursor-pointer rounded-lg border border-gray-200 px-3 py-1.5 text-sm font-medium">Ще</summary>
            <div className="absolute bottom-full left-0 mb-2 min-w-56 rounded-xl border border-gray-200 bg-white p-2 shadow-lg flex flex-col gap-1">
              <Button variant="secondary" disabled={!hasValidItems} onClick={() => onPrint('form')}>Бланк замовлення</Button>
              <Button variant="secondary" disabled={!hasValidItems} onClick={onCopyForClient}>Копіювати для клієнта</Button>
            </div>
          </details>
        </div>
        <div className="flex gap-2 flex-wrap" title={hint}>
          {!isDesktop && <Button variant="secondary" onClick={onDetails}>До деталей</Button>}
          <Button variant={editing && !draft ? 'primary' : 'secondary'} disabled={!hasValidItems || saving} onClick={() => onSave('save')}
            title={editing && !draft ? 'Ctrl+Enter' : hint}>
            {saving ? 'Збереження…' : editing ? 'Зберегти зміни' : 'Зберегти чернетку'}
          </Button>
          {(!editing || draft) && <Button disabled={!hasValidItems || saving} onClick={() => onSave('order')} title={'Ctrl+Enter. ' + hint} data-order-form-submit>
            Оформити замовлення
          </Button>}
        </div>
      </div>
    </div>
  )
}
