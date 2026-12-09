import { expect, it } from 'vitest'
import { categoryMatches } from './categorySearch'

it.each([
  ['Шини', 'Шины'], ['Інструмент ручний', 'инструмент ручной'],
  ['Выхлопная система', 'вихлопна'], ['Авто-компрессор', 'компресор'],
  ['Автомагнітола', 'магнитола'], ['Паливна система', 'топливная'],
  ['Електрика', 'электрика'], ['Охлаждающая жидкость', 'охолоджуюча'],
])('finds %s using %s without changing the actual folder', (name, query) => {
  expect(categoryMatches(name, query)).toBe(true)
  expect(categoryMatches(name, 'XYZ91')).toBe(false)
})
