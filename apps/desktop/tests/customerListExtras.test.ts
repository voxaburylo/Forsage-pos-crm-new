import { expect, test } from 'vitest'
import { carLabel, pickMainCar } from '../src/repositories/pos/customerListExtras'

const car = (vin: string | null, brand = 'Ford', model = 'Focus', year: number | null = 2012) => ({ customer_id: 'c', brand, model, year, vin })

test('main car is the one most often seen in the customer orders (owner, 06.12.2026)', () => {
  const cars = [car('WF0AAAAAAAAAAAAA1'), car('VF1BBBBBBBBBBBBB2', 'Renault', 'Megane', null), car(null, 'Opel', 'Astra')]
  expect(pickMainCar(cars, new Map([['VF1BBBBBBBBBBBBB2', 3], ['WF0AAAAAAAAAAAAA1', 1]]))?.brand).toBe('Renault')
  // VIN у замовленні могли записати малими літерами — порівнюємо без огляду на регістр (ключі вже великими).
  expect(pickMainCar([car('wf0aaaaaaaaaaaaa1')], new Map([['WF0AAAAAAAAAAAAA1', 2]]))?.vin).toBe('wf0aaaaaaaaaaaaa1')
})

test('without orders the first added car stays main, as before', () => {
  expect(pickMainCar([car('A'), car('B', 'Opel')], new Map())?.vin).toBe('A')
  expect(pickMainCar([], new Map())).toBe(null)
})

test('car label: make, model and year; nothing when the card has only a VIN', () => {
  expect(carLabel(car('X'))).toBe('Ford Focus (2012)')
  expect(carLabel(car('X', 'Renault', 'Megane', null))).toBe('Renault Megane')
  expect(carLabel(car('X', '', ''))).toBe(null)
  expect(carLabel(null)).toBe(null)
})
