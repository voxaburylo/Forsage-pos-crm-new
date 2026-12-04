import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { isLanProxyChannel } from '../src/lan/localNetwork'
import { webRpcChannelAllowed } from '../src/lan/webRpcChannels'
import {
  countLocalPhotos, looksLikeImage, PHOTO_PASS_EVERY_MS, PhotoMirrorRunner, photoMirrorStep, photoPath, photoTarget, readLocalPhoto, readPhotoState,
  SUPPLIER_PHOTO_CACHE, type PhotoDownload,
} from '../src/supplierCopy/photoMirror'
import { PriceCopyStore, type CopyRow } from '../src/supplierCopy/priceCopyStore'
import { SUPPLIER_PHOTO_CHANNEL, wireSupplierOffers } from '../src/supplierCopy/wiring'

const HOST = 'zuhanlspejgizjbwbnda.supabase.co'
const TENANT = '00000000-0000-0000-0000-000000000001'
const OMEGA = '6fcf91f5-3f47-4e08-a36e-ef3fe463d6a1', GPL = '1f063d08-4deb-4573-b799-242bf617fe76'
const url = (id: string, connection = OMEGA) => `https://${HOST}/storage/v1/object/public/supplier-photos/${TENANT}/${connection}/${id}.jpg`
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(400, 's')])
const row = (over: Partial<CopyRow>): CopyRow => ({ c: OMEGA, e: '-1', n: 'W 79', k: 'W79', b: 'MANN', t: 'Фільтр масляний s', bc: null, i: null, p: 100, r: 200, s: [], q: 0, pid: null, ...over })

