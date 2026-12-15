import { Car, Plus } from 'lucide-react'

/**
 * 05.12.2026 (огляд зручності, слово власника «Роби все»): у клієнта без авто блок «Оберіть автомобіль» займав пів екрана
 * («Немає прив'язаних автомобілів», «Додати новий автомобіль», «Пропустити вибір авто») і зсував пошук товару вниз.
 * Тепер на ПК — один рядок; на телефоні крок «Автомобіль» лишається окремим екраном, як був.
 */
export function OrderNoVehicleRow({ onAdd, onSkip }: { onAdd: () => void; onSkip: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-gray-200 bg-white px-3 py-1 text-sm" data-order-no-vehicle>
      <span className="flex items-center gap-2 text-gray-500"><Car size={16} className="text-gray-400" /> У клієнта немає авто</span>
      <button type="button" onClick={onAdd} className="flex min-h-11 items-center gap-1 rounded-lg px-2 font-medium text-gray-700 hover:bg-gray-50 lg:min-h-9">
        <Plus size={14} /> Додати авто
      </button>
      <button type="button" onClick={onSkip} className="min-h-11 rounded-lg px-2 font-medium text-gray-700 hover:bg-gray-50 lg:min-h-9">Без авто</button>
    </div>
  )
}
