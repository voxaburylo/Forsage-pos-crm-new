import { describe, expect, it } from 'vitest'
import { cleanCustomerVin, customerPhoneInput, customerVehicleProblem } from './customerEntry'

describe('customer entry', () => {
  const empty = { brand: '', model: '', year: '', vin: '' }
  it.each([
    ['+380 (67) 123-45-67', '+380671234567'], ['067 123 45 67', '+380671234567'],
    [' 00123 ', '00123'], ['+48 123 456 789', '+48 123 456 789'],
  ])('handles pasted phone %s without destroying significant digits', (raw, wanted) => {
    expect(customerPhoneInput(raw)).toBe(wanted)
  })
  it('removes VIN spaces before counting and never silently truncates a long VIN', () => {
    const vin = cleanCustomerVin(' wvw zzz1kzaW 000001 ')
    expect(vin).toBe('WVWZZZ1KZAW000001')
    expect(customerVehicleProblem({ ...empty, vin })).toBeNull()
    expect(customerVehicleProblem({ ...empty, vin: vin + '1' })).toContain('17')
  })
  it('allows a phone-only customer and does not silently discard an orphan year or note', () => {
    expect(customerVehicleProblem(empty)).toBeNull()
    expect(customerVehicleProblem({ ...empty, year: '2014' })).toContain('VIN')
    expect(customerVehicleProblem({ ...empty, notes: '1.6' })).toContain('VIN')
    expect(customerVehicleProblem({ ...empty, brand: 'Škoda', year: '2014' })).toBeNull()
    expect(customerVehicleProblem({ ...empty, vin: '123', year: '2e03' })).toContain('рік')
  })
})
