import { describe, expect, it, vi } from 'vitest'
const query = vi.hoisted(() => vi.fn())
vi.mock('../../db/pg.js', () => ({ pool: { query } }))
import { cardCodesFrom, linkedOfferCardCodes, type OfferCodes } from '../supplierCardCodes.js'

const offer = (over: Partial<OfferCodes>): OfferCodes => ({ number: 'OX 386 D', number_code: 'OX386D', brand: 'Mahle', barcode: '4009026510575',
  name: 'Фільтр масляний s', provider: 'omega', ...over })

// 04.12.2026: «артикули підставляти від постачальників усіх… внутрішні коди нам не потрібні».
describe('manufacturer article and factory code for our linked cards', () => {
  it('one number and one factory code from all suppliers; the number written as in the card name', () => {
    const codes = cardCodesFrom('p1', 'Фільтр масляний Opel MAHLE OX386D', [offer({}), offer({ number: 'OX386D', provider: 'autotechnics' })])
    expect(codes).toEqual({ program_product_id: 'p1', number: 'OX386D', brand: 'Mahle', barcode: '4009026510575' })
    // У назві номера немає — перший за постачальником (Автотехнікс дає номер з каталогу виробника).
    expect(cardCodesFrom('p1', 'Фільтр масляний s', [offer({}), offer({ number: 'OX386D', provider: 'autotechnics' })]).number).toBe('OX386D')
  })

  it('never guesses: two different numbers or two factory codes give nothing; a wrong part kind is not counted', () => {
    expect(cardCodesFrom('p1', 'Фільтр', [offer({}), offer({ number: 'OX 388 D', number_code: 'OX388D' })]).number).toBeNull()
    expect(cardCodesFrom('p1', 'Фільтр', [offer({}), offer({ barcode: '4009026999999' })]).barcode).toBeNull()
    // Колодки з тим самим номером не підставляють свій штрихкод у фільтр.
    const codes = cardCodesFrom('p1', 'Фільтр масляний MAHLE OX386D', [offer({}), offer({ name: 'Колодки гальмівні передні', barcode: '5012445834046' })])
    expect(codes).toEqual({ program_product_id: 'p1', number: 'OX 386 D', brand: 'Mahle', barcode: '4009026510575' })
    // Внутрішній «штрихкод» постачальника (не 8–14 цифр) — не заводський.
    expect(cardCodesFrom('p1', 'Фільтр', [offer({ barcode: 'ABC-s' })]).barcode).toBeNull()
  })

  it('pages by card id; the cursor moves past deleted cards so a short page is not taken for the end', async () => {
    const rows = [
      { product_id: '00000000-0000-4000-8000-000000000001', card_name: 'Фільтр MAHLE OX386D', alive: true, offers: [offer({})] },
      { product_id: '00000000-0000-4000-8000-000000000002', card_name: null, alive: false, offers: [offer({})] },
    ]
    query.mockResolvedValueOnce({ rows })
    const page = await linkedOfferCardCodes('t', null, 2)
    expect(page.cards.map(card => card.program_product_id)).toEqual(['00000000-0000-4000-8000-000000000001'])
    expect(page.next_after).toBe('00000000-0000-4000-8000-000000000002')
    expect(query.mock.calls[0][1]).toEqual(['t', null, 2])
    query.mockResolvedValueOnce({ rows: rows.slice(0, 1) })
    expect((await linkedOfferCardCodes('t', '00000000-0000-4000-8000-000000000000', 2)).next_after).toBeNull()
  })
})
