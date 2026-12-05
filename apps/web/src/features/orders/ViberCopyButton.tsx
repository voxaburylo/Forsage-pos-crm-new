import { MessageCircle } from 'lucide-react'
import { Button } from '@/components/ui'
import { toast } from '@/components/ui/Toast'
import { copyViberText } from './orderViberText'

/**
 * Кнопка «Для Вайбера» (05.12.2026, пакет 170): копіює текст замовлення клієнту на узгодження цін
 * (VIN, авто, деталі з цінами, сума — без артикулів; правила — orderViberText.ts). Далі — вставити у Вайбер.
 */
export function ViberCopyButton({ text, disabled, size, compact }: { text: () => string; disabled?: boolean; size?: 'sm'; compact?: boolean }) {
  async function copy() {
    const value = text()
    if (await copyViberText(value)) toast.success('Скопійовано — вставте у Вайбер (Ctrl+V)')
    else toast.error('Не вдалося скопіювати. Спробуйте ще раз.')
  }
  return (
    <Button size={size} variant="secondary" icon={<MessageCircle size={14} />} disabled={disabled} onClick={() => { void copy() }}
      title="Скопіювати для Вайбера: VIN, авто, деталі з цінами й сума — без артикулів" data-order-viber-copy>
      <span className={compact ? 'hidden sm:inline' : undefined}>Для Вайбера</span>
    </Button>
  )
}
