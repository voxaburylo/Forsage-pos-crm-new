import { expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { OrderExpectedDate } from './OrderExpectedDate'

const render = (expected_date:string, item_status='ordered') => renderToStaticMarkup(
  <OrderExpectedDate item={{expected_date, item_status, source_type:'supplier'}} now={new Date(2026,11,16,23,59)}/>)

it('treats the entire promised day as on time, hiding the estimate after receipt or cancellation', () => {
  expect(render('2026-12-15')).toContain('text-red-800')
  expect(render('2026-12-16')).toContain('16.12.2026')
  expect(render('2026-12-16')).not.toContain('text-red-800')
  expect(render('2026-12-17')).not.toContain('text-red-800')
  for(const state of ['arrived','handed','returned','canceled']) expect(render('2026-12-15',state)).toBe('')
  expect(render('2026-02-30')).toBe('')
})
