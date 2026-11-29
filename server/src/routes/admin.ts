import { Router } from 'express'
import { z } from 'zod'
import { patchOf } from '../validators/patchSchema.js'
import { requireAuth, requireRole } from '../middleware/auth.js'
import { AppError } from '../middleware/errorHandler.js'
import {
  createUserSchema, updateUserSchema,
  categorySchema, brandSchema, settingsSchema,
} from '../validators/adminSchema.js'
import * as adminService from '../services/adminService.js'
import { connectOwnerBot } from '../services/ownerBotConnect.js'
import { DEFAULT_OWNER_ALERTS, readOwnerAlertSettings } from '../services/ownerAlertService.js'
import { pool } from '../db/pg.js'
import { queueStaffSecret } from '../services/tillCommandService.js'
import { hashSecret } from '../lib/secretHash.js'
import { DESKTOP_CLIENT_HEADER, DESKTOP_CLIENT_VALUE } from '../middleware/localFirstWriteGuard.js'

// ===================== ADMIN ROUTER (/api/v1/admin) =====================
const router = Router()
router.use(requireAuth)

// Мінімальний список виконавців для каси — без телефонів, email та налаштувань зарплати.
router.get('/staff-options', requireRole('owner', 'admin', 'manager', 'cashier'), async (req, res, next) => {
  try {
    const users = await adminService.listUsers(req.user!.tenant_id)
    res.json({
      data: users
        .filter((user) => user.is_active)
        .map((user) => ({ id: user.id, full_name: user.full_name, role: user.role })),
    })
  } catch (err) { next(err) }
})

// Users
router.get('/users', requireRole('owner', 'admin'), async (req, res, next) => {
  try { res.json({ data: await adminService.listUsers(req.user!.tenant_id, req.query.include_archived === 'true') }) } catch (err) { next(err) }
})

router.post('/users', requireRole('owner', 'admin'), async (req, res, next) => {
  try {
    const parsed = createUserSchema.safeParse(req.body)
    if (!parsed.success) throw new AppError('VALIDATION_ERROR', 'Невірні дані користувача', 422, parsed.error.flatten())
    res.status(201).json({ data: await adminService.createUser(parsed.data, req.user!.tenant_id) })
  } catch (err) { next(err) }
})

router.put('/users/:id', requireRole('owner', 'admin'), async (req, res, next) => {
  try {
    const parsed = updateUserSchema.safeParse(req.body)
    if (!parsed.success) throw new AppError('VALIDATION_ERROR', 'Невірні дані', 422, parsed.error.flatten())
    if (req.params.id === req.user!.id && (parsed.data.is_active === false || parsed.data.role === 'tire_worker')) throw new AppError('SELF_DISABLE', 'Не можна вимкнути власний доступ', 409)
    res.json({ data: await adminService.updateUser(String(req.params.id), parsed.data, req.user!.tenant_id) })
  } catch (err) { next(err) }
})

router.delete('/users/:id', requireRole('owner', 'admin'), async (req, res, next) => {
  try {
    if (req.params.id === req.user!.id) throw new AppError('SELF_DELETE', 'Не можна видалити власний обліковий запис', 409)
    await adminService.deleteUser(String(req.params.id), req.user!.tenant_id); res.status(204).send()
  } catch (err) { next(err) }
})

router.post('/users/:id/restore', requireRole('owner', 'admin'), async (req, res, next) => {
  try { res.json({ data: await adminService.restoreUser(String(req.params.id), req.user!.tenant_id) }) } catch (err) { next(err) }
})

