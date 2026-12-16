import { useEffect, useRef } from 'react'
import { ChevronUp, FileText, Truck } from 'lucide-react'
import { Button } from '@/components/ui'
import { refreshSellerRequisites } from './sellerRequisitesShared'
import { formatMoney } from '@/lib/utils'
import { ViberCopyButton } from './ViberCopyButton'

/* The same default action is used by the footer and Ctrl+Enter. */
export function orderFormMainAction(editing: boolean, draft: boolean): 'save' | 'order' {
  return !editing || draft ? 'order' : 'save'
}

export function OrderFormActions(props: {
  hasValidItems: boolean
  saving: boolean
  /** 29.11.2026 (план замовлень, пакет 2, п. 6): сума й кількість позицій — завжди на виду в панелі. */
  totalKop?: number
  toPayKop?: number
  dueChange?: number
  lineCount?: number
  isDesktop: boolean
  editing: boolean
  draft: boolean
  onPrint: (kind: 'invoice' | 'delivery' | 'form') => void
  /** Текст для Вайбера з поточних рядків бланка (orderViberText.ts). */
  viberText: () => string
  onSave: (action: 'save' | 'order') => void
}) {
  const { hasValidItems, saving, editing, draft, isDesktop, onPrint, viberText, onSave, totalKop, toPayKop, lineCount } = props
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
  const saveLabel = saving ? 'Збереження…' : editing ? 'Зберегти зміни' : 'Зберегти чернетку'
  const control = 'min-h-11 !px-3 !py-1 text-sm lg:min-h-9'
  const print = (kind: Parameters<typeof onPrint>[0]) => {
    if (documents.current) documents.current.open = false
    onPrint(kind)
  }
  const documents = useRef<HTMLDetailsElement>(null)
  return (
    <div className="sticky bottom-0 z-20 border-t border-gray-200 bg-white py-2" data-order-form-actions>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
          {totalKop !== undefined && (
            <p className="mr-auto text-sm tabular-nums text-gray-700 sm:mr-1" data-order-form-total>
              {toPayKop !== undefined ? 'До сплати' : 'Разом'}: <b className="text-base text-gray-900">{formatMoney(toPayKop ?? totalKop)}</b>{!isDesktop && lineCount ? <span className="text-gray-500"> · позицій: {lineCount}</span> : ''}
              {!!props.dueChange && <span data-order-due-change className="ml-1 whitespace-nowrap">({props.dueChange > 0 ? '+' : '−'}{formatMoney(Math.abs(props.dueChange))})</span>}
            </p>
          )}
          {hasValidItems && <ViberCopyButton size="sm" disabled={!hasValidItems} text={viberText} />}
          <details ref={documents} className={hasValidItems ? 'relative' : 'hidden'} data-order-form-more
            onKeyDown={event => { if (event.key === 'Escape') event.currentTarget.open = false }}
            onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false }}>
            <summary aria-label="Документи" title="Документи" className="flex min-h-11 min-w-11 cursor-pointer list-none items-center justify-center gap-2 rounded-lg border border-gray-200 px-3 text-sm font-medium text-gray-700 hover:bg-gray-50 lg:min-h-9">
              <FileText size={16} className="sm:hidden" />
              <span className="hidden sm:inline">Документи</span>
              <ChevronUp size={15} className="hidden sm:block" />
            </summary>
            <div className="absolute bottom-full right-0 z-10 mb-2 flex min-w-56 flex-col gap-1 rounded-lg border border-gray-200 bg-white p-2 shadow-md sm:left-0 sm:right-auto">
              <Button variant="secondary" icon={<FileText size={14} />} className={control} disabled={!hasValidItems} onClick={() => print('invoice')} title="Рахунок клієнту до оплати">Рахунок-фактура</Button>
              <Button variant="secondary" icon={<Truck size={14} />} className={control} disabled={!hasValidItems} onClick={() => print('delivery')} title="Документ при видачі товару">Видаткова накладна</Button>
              <Button variant="secondary" className={control} disabled={!hasValidItems} onClick={() => print('form')}>Бланк замовлення</Button>
            </div>
          </details>
        </div>
        {/* 03.12.2026: на телефоні «Чернетка» й «Оформити» — в один ряд на всю ширину (було по ряду на кнопку). */}
        <div className="flex w-full gap-2 sm:w-auto" title={hint} data-order-form-buttons>
          <Button className={control + ' flex-1 sm:flex-none'}
            variant={editing && !draft ? 'primary' : 'secondary'} disabled={!hasValidItems || saving} onClick={() => onSave('save')}
            aria-label={saveLabel} title={editing && !draft ? 'Ctrl+Enter' : hint}>
            <span className="sm:hidden">{saving ? saveLabel : editing ? 'Зберегти' : 'Чернетка'}</span>
            <span className="hidden sm:inline">{saveLabel}</span>
          </Button>
          {(!editing || draft) && <Button className={control + ' flex-1 sm:flex-none'}
            disabled={!hasValidItems || saving} onClick={() => onSave('order')} aria-label="Оформити замовлення" title={'Ctrl+Enter. ' + hint} data-order-form-submit>
            <span className="sm:hidden">Оформити</span>
            <span className="hidden sm:inline">Оформити замовлення</span>
          </Button>}
        </div>
      </div>
    </div>
  )
}
