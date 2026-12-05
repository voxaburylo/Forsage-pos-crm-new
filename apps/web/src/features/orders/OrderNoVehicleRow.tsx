import { Car, Plus } from 'lucide-react'

/**
 * 05.12.2026 (огляд зручності, слово власника «Роби все»): у клієнта без авто блок «Оберіть автомобіль» займав пів екрана
 * («Немає прив'язаних автомобілів», «Додати новий автомобіль», «Пропустити вибір авто») і зсував пошук товару вниз.
 * Тепер на ПК — один рядок; на телефоні крок «Автомобіль» лишається окремим екраном, як був.
 */
export function OrderNoVehicleRow({ onAdd, onSkip }: { onAdd: () => void; onSkip: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-gray-100 bg-white px-4 py-2.5 text-sm shadow-sm" data-order-no-vehicle>
      <span className="flex items-center gap-2 text-gray-500"><Car size={16} className="text-gray-400" /> У клієнта немає авто</span>
      <button type="button" onClick={onAdd} className="flex items-center gap-1 font-semibold text-blue-600 hover:text-blue-700">
        <Plus size={14} /> Додати авто
      </button>
      <button type="button" onClick={onSkip} className="font-semibold text-gray-600 hover:text-gray-900">Без авто</button>
    </div>
  )
}