// PUT /api/v1/admin/users/:id/password — скидання пароля адміном
router.put('/users/:id/password', requireRole('owner', 'admin'), async (req, res, next) => {
  try {
    const schema = z.object({ password: z.string().min(8, 'Пароль мінімум 8 символів') })
    const parsed = schema.safeParse(req.body)
    if (!parsed.success) throw new AppError('VALIDATION_ERROR', 'Невірні дані', 422, parsed.error.flatten())
    await adminService.resetPassword(String(req.params.id), parsed.data.password, req.user!.tenant_id)
    // 22.11.2026: зміна з вебу — каса отримає хеш нового пароля (сама каса зберігає його собі одразу).
    let queued = false
    if (req.get(DESKTOP_CLIENT_HEADER) !== DESKTOP_CLIENT_VALUE) {
      await queueStaffSecret(req.user!.tenant_id, req.user!.id, String(req.params.id), 'password', hashSecret(parsed.data.password))
      queued = true
    }
    res.json({ data: { success: true, queued_for_till: queued } })
  } catch (err) { next(err) }
})

// Categories — GET доступний усім авторизованим (для фільтрів у товарах)
router.get('/categories', async (req, res, next) => {
  try { res.json({ data: await adminService.listCategories(req.user!.tenant_id) }) } catch (err) { next(err) }
})

// Cashiers create product cards (POST /products), so they must be able to create
// the brand and category those cards point at. Editing and deleting stay restricted.
router.post('/categories', requireRole('owner', 'admin', 'manager', 'storekeeper', 'cashier'), async (req, res, next) => {
  try {
    const parsed = categorySchema.safeParse(req.body)
    if (!parsed.success) throw new AppError('VALIDATION_ERROR', 'Невірні дані категорії', 422, parsed.error.flatten())
    res.status(201).json({ data: await adminService.createCategory(parsed.data, req.user!.tenant_id) })
  } catch (err) { next(err) }
})

router.put('/categories/:id', requireRole('owner', 'admin'), async (req, res, next) => {
  try {
    const parsed = patchOf(categorySchema).safeParse(req.body)
    if (!parsed.success) throw new AppError('VALIDATION_ERROR', 'Невірні дані', 422, parsed.error.flatten())
    res.json({ data: await adminService.updateCategory(String(req.params.id), parsed.data, req.user!.tenant_id) })
  } catch (err) { next(err) }
})

router.delete('/categories/:id', requireRole('owner', 'admin'), async (req, res, next) => {
  try { await adminService.deleteCategory(String(req.params.id), req.user!.tenant_id); res.status(204).send() } catch (err) { next(err) }
})

// Повне очищення каталогу — товари (soft) + категорії (hard). Тільки власник.
// Потрібне підтвердження рядком "ВИДАЛИТИ ВСЕ" у тілі запиту.
router.post('/reset-catalog', requireRole('owner'), async (req, res, next) => {
  try {
    const schema = z.object({ confirmation: z.literal('ВИДАЛИТИ ВСЕ') })
    const parsed = schema.safeParse(req.body)
    if (!parsed.success) {
      throw new AppError('CONFIRMATION_REQUIRED', 'Введіть "ВИДАЛИТИ ВСЕ" для підтвердження', 400)
    }
    res.json({ data: await adminService.resetCatalog(req.user!.tenant_id) })
  } catch (err) { next(err) }
})

// Brands — GET доступний усім авторизованим
router.get('/brands', async (req, res, next) => {
  try { res.json({ data: await adminService.listBrands(req.user!.tenant_id) }) } catch (err) { next(err) }
})

router.post('/brands', requireRole('owner', 'admin', 'manager', 'storekeeper', 'cashier'), async (req, res, next) => {
  try {
    const parsed = brandSchema.safeParse(req.body)
    if (!parsed.success) throw new AppError('VALIDATION_ERROR', 'Невірні дані бренду', 422, parsed.error.flatten())
    res.status(201).json({ data: await adminService.createBrand(parsed.data, req.user!.tenant_id) })
  } catch (err) { next(err) }
})

router.put('/brands/:id', requireRole('owner', 'admin'), async (req, res, next) => {
  try {
    const parsed = patchOf(brandSchema).safeParse(req.body)
    if (!parsed.success) throw new AppError('VALIDATION_ERROR', 'Невірні дані', 422, parsed.error.flatten())
    res.json({ data: await adminService.updateBrand(String(req.params.id), parsed.data, req.user!.tenant_id) })
  } catch (err) { next(err) }
})

