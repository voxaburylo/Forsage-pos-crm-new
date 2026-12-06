import { Plus } from 'lucide-react'
import { Button } from '@/components/ui'

/**
 * Кнопка «Нове замовлення» в шапці списку замовлень (06.12.2026 винесено з OrdersPage.tsx — правило власника про великі файли).
 *
 * Огляд зручності 06.12.2026 («Виправляй все»): поруч із «Фото VIN / техпаспорта» (36 пікселів) ця кнопка була
 * 28 пікселів у сірій рамці — дві кнопки різної висоти. Тепер обидві однакові (h-9), без зайвої рамки.
 */
export function OrderNewButton({ onOpen }: { onOpen: () => void }) {
  return (
    <Button size="sm" icon={<Plus size={14} />} onClick={onOpen} title="Нове замовлення" className="h-9" data-order-new>
      <span className="hidden sm:inline">Нове замовлення</span><span className="sm:hidden">Нове</span>
    </Button>
  )
}
