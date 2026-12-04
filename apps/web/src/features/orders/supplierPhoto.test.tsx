import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SupplierPhotoThumb } from './SupplierPhotoThumb'
import { localSupplierPhoto, resetSupplierPhotos, supplierPhotoSource } from './supplierPhoto'

const URL_A = 'https://zuhanlspejgizjbwbnda.supabase.co/storage/v1/object/public/supplier-photos/t/c/-150126s.jpg'
const LOCAL = 'data:image/jpeg;base64,/9j/4AAQ'
const bridge = (photo: (input: { url: string }) => Promise<{ data_url: string } | null>) => ({ supplierOffers: { get: async () => null, photo } })

describe('supplier photos in the order form come from the main PC first (04.12.2026)', () => {
  beforeEach(() => { resetSupplierPhotos() })

  it('takes the photo from the main PC disk and asks once per photo', async () => {
    const photo = vi.fn(async () => ({ data_url: LOCAL }))
    expect(await supplierPhotoSource(URL_A, bridge(photo))).toBe(LOCAL)
    expect(await supplierPhotoSource(URL_A, bridge(photo))).toBe(LOCAL)
    expect(photo).toHaveBeenCalledTimes(1)
    expect(photo).toHaveBeenCalledWith({ url: URL_A })
  })

  it('falls back to the network address when the main PC has no such photo yet, and asks again next time', async () => {
    const photo = vi.fn(async () => null as { data_url: string } | null)
    expect(await supplierPhotoSource(URL_A, bridge(photo))).toBe(URL_A)
    photo.mockResolvedValueOnce({ data_url: LOCAL })
    expect(await supplierPhotoSource(URL_A, bridge(photo))).toBe(LOCAL)
    expect(photo).toHaveBeenCalledTimes(2)
  })

  it('works in the web and on old builds without the command, and never shows a non-https address or a strange answer', async () => {
    expect(await supplierPhotoSource(URL_A, null)).toBe(URL_A)
    expect(await supplierPhotoSource(URL_A, { supplierOffers: { get: async () => null } })).toBe(URL_A)
    expect(await supplierPhotoSource('file:///C:/photos/1s.jpg', null)).toBeNull()
    expect(await supplierPhotoSource(null, null)).toBeNull()
    expect(await localSupplierPhoto(URL_A, bridge(async () => ({ data_url: 'javascript:alert(1)' })))).toBeNull()
    expect(await localSupplierPhoto(URL_A, bridge(async () => { throw new Error('ПК менеджера не бачить головний ПК') }))).toBeNull()
  })

  it('takes no room in the row until a photo is really there', () => {
    // Картинка з'являється лише після відповіді головного ПК; перший малюнок рядка — без неї й без порожнього місця.
    expect(renderToStaticMarkup(<SupplierPhotoThumb url={URL_A} title="Фільтр масляний s" />)).toBe('')
    expect(renderToStaticMarkup(<SupplierPhotoThumb url={null} title="Без фото" />)).toBe('')
  })
})
