import { Router, type Response, type NextFunction } from 'express'
import { requireAuth, requireRole } from '../middleware/auth.js'
import { savePhotoFor } from '../services/productPhotoUpload.js'

/**
 * 02.12.2026 (власник: «з вебу не прикріплюються фото до товару»): фото картки товару з вебу — через сервер
 * (services/productPhotoUpload.ts). Ті самі ролі, що можуть змінювати картку товару.
 */
export const PHOTO_ROLES = ['owner', 'admin', 'manager', 'cashier', 'storekeeper'] as const

export const productPhotoRouter = Router()
productPhotoRouter.post('/', requireAuth, requireRole(...PHOTO_ROLES), async (req, res: Response, next: NextFunction) => {
  try {
    res.setHeader('Cache-Control', 'no-store')
    res.json({ data: await savePhotoFor(req.user!.tenant_id, req.body) })
  } catch (err) { next(err) }
})
