import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { ProductPhotoUpload, compressToJpeg, readClipboardImage, uploadToStorage, uploadViaServer } from './ProductPhotoUpload'

const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')

const { savePhoto, runtime, upload } = vi.hoisted(() => ({ savePhoto: vi.fn(), runtime: { desktop: true }, upload: vi.fn() }))
vi.mock('@/lib/desktopBridge', () => ({ desktopBridge: () => ({ catalog: { savePhoto } }), isDesktopRuntime: () => runtime.desktop }))
vi.mock('@/lib/supabase', () => ({ supabase: {
  auth: { getSession: async () => ({ data: { session: { access_token: 'test-session' } } }) },
  storage: { from: (bucket: string) => ({
  upload: (path: string, blob: Blob, options: unknown) => upload(bucket, path, blob, options),
  getPublicUrl: (path: string) => ({ data: { publicUrl: 'https://cloud.example/' + bucket + '/' + path } }),
}) } } }))

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); savePhoto.mockReset(); upload.mockReset(); runtime.desktop = true })

describe('product photo uploads', () => {
  it('sends a web photo through the real API guard with the browser session', async () => {
    runtime.desktop = false
    const url = 'https://cloud.example/cards/product-1.jpg'
    const send = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => Response.json({ data: { url } }))
    vi.stubGlobal('fetch', send)
    await expect(uploadToStorage(new Blob([new Uint8Array([1, 2, 3])]), 'product-1')).resolves.toBe(url)
    expect(send).toHaveBeenCalledOnce()
    const [path, init] = send.mock.calls[0]
    expect(String(path)).toMatch(/\/api\/v1\/product-photo$/)
    expect(init?.method).toBe('POST')
    expect(JSON.parse(String(init?.body))).toEqual({ folder: 'product-1', data_base64: 'AQID' })
    const headers = new Headers(init?.headers)
    expect(headers.get('Authorization')).toBe('Bearer test-session')
    expect(headers.has('X-Forsage-Client')).toBe(false)
    expect(savePhoto).not.toHaveBeenCalled()
  })
  // 30.11.2026 (власник: «у веб-версії не можу завантажити фото ні з файлу, ні з буфера»): веб, відкритий через головний
  // ПК, теж має savePhoto — фото їхало на диск ПК і поверталось адресою file:///C:/…, якої браузер не покаже.
  // 02.12.2026 (власник: «з вебу не прикріплюються фото»): з браузера в сховище за добу не дійшло жодного запиту — тепер фото
  // кладе сервер (POST /api/v1/product-photo), а в картку йде https-адреса; диск головного ПК у вебі не використовується.
  it('in the web the photo goes through the server and the card gets an https address, never a file on the main PC', async () => {
    runtime.desktop = false
    const post = vi.fn(async (_path: string, _body: unknown) => ({ data: { url: 'https://cloud.example/product-photos/cards/t/product-1/abc.webp' } }))
    const url = await uploadViaServer(new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }), 'product-1', post)
    expect(savePhoto).not.toHaveBeenCalled()
    expect(upload).not.toHaveBeenCalled()
    expect(post).toHaveBeenCalledWith('/api/v1/product-photo', { folder: 'product-1', data_base64: 'AQID' })
    expect(url).toBe('https://cloud.example/product-photos/cards/t/product-1/abc.webp')
    // Тека — лише безпечні знаки; відповідь без https-адреси — помилка, а не порожнє фото.
    await uploadViaServer(new Blob(['s']), 'tmp_a/../b c', post)
    expect((post.mock.calls[1][1] as { folder: string }).folder).toBe('tmp_a____b_c')
    await expect(uploadViaServer(new Blob(['s']), 'p', async () => ({ data: { url: 'file:///C:/x.jpg' } }))).rejects.toThrow('адресу фото')
    expect(read('./ProductPhotoUpload.tsx')).toContain('return uploadViaServer(blob, folder)')
  })
  it('uses local storage and transfers the actual bytes', async () => {
    savePhoto.mockResolvedValue('file:///C:/photos/image.jpg')
    const blob = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' })
    expect(await uploadToStorage(blob, 'product-1')).toBe('file:///C:/photos/image.jpg')
    expect(savePhoto.mock.calls[0][0]).toBe('product-1')
    expect([...new Uint8Array(savePhoto.mock.calls[0][1])]).toEqual([1, 2, 3])
  })
  it('propagates a local permission/save error instead of silently switching to the internet', async () => {
    savePhoto.mockRejectedValue(new Error('Недостатньо прав'))
    await expect(uploadToStorage(new Blob(['photo']), 'p')).rejects.toThrow('Недостатньо прав')
    expect(savePhoto).toHaveBeenCalledOnce()
  })
  it('rejects non-images, empty images and oversized images before decoding', async () => {
    await expect(compressToJpeg(new Blob(['not a picture'], { type: 'text/plain' }))).rejects.toThrow('зображення')
    await expect(compressToJpeg(new Blob([], { type: 'image/jpeg' }))).rejects.toThrow('порожнім')
    await expect(compressToJpeg({ type: 'image/jpeg', size: 21 * 1024 * 1024 } as Blob)).rejects.toThrow('20 МБ')
  })
  it('all photo controls are non-submit buttons and the preview matches the persisted single-photo model', () => {
    const html = renderToStaticMarkup(<ProductPhotoUpload currentPhotoUrl="file:///photo.jpg" onPhotoUrl={() => {}} />)
    const buttons = html.match(/<button[^>]*>/g) ?? []
    expect(buttons).toHaveLength(4)
    for (const button of buttons) expect(button).toContain('type="button"')
    expect(html).not.toContain('multiple')
    expect(html).toContain('src="file:///photo.jpg"')
    const disabled = renderToStaticMarkup(<ProductPhotoUpload disabled onPhotoUrl={() => {}} />)
    for (const button of disabled.match(/<button[^>]*>/g) ?? []) expect(button).toContain('disabled=""')
  })
  // 09.12.2026 (власник: «у картці товару навести порядок»): у картці — спершу фото, під ним маленькі «Файл», «Камера», «Вставити».
  it('compact card photo: the picture first, then three small buttons; paste keeps its full name', () => {
    const html = renderToStaticMarkup(<ProductPhotoUpload compact currentPhotoUrl="file:///photo.jpg" onPhotoUrl={() => {}} />)
    expect(html).toContain('data-photo-compact')
    expect(html.indexOf('alt="Фото товару"')).toBeLessThan(html.indexOf('> Файл</button>'))
    for (const label of ['> Файл</button>', '> Камера</button>', '> Вставити</button>']) expect(html).toContain(label)
    expect(html).toContain('aria-label="Вставити з буфера"')
    expect(html).toContain('aria-label="Прибрати фото"')
    expect(html).not.toContain('Обрати або перетягнути фото')
    expect(html).not.toContain('Зробити фото</button>')
    for (const button of html.match(/<button[^>]*>/g) ?? []) expect(button).toContain('type="button"')
    const empty = renderToStaticMarkup(<ProductPhotoUpload compact onPhotoUrl={() => {}} disabled />)
    expect(empty).not.toContain('<img')
    expect(empty).not.toContain('Прибрати фото')
    for (const button of empty.match(/<button[^>]*>/g) ?? []) expect(button).toContain('disabled=""')
    // Пошуку фото з ШІ в картці немає (слово власника 09.12.2026) — він лишився в «Сайт → Товари → Фото».
    expect(read('./ProductFormPage.tsx')).not.toContain('PhotoAiCardButton')
    expect(read('./ProductFormPage.tsx')).toMatch(/<ProductPhotoUpload\s+compact\s/)
  })
})

