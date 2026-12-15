import type { CustomerVehicle } from '@/types/customer'
import { cleanCustomerVin } from '@/features/customers/customerEntry'
import type { OrderLine } from './OrderLineRow'

export function savedVehicleByVin(list: CustomerVehicle[], value: string) {
  const vin = cleanCustomerVin(value)
  if (vin.length !== 17) return null
  const matches = list.filter(car => cleanCustomerVin(car.vin ?? '') === vin)
  return matches.length === 1 ? matches[0] : null
}

/** A delayed catalogue result may return after the manager removed a row or switched cars. */
export function canReplaceLine(row: OrderLine | undefined, target: OrderLine | undefined) {
  if (!row || !target || (row.item_status && row.item_status !== 'pending')) return false
  return (row === target || !!target.id && row.id === target.id || !!target.local_key && row.local_key === target.local_key)
    && row.product_id === target.product_id && row.sku === target.sku && row.name === target.name
}

export function orderEditSurplus(total: number, discount: number, paid: number) {
  return Math.max(0, paid - Math.max(0, total - discount))
}
