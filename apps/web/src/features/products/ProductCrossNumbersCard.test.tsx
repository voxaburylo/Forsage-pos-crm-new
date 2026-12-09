import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { ProductCrossNumber } from './productApi'
import { ProductCrossNumbersCard, crossCountLabel } from './ProductCrossNumbersCard'

// 09.12.2026 (власник: «у картці товару навести порядок»): крос-номери — в одному місці, рівними рядками за брендами.
const cross = (id: string, number: string, brand: string | null, type: ProductCrossNumber['number_type'] = 'cross'): ProductCrossNumber =>
  ({ id, number, normalized_number: number, number_type: type, brand, source: 'Картка товару', is_verified: true, created_at: '' })
const numbers = [cross('1', 'W 67/1', 'MANN'), cross('2', '26300-35503', 'Hyundai', 'oe'), cross('3', '26300-35504', 'Hyundai', 'oe'), cross('4', 'OC90', null)]
const card = (patch: Partial<Parameters<typeof ProductCrossNumbersCard>[0]> = {}) => renderToStaticMarkup(
  <ProductCrossNumbersCard crossNumbers={numbers} canWrite loading={false} error="" disabled={false} saving={false}
    onRetry={() => {}} onAdd={async () => true} onRemove={() => {}} onCopy={() => {}} {...patch} />)

describe('cross numbers block of the product card', () => {
  it('one row per brand with the brand in its own column; numbers without a brand go last as «Інші»', () => {
    const html = card()
    expect(html.match(/data-cross-row/g)).toHaveLength(3)
    expect(html.match(/grid-cols-\[6\.5rem_minmax\(0,1fr\)\]/g)).toHaveLength(3)
    expect(html.indexOf('>MANN<')).toBeLessThan(html.indexOf('>Hyundai<'))
    expect(html.indexOf('>Hyundai<')).toBeLessThan(html.indexOf('>Інші<'))
    expect(html).toContain('Скопіювати всі номери за брендами')
    expect(html).toContain('4 номери')
  })

  it('the field for new numbers is hidden under «+ Додати номери»; the old duplicate list of related goods is gone', () => {
    const html = card()
    expect(html).toContain('+ Додати номери')
    expect(html).not.toContain('<textarea')
    expect(html).not.toContain('Пов’язані товари')
    expect(html.match(/title="Видалити номер"/g)).toHaveLength(4)
  })

  it('read only: numbers can be copied, but there is nothing to add or delete', () => {
    const html = card({ canWrite: false })
    expect(html).not.toContain('Додати номери')
    expect(html).not.toContain('Видалити номер')
    expect(html).toContain('title="Скопіювати номер"')
  })

  it('without brands — plain chips; empty — a short note; a failed read offers a retry outside the locked area', () => {
    expect(card({ crossNumbers: [cross('1', 'OC90', null)] })).not.toContain('grid-cols-[6.5rem')
    expect(card({ crossNumbers: [] })).toContain('Номерів ще немає.')
    const failed = card({ error: 'Не вдалося оновити крос-номери. Повторіть завантаження.', disabled: true })
    expect(failed).toContain('role="alert"')
    expect(failed.indexOf('Оновити номери')).toBeLessThan(failed.indexOf('<fieldset'))
  })

  it('counts numbers in Ukrainian', () => {
    expect([1, 2, 5, 11, 12, 21, 22, 25, 111].map(crossCountLabel)).toEqual(
      ['1 номер', '2 номери', '5 номерів', '11 номерів', '12 номерів', '21 номер', '22 номери', '25 номерів', '111 номерів'])
  })
})
