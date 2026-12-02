import { AppError } from '../middleware/errorHandler.js'
import { storeCardPhoto } from './photoAi/photoStore.js'

/**
 * 02.12.2026 (власник: «з вебу й ПК менеджера не прикріплюються фото до товару»): фото картки товару — через сервер.
 * Тіло: { folder: код товару або тимчасова тека нової картки, data_base64: стиснуте фото (екран стискає до 1200 px) }.
 * Відповідь: { url } — https-адреса, яку бачать і каса, і ПК менеджера, і веб, і сайт.
 */
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/

export function readPhotoBody(body: unknown): { folder: string; bytes: Buffer } {
  const value = (body ?? {}) as { folder?: unknown; data_base64?: unknown }
  const folder = typeof value.folder === 'string' ? value.folder : ''
  const encoded = typeof value.data_base64 === 'string' ? value.data_base64 : ''
  if (!folder || !encoded || encoded.length > 14_000_000 || !BASE64.test(encoded)) throw new AppError('VALIDATION_ERROR', 'Некоректне фото', 422)
  return { folder, bytes: Buffer.from(encoded, 'base64') }
}

export async function savePhotoFor(tenantId: string, body: unknown): Promise<{ url: string }> {
  const { folder, bytes } = readPhotoBody(body)
  try { return await storeCardPhoto(tenantId, folder, bytes) }
  catch (error) { throw new AppError('PHOTO_SAVE_FAILED', error instanceof Error ? error.message : 'Не вдалося зберегти фото', 422) }
}
