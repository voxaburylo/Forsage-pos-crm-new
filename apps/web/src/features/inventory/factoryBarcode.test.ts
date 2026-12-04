import { beforeEach, describe, expect, it, vi } from 'vitest'

const get = vi.hoisted(() => vi.fn())
vi.mock('@/lib/api', () => ({ api: { get } }))
import { factoryCodeForItem, factoryKeysOf, factoryVia, lookupFactoryBarcode, looksLikeFactoryBarcode } from './factoryBarcode'

const answer = (barcode: string) => ({ data: { barcode, product_ids: ['p1'], articles: [
  { number: 'W 79', number_code: 'W79', brand: 'MANN-FILTER', name: 'Фільтр масляний s', supplier: 'Омега' },
  { number: 'W79', number_code: 'W79', brand: 'MANN', name: 'Фільтр', supplier: 'Автотехнікс' },
] } })

// 04.12.2026: «Підвʼяжи штрихкоди до товарів… збирати замовлення за штрихкодами».
describe('factory barcode lookup for picking', () => {
  beforeEach(() => get.mockReset())

  it('only 8–14 digits are a factory code; an article is not sent to the server', async () => {
    expect([looksLikeFactoryBarcode('4011558700508'), looksLikeFactoryBarcode('4011 5587-00508'), looksLikeFactoryBarcode('W79s'), looksLikeFactoryBarcode('1234567')])
      .toEqual([true, true, false, false])
    expect(await lookupFactoryBarcode('OC 90 s')).toBeNull()
    expect(get).not.toHaveBeenCalled()
  })

  it('gives the article keys and the linked cards, says how it was found, and asks the server once per code', async () => {
    get.mockResolvedValue(answer('4011558700508'))
    const keys = await lookupFactoryBarcode('4011558700508')
    expect(keys).toMatchObject({ productIds: ['p1'], articleCodes: ['W79'], via: 'за заводським штрихкодом: W 79 MANN-FILTER (Омега) і ще 1', barcode: '4011558700508' })
    await lookupFactoryBarcode('4011558700508')
    expect(get).toHaveBeenCalledTimes(1)
    expect(String(get.mock.calls[0][0])).toBe('/api/v1/supplier-offers/by-barcode?q=4011558700508')
  })

  // 04.12.2026: «внутрішні коди нам не потрібні» — картка позиції отримує заводський код і артикул виробника.
  it('the card of the found line gets the factory code and the article only when the code really is about it', () => {
    const keys = factoryKeysOf(answer('4011558700508').data)!
    expect(factoryCodeForItem({ product_id: 'p9', sku: 'w-79' }, keys)).toEqual({ number: 'W 79', barcode: '4011558700508' })
    // Картку сервер привʼязав за номером і брендом — код її, номер один.
    expect(factoryCodeForItem({ product_id: 'p1', sku: '78335' }, keys)).toEqual({ number: 'W 79', barcode: '4011558700508' })
    // Чужа картка з іншим артикулом і позиція без картки — нічого.
    expect(factoryCodeForItem({ product_id: 'p9', sku: 'OC 90 s' }, keys)).toBeNull()
    expect(factoryCodeForItem({ product_id: null, sku: 'W79' }, keys)).toBeNull()
  })

  it('no internet or an unknown code — nothing found, and a failure is not remembered', async () => {
    get.mockRejectedValueOnce(new Error('offline'))
    expect(await lookupFactoryBarcode('5906534021649')).toBeNull()
    get.mockResolvedValueOnce({ data: { barcode: '5906534021649', articles: [], product_ids: [] } })
    expect(await lookupFactoryBarcode('5906534021649')).toBeNull()
    expect(get).toHaveBeenCalledTimes(2)
    expect(factoryKeysOf(null)).toBeNull()
    expect(factoryVia([])).toBe('')
  })
})
