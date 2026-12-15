import { Plus } from 'lucide-react'
import { Button } from '@/components/ui'

/**
 * Кнопка «Нове замовлення» в шапці списку замовлень (06.12.2026 винесено з OrdersPage.tsx — правило власника про великі файли).
 *
 * Огляд зручності 06.12.2026 («Виправляй все»): поруч із «Фото VIN / техпаспорта» (36 пікселів) ця кнопка була
 * 28 пікселів у сірій рамці — дві кнопки різної висоти. Висота 36 пікселів на ПК і 44 на телефоні.
 */
export function OrderNewButton({ onOpen }: { onOpen: () => void }) {
  return (
    <Button variant="secondary" size="sm" icon={<Plus size={14} />} onClick={onOpen} title="Нове замовлення" className="h-11 md:h-9 max-sm:!px-2 !text-sm font-medium" data-order-new>
      <span className="hidden sm:inline">Нове замовлення</span><span className="sm:hidden">Нове</span>
    </Button>
  )
}
