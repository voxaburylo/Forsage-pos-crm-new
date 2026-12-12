import { describe, expect, it } from 'vitest'
import { printPageSize } from '../src/print/printPageSize'

describe('printPageSize — розмір паперу для друку', () => {
  it('документ A4 іде стандартною назвою, а не нестандартним розміром у мікронах', () => {
    expect(printPageSize(210, 297)).toEqual({ pageSize: 'A4', landscape: false })
  })

  it('A4 поперек — теж стандартна назва, з альбомною орієнтацією', () => {
    expect(printPageSize(297, 210)).toEqual({ pageSize: 'A4', landscape: true })
  })

  it('етикетка 58×40 лишається своїм розміром у мікронах, поперек — портретно з landscape', () => {
    expect(printPageSize(58, 40)).toEqual({ pageSize: { width: 40000, height: 58000 }, landscape: true })
  })

  it('чек 58 мм — свій розмір у мікронах', () => {
    expect(printPageSize(58, 200)).toEqual({ pageSize: { width: 58000, height: 200000 }, landscape: false })
  })
})