describe('clipboard preparation', () => {
  function clipboard(read: () => Promise<unknown>) {
    vi.stubGlobal('navigator', { clipboard: { read } })
    vi.useFakeTimers()
  }
  it('selects an image and releases the deadline after success', async () => {
    const blob = new Blob(['photo'], { type: 'image/png' })
    clipboard(async () => [{ types: ['text/plain'] }, { types: ['image/png'], getType: async () => blob }])
    expect(await readClipboardImage()).toBe(blob)
    expect(vi.getTimerCount()).toBe(0)
  })
  it('reports a clipboard without images', async () => {
    clipboard(async () => [{ types: ['text/plain'] }])
    await expect(readClipboardImage()).rejects.toThrow('немає зображення')
    expect(vi.getTimerCount()).toBe(0)
  })
  it.each(['read', 'getType'])('releases the deadline on %s failure', async (stage) => {
    clipboard(async () => {
      if (stage === 'read') throw Error('permission denied')
      return [{ types: ['image/png'], getType: async () => { throw Error('permission denied') } }]
    })
    await expect(readClipboardImage()).rejects.toThrow('permission denied')
    expect(vi.getTimerCount()).toBe(0)
  })
  it('times out a stalled read and never reads the image after the late reply', async () => {
    let resolve!: (value: unknown) => void
    clipboard(() => new Promise((done) => { resolve = done }))
    const result = expect(readClipboardImage()).rejects.toThrow('Немає відповіді')
    await vi.advanceTimersByTimeAsync(3000); await result
    const getType = vi.fn()
    resolve([{ types: ['image/png'], getType }])
    await Promise.resolve()
    expect(getType).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })
  it('also times out getType and ignores its late result', async () => {
    let resolve!: (value: Blob) => void
    clipboard(async () => [{ types: ['image/png'], getType: () => new Promise<Blob>((done) => { resolve = done }) }])
    const result = expect(readClipboardImage()).rejects.toThrow('Немає відповіді')
    await vi.advanceTimersByTimeAsync(3000); await result
    resolve(new Blob(['late']))
    await Promise.resolve()
    expect(vi.getTimerCount()).toBe(0)
  })
  it('aborts waiting on clipboard data immediately when leaving the card', async () => {
    const controller = new AbortController()
    clipboard(async () => [{ types: ['image/png'], getType: () => new Promise(() => {}) }])
    const result = expect(readClipboardImage(controller.signal)).rejects.toThrow('скасовано')
    await Promise.resolve()
    controller.abort(); await result
    expect(vi.getTimerCount()).toBe(0)
  })
  it('does not open the clipboard if the request has already been cancelled', () => {
    const read = vi.fn()
    clipboard(read)
    const controller = new AbortController(); controller.abort()
    expect(() => readClipboardImage(controller.signal)).toThrow()
    expect(read).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('image conversion', () => {
  function mockImage(mode: 'load' | 'error' | 'hang') {
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test-photo')
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    const fillRect = vi.fn(), drawImage = vi.fn()
    const ctx = { fillStyle: '', fillRect, drawImage }
    const jpeg = new Blob(['jpeg'], { type: 'image/jpeg' })
    const canvas = { width: 0, height: 0, getContext: () => ctx, toBlob: (done: (blob: Blob) => void) => done(jpeg) }
    vi.stubGlobal('document', { createElement: () => canvas })
    vi.stubGlobal('Image', class {
      width = 2400; height = 1200
      onload: (() => void) | null = null
      onerror: (() => void) | null = null
      set src(_value: string) {
        queueMicrotask(() => { if (mode === 'load') this.onload?.(); if (mode === 'error') this.onerror?.() })
      }
    })
    return { revoke, canvas, ctx, jpeg }
  }
  it('resizes and fills transparency white before JPEG conversion, then releases the object URL', async () => {
    const { revoke, canvas, ctx, jpeg } = mockImage('load')
    expect(await compressToJpeg(new Blob(['png'], { type: 'image/png' }))).toBe(jpeg)
    expect([canvas.width, canvas.height]).toEqual([1200, 600])
    expect(ctx.fillStyle).toBe('#fff')
    expect(ctx.fillRect).toHaveBeenCalledWith(0, 0, 1200, 600)
    expect(revoke).toHaveBeenCalledOnce()
  })
  it('keeps a transparent PNG transparent (WebP, no white box) for quick-access tiles', async () => {
    const { ctx, canvas } = mockImage('load')
    const webp = new Blob(['webp'], { type: 'image/webp' })
    Object.assign(ctx, { getImageData: () => ({ data: new Uint8ClampedArray([255, 255, 255, 0, 10, 10, 10, 255]) }) })
    Object.assign(canvas, { toBlob: (done: (blob: Blob) => void, type: string) => done(type === 'image/webp' ? webp : new Blob(['x'], { type })) })
    expect(await compressToJpeg(new Blob(['png'], { type: 'image/png' }))).toBe(webp)
    expect(ctx.fillRect).not.toHaveBeenCalled()
  })
  it('falls back to PNG when the browser cannot write WebP', async () => {
    const { ctx, canvas } = mockImage('load')
    Object.assign(ctx, { getImageData: () => ({ data: new Uint8ClampedArray([0, 0, 0, 0]) }) })
    const png = new Blob(['png'], { type: 'image/png' })
    Object.assign(canvas, { toBlob: (done: (blob: Blob) => void, type: string) => done(type === 'image/png' ? png : new Blob(['x'], { type: 'image/png' })) })
    const result = await compressToJpeg(new Blob(['png'], { type: 'image/png' }))
    expect(result.type).toBe('image/png')
  })
  it('reports unsupported/corrupt image formats and releases the object URL', async () => {
    const { revoke } = mockImage('error')
    await expect(compressToJpeg(new Blob(['bad'], { type: 'image/heic' }))).rejects.toThrow('JPG або PNG')
    expect(revoke).toHaveBeenCalledOnce()
  })
  it('does not leave the form blocked forever if the decoder never responds', async () => {
    vi.useFakeTimers()
    const { revoke } = mockImage('hang')
    const result = expect(compressToJpeg(new Blob(['bad'], { type: 'image/jpeg' }))).rejects.toThrow('надто довго')
    await vi.advanceTimersByTimeAsync(15_000)
    await result
    expect(revoke).toHaveBeenCalledOnce()
  })
  it('releases the URL and timer immediately on cancellation', async () => {
    vi.useFakeTimers()
    const { revoke } = mockImage('hang'), controller = new AbortController()
    const result = expect(compressToJpeg(new Blob(['png'], { type: 'image/png' }), controller.signal)).rejects.toThrow('скасовано')
    controller.abort(); await result
    expect(revoke).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)
  })
  it('rejects an empty encoder result and releases its resources', async () => {
    const { canvas, revoke } = mockImage('load')
    canvas.toBlob = (done) => done(new Blob())
    await expect(compressToJpeg(new Blob(['png'], { type: 'image/png' }))).rejects.toThrow('підготувати')
    expect(revoke).toHaveBeenCalledOnce()
  })
  it('releases resources if assigning the image source fails', async () => {
    const { revoke } = mockImage('hang')
    vi.stubGlobal('Image', class { set src(_value: string) { throw Error('decoder unavailable') } })
    await expect(compressToJpeg(new Blob(['png'], { type: 'image/png' }))).rejects.toThrow('підготувати')
    expect(revoke).toHaveBeenCalledOnce()
  })
})
