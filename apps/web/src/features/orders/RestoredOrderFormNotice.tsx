import { Button } from '@/components/ui'

/**
 * Плашка над бланком НОВОГО замовлення, відкритим із незбереженої копії на пристрої (05.12.2026, пакет 170; правила —
 * orderFormDraft.ts → readOrderFormDraftSavedAt). Раніше такий бланк відкривався мовчки — здавалось, що артикул чи
 * назва «самі заповнились». «Почати нове» прибирає лише цю копію з пристрою; збережені замовлення не змінюються.
 */
export function restoredNoticeText(savedAt: number | null, now = Date.now()): string {
  if (!savedAt) return 'Відкрито незбережений бланк — його покинули без збереження.'
  const when = new Date(savedAt)
  const sameDay = new Date(now).toDateString() === when.toDateString()
  const time = when.toLocaleTimeString('uk-UA', { hour: '2-digit', minute: '2-digit' })
  const label = sameDay ? 'сьогодні о ' + time : when.toLocaleDateString('uk-UA', { day: '2-digit', month: '2-digit' }) + ' о ' + time
  return `Відкрито незбережений бланк (${label}) — його покинули без збереження.`
}

export function RestoredOrderFormNotice({ savedAt, onContinue, onStartNew }: { savedAt: number | null; onContinue: () => void; onStartNew: () => void }) {
  return (
    <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm" data-order-form-restored>
      <p className="text-amber-900">{restoredNoticeText(savedAt)}</p>
      <div className="flex gap-2">
        <Button size="sm" onClick={onStartNew} data-order-form-start-new>Почати нове</Button>
        <Button size="sm" variant="secondary" onClick={onContinue}>Продовжити цей</Button>
      </div>
    </div>
  )
}
