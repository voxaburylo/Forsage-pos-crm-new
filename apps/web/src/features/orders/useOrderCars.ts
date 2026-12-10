import { useCallback, useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { carsFromVehicleInfo, newOrderCar, rowsWithoutCar, withCarForNewRows, type CarRow, type OrderExtraCar } from './orderCars'

/**
 * Авто бланка замовлення (10.12.2026, orderCars.ts): наступні авто й те, до якого авто йдуть нові товари.
 *
 * setItems — для всіх додавань і правок рядків: новий рядок (якого не було до зміни) потрапляє до вибраного авто.
 * setRawItems — лише для завантаження збереженого замовлення, копії бланка й повтору: там авто рядків уже відомі.
 */
export function useOrderCars<T extends CarRow>(setRawItems: Dispatch<SetStateAction<T[]>>) {
  const [extraCars, setExtraCars] = useState<OrderExtraCar[]>([])
  const [activeCar, setActiveCar] = useState<string | null>(null)
  const activeRef = useRef(activeCar)
  useLayoutEffect(() => { activeRef.current = activeCar })

  const setItems = useCallback<Dispatch<SetStateAction<T[]>>>(update => setRawItems(rows => {
    const next = typeof update === 'function' ? (update as (rows: T[]) => T[])(rows) : update
    return withCarForNewRows(rows, next, activeRef.current)
  }), [setRawItems])

  /** Додати авто; нові товари далі йдуть до нього. null — не вказано ні VIN, ні марку. */
  const addCar = useCallback((input: { vin: string; car: string }): OrderExtraCar | null => {
    const car = newOrderCar(input)
    if (!car) return null
    setExtraCars(list => [...list, car])
    activeRef.current = car.key
    setActiveCar(car.key)
    return car
  }, [])

  const updateCar = useCallback((key: string, input: { vin: string; car: string }): boolean => {
    const car = newOrderCar(input, key)
    if (!car) return false
    setExtraCars(list => list.map(item => item.key === key ? car : item))
    return true
  }, [])

  /** Прибрати авто: його позиції переходять до першого авто. */
  const removeCar = useCallback((key: string) => {
    setRawItems(rows => rowsWithoutCar(rows, key))
    setExtraCars(list => list.filter(item => item.key !== key))
    if (activeRef.current === key) { activeRef.current = null; setActiveCar(null) }
  }, [setRawItems])

  const chooseCar = useCallback((key: string | null) => { activeRef.current = key; setActiveCar(key) }, [])

  /** Авто збереженого замовлення; повертає «позиція → авто» для rowsWithCars. Нові товари — до першого авто. */
  const loadCars = useCallback((info: unknown) => {
    const { cars, carOf } = carsFromVehicleInfo(info)
    setExtraCars(cars)
    activeRef.current = null
    setActiveCar(null)
    return carOf
  }, [])

  /** Копія бланка на пристрої. Вибране авто, якого вже немає, — перше. */
  const restoreCars = useCallback((cars: OrderExtraCar[] | undefined, active: string | null | undefined) => {
    const list = Array.isArray(cars) ? cars : []
    const key = active && list.some(car => car.key === active) ? active : null
    setExtraCars(list)
    activeRef.current = key
    setActiveCar(key)
  }, [])

  return { extraCars, activeCar, setItems, addCar, updateCar, removeCar, chooseCar, loadCars, restoreCars }
}
