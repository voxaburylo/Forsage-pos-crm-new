import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { PRODUCT_PHOTO_PATH, uploadCardPhoto } from '../src/link/cardPhotoUpload'
import { isAssistantRequest } from '../src/link/tillDeviceLink'

const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')

// 02.12.2026 (власник: «з вебу й ПК менеджера не прикріплюються фото до товару»): фото картки головний ПК передає на сервер
// своїм ключем; ПК менеджера своїх ключів не має — його «зберегти фото» і так виконує головний ПК.
describe('card photos go to the cloud through the main PC', () => {
  const session = { id: 'staff-1', role: 'manager' }
  it('sends the bytes with the employee role and gives back the https address', async () => {
    const assistant = vi.fn(async () => ({ status: 200, content_type: 'application/json', text: JSON.stringify({ data: { url: 'https://cloud.example/cards/t/p/a.webp' } }) }))
    const url = await uploadCardPhoto({ available: () => true, assistant }, session, 'p1', Buffer.from([1, 2, 3]))
    expect(url).toBe('https://cloud.example/cards/t/p/a.webp')
    expect(assistant).toHaveBeenCalledWith({ method: 'POST', path: PRODUCT_PHOTO_PATH, role: 'manager', staffId: 'staff-1', body: JSON.stringify({ folder: 'p1', data_base64: 'AQID' }) })
    expect(isAssistantRequest('POST', '/product-photo')).toBe(true)
    expect(isAssistantRequest('GET', '/product-photo')).toBe(false)
  })
  it('no key, no internet, a refusal or a strange answer — null, and the photo is saved on the disk as before', async () => {
    const never = vi.fn()
    expect(await uploadCardPhoto({ available: () => false, assistant: never }, session, 'p', Buffer.from('s'))).toBeNull()
    expect(never).not.toHaveBeenCalled()
    for (const answer of [{ status: 422, text: '{}' }, { status: 200, text: 'not json s' }, { status: 200, text: JSON.stringify({ data: { url: 'file:///C:/a.jpg' } }) }]) {
      expect(await uploadCardPhoto({ available: () => true, assistant: async () => ({ content_type: '', ...answer }) }, session, 'p', Buffer.from('s'))).toBeNull()
    }
    expect(await uploadCardPhoto({ available: () => true, assistant: async () => { throw new Error('offline') } }, session, 'p', Buffer.from('s'))).toBeNull()
  })
  it('the main PC tries the cloud first and keeps the disk as the offline fallback', () => {
    const main = read('../src/main.ts').replace(/\r\n/g, '\n')
    expect(main).toContain("    if (isMainTill()) {\n      const cloud = await uploadCardPhoto(getTillDeviceLink(), requireDesktopSession(), safeFolder, bytes)\n      if (cloud) return cloud\n    }")
  })
})