router.delete('/brands/:id', requireRole('owner', 'admin'), async (req, res, next) => {
  try { await adminService.deleteBrand(String(req.params.id), req.user!.tenant_id); res.status(204).send() } catch (err) { next(err) }
})


// Повне очищення всіх даних тенанта. Тільки власник.
router.post('/reset-all-data', requireRole('owner'), async (req, res, next) => {
  try {
    const schema = z.object({ confirmation: z.literal('ВИДАЛИТИ ВСЕ') })
    const parsed = schema.safeParse(req.body)
    if (!parsed.success) {
      throw new AppError('CONFIRMATION_REQUIRED', 'Введіть "ВИДАЛИТИ ВСЕ" для підтвердження', 400)
    }
    const currentUserId = req.user!.id
    res.json({ data: await adminService.resetAllData(req.user!.tenant_id, currentUserId) })
  } catch (err) { next(err) }
})

export default router

// ===================== SETTINGS ROUTER (/api/v1/settings) =====================
export const settingsRouter = Router()
settingsRouter.use(requireAuth)

// Читають налаштування ВСІ ролі (касі потрібні термінал/ПРРО/швидкі товари),
// але секрети й комерційні поля бачать лише власник/адмін.
const SENSITIVE_SETTINGS = [
  'kashalot_license_key', 'kashalot_pin', 'vin_decoder_api_key',
  'privatbank_merchant_id', 'owner_telegram_chat_id', 'markup_rules',
] as const

settingsRouter.get('/', async (req, res, next) => {
  try {
    const data: Record<string, any> = await adminService.getSettings(req.user!.tenant_id)
    if (!['owner', 'admin'].includes(req.user!.role)) {
      for (const key of SENSITIVE_SETTINGS) delete data[key]
    }
    res.json({ data })
  } catch (err) { next(err) }
})

// Етап 11 (22.11.2026): підключити бота власника — Telegram приноситиме його команди на сервер.
settingsRouter.post('/telegram-connect', requireRole('owner', 'admin'), async (req, res, next) => {
  try { res.json({ data: await connectOwnerBot(req.get('host')) }) } catch (err) { next(err) }
})

// Етап 11 (22.11.2026): пороги тривог власнику. Живуть лише на сервері (у касі їх немає) — змінювати можна й із вебу.
settingsRouter.get('/owner-alerts', requireRole('owner', 'admin'), async (req, res, next) => {
  try {
    const { rows } = await pool.query('SELECT owner_alerts FROM shop_settings WHERE tenant_id = $1', [req.user!.tenant_id])
    res.json({ data: { settings: readOwnerAlertSettings(rows[0]?.owner_alerts), defaults: DEFAULT_OWNER_ALERTS } })
  } catch (err) { next(err) }
})
settingsRouter.put('/owner-alerts', requireRole('owner', 'admin'), async (req, res, next) => {
  try {
    const settings = readOwnerAlertSettings(req.body)
    const { rowCount } = await pool.query('UPDATE shop_settings SET owner_alerts = $2::jsonb WHERE tenant_id = $1', [req.user!.tenant_id, JSON.stringify(settings)])
    if (!rowCount) throw new AppError('NOT_FOUND', 'Налаштування магазину ще не створено', 404)
    res.json({ data: { settings } })
  } catch (err) { next(err) }
})

settingsRouter.put('/', requireRole('owner', 'admin'), async (req, res, next) => {
  try {
    const parsed = settingsSchema.safeParse(req.body)
    if (!parsed.success) throw new AppError('VALIDATION_ERROR', 'Невірні налаштування', 422, parsed.error.flatten())
    res.json({ data: await adminService.updateSettings(parsed.data, req.user!.tenant_id) })
  } catch (err) { next(err) }
})
