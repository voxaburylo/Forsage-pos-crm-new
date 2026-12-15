import { MessageCircle } from 'lucide-react'
import { Button } from '@/components/ui'
import { toast } from '@/components/ui/Toast'
import { copyViberText } from './orderViberText'

/**
 * Кнопка «Для Вайбера» (05.12.2026, пакет 170): копіює текст замовлення клієнту на узгодження цін
 * (VIN, авто, деталі з цінами, сума — без артикулів; правила — orderViberText.ts). Далі — вставити у Вайбер.
 */
export function ViberCopyButton({ text, disabled, size, compact, car }: { text: () => string; disabled?: boolean; size?: 'sm'; compact?: boolean
  /** 10.12.2026: кнопка під одним авто замовлення на кілька авто (orderCars.ts) — номер авто. */
  car?: number }) {
  async function copy() {
    const value = text()
    if (await copyViberText(value)) toast.success('Скопійовано — вставте у Вайбер (Ctrl+V)')
    else toast.error('Не вдалося скопіювати. Спробуйте ще раз.')
  }
  return (
    <Button size={size} variant="secondary" icon={<MessageCircle size={16} />}
      className="min-h-11 min-w-11 !px-3 !py-1 !text-sm lg:min-h-9" aria-label={car ? 'Для Вайбера, авто ' + car : 'Для Вайбера'} disabled={disabled} onClick={() => { void copy() }}
      title={car ? `Скопіювати для Вайбера лише авто ${car}: VIN, модель, деталі з цінами й сума` : 'Скопіювати для Вайбера: VIN, авто, деталі з цінами й сума — без артикулів'}
      {...(car ? { 'data-order-car-viber': car } : { 'data-order-viber-copy': true })}>
      {compact ? <><span className="sm:hidden">Вайбер</span><span className="hidden sm:inline">Для Вайбера</span></> : <span className={size === 'sm' && !car ? 'hidden sm:inline' : ''}>Для Вайбера</span>}
    </Button>
  )
}
