import { Router } from 'express'
import { requireAuth } from '../middleware/auth.js'
import { AppError } from '../middleware/errorHandler.js'
import { getSettings } from '../services/adminService.js'
import { withAiDataBoundary } from '../services/aiPromptSafety.js'
import { safeAiErrorInfo } from '../services/aiResponseSafety.js'
import { ClaudeClient } from '../services/aiClaude.js'
import { getAiConfig, recordAiUsage } from '../services/aiService.js'
import { withAiExecutionBudget } from '../services/aiExecutionBudget.js'
import { VEHICLE_OCR_INSTRUCTION, vehicleOcrInput, inlineVehiclePhoto, parseVehicleOcr } from '../services/vehicleOcr.js'
import { logger } from '../lib/logger.js'
import { extractVehicle, FREE_VIN_DECODER_URL } from '../services/vinDecoder.js'

import { downloadProcessingUpload, removeProcessingUploads } from '../services/processingUploadService.js'
const router = Router()
router.use(requireAuth)


// GET /api/v1/vin/decode?vin=XXXX — декодування VIN через зовнішній API,
// налаштований у shop_settings (vin_decoder_url / vin_decoder_api_key).
router.get('/decode', async (req, res, next) => {
  try {
    const vin = String(req.query.vin ?? '').trim().toUpperCase()
    if (vin.length < 11) throw new AppError('INVALID_VIN', 'Вкажіть коректний VIN (мінімум 11 символів)', 400)

    const settings = (await getSettings(req.user!.tenant_id)) as any
    // 12.12.2026 (власник: «все, що безкоштовно можна витягнути з VIN»): без свого декодера — безкоштовна база NHTSA
    // (уряд США, без ключа). Туди йде лише VIN, без клієнта й замовлення.
    const ownUrl = (settings.vin_decoder_url ?? '').trim()
    const url = ownUrl || FREE_VIN_DECODER_URL
    // Ключ — лише своєму декодеру, у безкоштовну базу його не передаємо.
    const key = ownUrl ? (settings.vin_decoder_api_key ?? '').trim() : ''

    // VIN підставляємо у шаблон {vin} або додаємо в кінець URL
    const target = url.includes('{vin}') ? url.replace('{vin}', encodeURIComponent(vin)) : url + encodeURIComponent(vin)
    const resp = await fetch(target, {
      headers: key ? { Authorization: `Bearer ${key}`, 'X-API-Key': key } : {},
      signal: AbortSignal.timeout(8_000),
    })
    if (!resp.ok) throw new AppError('VIN_DECODER_ERROR', `Сервіс декодера повернув ${resp.status}`, 502)

    const data: any = await resp.json().catch(() => ({}))
    res.json({ data: { vin, ...extractVehicle(data) } })
  } catch (err) { next(err) }
})

// POST /api/v1/vin/ocr — private upload or bounded legacy base64, no database writes.
router.post('/ocr', async (req, res, next) => {
  let storagePath: string | null = null
  try {
    const parsed = vehicleOcrInput.safeParse(req.body)
    if (!parsed.success) throw new AppError('INVALID_OCR_IMAGE', 'Невірні дані фото. Передайте одне зображення JPG, PNG або WebP.', 422)
    const input = parsed.data
    const inline = 'image' in input ? inlineVehiclePhoto(input.image, input.mimeType) : null
    if ('storage_path' in input) storagePath = input.storage_path
    const vehicle = await withAiExecutionBudget(90_000, async budget => {
      // Той самий ключ Anthropic, що й у помічника магазину.
      const cfg = await budget.run(signal => getAiConfig(req.user!.tenant_id, signal))
      if (!cfg.apiKey) throw new AppError('OCR_NOT_AVAILABLE', 'Розпізнавання недоступне: додайте ключ Anthropic у Налаштування → ШІ.', 503)
      // Вимкнений у Налаштуваннях помічник не розпізнає й VIN (19.11.2026: вимикач цього не зупиняв).
      if (!cfg.enabled) throw new AppError('OCR_NOT_AVAILABLE', 'Розпізнавання вимкнено: помічник ШІ вимкнений у Налаштуваннях.', 503)
      let photo = inline!
      if (storagePath) {
        const uploaded = await budget.run(() => downloadProcessingUpload({
          path: storagePath!, userId: req.user!.id, purpose: 'vin',
          maxBytes: 6 * 1024 * 1024,
          allowedMimeTypes: ['image/jpeg', 'image/png', 'image/webp'],
        }))
        photo = { data: uploaded.buffer.toString('base64'), mimeType: uploaded.mimeType }
      }
      const result = await new ClaudeClient(cfg.apiKey, cfg.model as any).complete(budget, {
        system: withAiDataBoundary(VEHICLE_OCR_INSTRUCTION + '\nПоверни ЛИШЕ JSON-обʼєкт без Markdown.'),
        text: 'Розпізнай лише дані автомобіля з цього фото.',
        images: [{ mime_type: photo.mimeType, data_base64: photo.data }],
        maxTokens: 4000, effort: 'low',
      })
      await budget.run(signal => recordAiUsage(req.user!.tenant_id, req.user!.id, cfg.model, result.promptTokens, result.completionTokens, signal, result.costAdjustUsd ?? 0))
      if (result.truncated) throw new AppError('AI_RESPONSE_TOO_LARGE', 'Відповідь розпізнавання обірвалась. Спробуйте ще раз.', 422)
      return parseVehicleOcr(result.text)
    })
    if (!vehicle.vin && !vehicle.make && !vehicle.model && !vehicle.year) {
      throw new AppError('VEHICLE_NOT_FOUND', 'Не вдалося розпізнати VIN або дані автомобіля. Спробуйте чіткіше фото.', 422)
    }
    res.json({ data: vehicle })
  } catch (err) {
    if (err instanceof AppError) next(err)
    else {
      logger.warn(safeAiErrorInfo(err), '[vin] photo recognition failed')
      next(new AppError('OCR_FAILED', 'Не вдалося отримати відповідь розпізнавання авто. Нічого не збережено; повторіть спробу.', 502))
    }
  } finally {
    if (storagePath) await removeProcessingUploads([storagePath], req.user!.id).catch(() => {})
  }
})

export default router