describe('supplier photos kept on the main PC (04.12.2026)', () => {
  let root: string, store: PriceCopyStore
  const seed = (rows: CopyRow[], done = true) => {
    store.saveHead([{ id: OMEGA, name: 'Омега', supplier_id: null, provider: 'omega', total: rows.length }, { id: GPL, name: 'GPL', supplier_id: null, provider: 'gpl', total: 0 }], [], 300_000)
    store.applyRows(rows, 1)
    if (done) { store.finishFull(OMEGA, 1, '2026-12-04T10:00:00.000Z'); store.finishFull(GPL, 1, '2026-12-04T10:00:00.000Z') }
  }
  const saved = () => existsSync(path.join(root, SUPPLIER_PHOTO_CACHE, OMEGA)) ? readdirSync(path.join(root, SUPPLIER_PHOTO_CACHE, OMEGA)).sort() : []
  beforeEach(() => { root = mkdtempSync(path.join(os.tmpdir(), 'forsage-photo-mirror-')); store = PriceCopyStore.open(root) })
  afterEach(() => { store.close(); if (path.basename(root).startsWith('forsage-photo-mirror-')) rmSync(root, { recursive: true, force: true }) })

  it('takes photos only from our own storage and only under safe names', () => {
    expect(photoTarget(url('-150126s'), HOST)).toEqual({ connection: OMEGA, file: '-150126s.jpg' })
    expect(photoPath(root, photoTarget(url('-150126s'), HOST)!)).toBe(path.join(root, 'cache', 'supplier-photos', OMEGA, '-150126s.jpg'))
    for (const bad of [
      'https://gpl.ua/images/items/1234s.jpg',
      url('-1').replace('https:', 'http:'),
      url('-1') + '?token=1',
      url('-1').replace(HOST, 'evil.supabase.co'),
      url('-1').replace('supplier-photos', 'product-photos'),
      `https://${HOST}/storage/v1/object/public/supplier-photos/${TENANT}/${OMEGA}/..%2F..%2Fforsage.db`,
      `https://${HOST}/storage/v1/object/public/supplier-photos/${TENANT}/${OMEGA}/sub/-1.jpg`,
      `https://${HOST}/storage/v1/object/public/supplier-photos/${TENANT}/..%2Fx/-1.jpg`,
      `https://${HOST}/storage/v1/object/public/supplier-photos/${TENANT}/${OMEGA}/script.exe`,
      'not a url', '', null, 42,
    ]) expect(photoTarget(bad, HOST), String(bad)).toBeNull()
    // Сервер сховища невідомий — не качаємо нічого.
    expect(photoTarget(url('-1'), null)).toBeNull()
  })

  it('downloads what is missing, resumes from the same photo after an outage and repeats the pass every three hours', async () => {
    seed([row({ e: '-1', i: url('-1') }), row({ e: '-2', i: null }), row({ e: '-3', i: url('-3') }), row({ e: '-4', i: 'https://gpl.ua/img/4s.jpg' }),
      row({ e: '-5', i: url('-5', GPL) }), row({ e: '-6', i: url('-6') })])
    const asked: string[] = []
    let online = true, clock = Date.parse('2026-12-04T12:00:00Z')
    const download: PhotoDownload = async address => {
      asked.push(address.slice(address.lastIndexOf('/') + 1))
      if (!online) throw new Error('fetch failed')
      if (address.endsWith('-3.jpg')) return { status: 404, bytes: new Uint8Array() }
      return { status: 200, bytes: JPEG }
    }
    const events: string[] = []
    const deps = { store, root, host: HOST, download, now: () => clock, pause: async () => undefined, onEvent: (event: string) => { events.push(event) } }

    online = false
    expect(await photoMirrorStep(deps)).toBe('offline')
    expect(saved()).toEqual([])
    expect(readPhotoState(store).cursor).toBeNull()

    online = true
    expect(await photoMirrorStep(deps)).toBe('more')
    // -2 без фото, -4 з чужого сайту, -5 з адресою іншого постачальника — не качаємо; -3 у сховищі вже немає.
    expect(asked).toEqual(['-1.jpg', '-1.jpg', '-3.jpg', '-6.jpg'])
    expect(saved()).toEqual(['-1.jpg', '-6.jpg'])
    expect(readFileSync(path.join(root, SUPPLIER_PHOTO_CACHE, OMEGA, '-1.jpg')).equals(JPEG)).toBe(true)
    expect(await photoMirrorStep(deps)).toBe('idle')
    expect(events).toEqual(['supplier-photos-pass-done'])
    expect(readPhotoState(store)).toMatchObject({ cursor: null, passAt: clock })
    expect(countLocalPhotos(root)).toBe(2)

    // До наступного проходу — тиша; за три години качаємо лише нове (і ще раз пробуємо те, чого не було).
    asked.length = 0
    clock += 60 * 60_000
    expect(await photoMirrorStep(deps)).toBe('idle')
    expect(asked).toEqual([])
    store.applyRows([row({ e: '-7', i: url('-7') })], 2)
    clock += PHOTO_PASS_EVERY_MS
    expect(await photoMirrorStep(deps)).toBe('more')
    expect(asked).toEqual(['-3.jpg', '-7.jpg'])
    expect(saved()).toEqual(['-1.jpg', '-6.jpg', '-7.jpg'])
  })

  it('waits for the first load of prices, stops on a busy storage and never saves a page of text as a photo', async () => {
    seed([row({ e: '-1', i: url('-1') }), row({ e: '-2', i: url('-2') })], false)
    const asked: string[] = []
    let answer: { status: number; bytes: Uint8Array } = { status: 200, bytes: JPEG }
    const deps = { store, root, host: HOST, download: (async address => { asked.push(address); return answer }) as PhotoDownload, pause: async () => undefined }
    expect(store.loading()).toBe(true)
    expect(await photoMirrorStep(deps)).toBe('idle')
    expect(asked).toEqual([])

    store.finishFull(OMEGA, 1, '2026-12-04T10:00:00.000Z'); store.finishFull(GPL, 1, '2026-12-04T10:00:00.000Z')
    expect(store.loading()).toBe(false)
    answer = { status: 503, bytes: new Uint8Array() }
    expect(await photoMirrorStep(deps)).toBe('offline')
    answer = { status: 200, bytes: Buffer.from('<html>' + 's'.repeat(500) + '</html>') }
    expect(await photoMirrorStep(deps)).toBe('more')
    expect(saved()).toEqual([])
    expect(readPhotoState(store).missing).toBe(2)
    expect(looksLikeImage(JPEG)).toBe(true)
    expect(looksLikeImage(Buffer.from('short'))).toBe(false)
    // Сервер сховища невідомий — нічого не робимо.
    expect(await photoMirrorStep({ ...deps, host: null })).toBe('idle')
  })

  it('gives a saved photo to the screen and nothing else from the disk', () => {
    const file = path.join(root, SUPPLIER_PHOTO_CACHE, OMEGA, '-150126s.jpg')
    mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, JPEG)
    expect(readLocalPhoto(root, url('-150126s'), HOST)).toEqual({ data_url: 'data:image/jpeg;base64,' + JPEG.toString('base64') })
    expect(readLocalPhoto(root, url('-9'), HOST)).toBeNull()
    expect(readLocalPhoto(root, 'file:///C:/Windows/win.ini', HOST)).toBeNull()
    expect(readLocalPhoto(null, url('-150126s'), HOST)).toBeNull()
    writeFileSync(path.join(root, SUPPLIER_PHOTO_CACHE, OMEGA, 'text.jpg'), 'not an image ' + 's'.repeat(200))
    expect(readLocalPhoto(root, url('text'), HOST)).toBeNull()
  })

  it('runs only on the main PC; the manager PC asks the main PC over the local network, the web cannot ask at all', async () => {
    const handlers = new Map<string, (event: unknown, input: unknown) => unknown>()
    let mainTill = true
    const wired = wireSupplierOffers({
      handle: (channel, handler) => { handlers.set(channel, handler) }, session: () => ({ id: 'staff', role: 'cashier' }), isMainTill: () => mainTill,
      link: () => ({ available: () => false, assistant: async () => ({ status: 503, content_type: 'text/plain', text: '' }), priceCopy: async () => null }),
      dataRoot: () => root, canSync: () => true, photoHost: () => HOST,
    })
    try {
      const file = path.join(root, SUPPLIER_PHOTO_CACHE, OMEGA, '-1.jpg')
      mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, JPEG)
      const ask = handlers.get(SUPPLIER_PHOTO_CHANNEL)!
      expect(ask(null, { url: url('-1') })).toMatchObject({ data_url: expect.stringContaining('data:image/jpeg;base64,') })
      expect(ask(null, { url: url('-2') })).toBeNull()
      expect(ask(null, null)).toBeNull()
      mainTill = false
      expect(ask(null, { url: url('-1') })).toBeNull()
      expect(await wired.photos.tick()).toBe('skipped')
    } finally { wired.close() }
    expect(isLanProxyChannel(SUPPLIER_PHOTO_CHANNEL)).toBe(true)
    expect(webRpcChannelAllowed(SUPPLIER_PHOTO_CHANNEL)).toBe(false)
  })

  it('keeps going in the background: more work soon, an outage later', async () => {
    seed([row({ e: '-1', i: url('-1') })])
    let online = false
    const runner = new PhotoMirrorRunner({ canRun: () => true,
      open: () => ({ store, root, host: HOST, pause: async () => undefined, download: async () => { if (!online) throw new Error('offline'); return { status: 200, bytes: JPEG } } }) })
    try {
      expect(await runner.tick()).toBe('offline')
      online = true
      expect(await runner.tick()).toBe('more')
      expect(await runner.tick()).toBe('idle')
      expect(saved()).toEqual(['-1.jpg'])
    } finally { runner.stop() }
    expect(await runner.tick()).toBe('skipped')
  })

  it('is wired into the till with the storage server of this build', () => {
    const main = readFileSync(path.join(__dirname, '..', 'src', 'main.ts'), 'utf8')
    expect(main).toContain('photoHost: () => new URL(requireTrustedAuthConfig().supabaseUrl).hostname')
    const api = readFileSync(path.join(__dirname, '..', 'src', 'desktopApi.ts'), 'utf8')
    expect(api).toContain("ipcRenderer.invoke('desktop:supplier-offers:photo', input)")
  })
})
