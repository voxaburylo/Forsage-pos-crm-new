import { ChevronRight, User } from 'lucide-react'
import type { Customer } from '@/types/customer'
import { formatMoney } from '@/lib/utils'
import { vinMake } from './vinDecode'

/** Відсутній VIN не означає, що в гаражі порожньо. У старих відповідях немає й кількості. */
export function vehicleSummary(customer:Pick<Customer,'car_count'|'main_car'|'primary_vin'>):string {
  const vin=customer.primary_vin?.trim()
  const car=customer.main_car?.trim()
  if (vin) return (car || vinMake(vin) || 'Авто') + ' (' + vin.slice(0,6) + '…)'
  if (car) return car
  if (customer.car_count===0) return 'Немає авто'
  return customer.car_count && customer.car_count>0 ? 'Авто · '+customer.car_count : ''
}

export function OrderCustomerOption({customer,onSelect}:{customer:Customer;onSelect:(customer:Customer)=>void}) {
  const car=vehicleSummary(customer)
  return <button type="button" onClick={()=>onSelect(customer)} className="flex w-full items-center gap-2 px-3 py-3 text-left text-sm hover:bg-gray-50">
    <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-gray-50 text-gray-600"><User size={16}/></span>
    <span className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-1.5">
      <span className="min-w-0 break-words">
        <strong className="block text-base font-semibold text-gray-900">{customer.full_name?.trim() || customer.phone || 'Без імені'}</strong>
        {customer.full_name?.trim() && customer.full_name.trim() !== customer.phone && <span className="tabular-nums text-gray-600">{customer.phone}</span>}
      </span>
      <span className="flex min-w-0 flex-wrap items-center gap-1.5">
        {customer.debt_balance>0 && <span className="px-2 py-0.5 font-medium tabular-nums text-red-800">
          Борг {formatMoney(customer.debt_balance)}
        </span>}
        {car && <span className="break-words rounded bg-gray-100 px-2 py-1 text-gray-700">{car}</span>}
      </span>
    </span>
    <ChevronRight size={16} className="shrink-0 text-gray-500"/>
  </button>
}
