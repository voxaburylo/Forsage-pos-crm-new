import 'dotenv/config'
import express from 'express'
import cors from 'cors'
import { localFirstWriteGuard } from './middleware/localFirstWriteGuard.js'
import { rateLimit } from 'express-rate-limit'
import { logger } from './lib/logger.js'
import { errorHandler } from './middleware/errorHandler.js'
import authRouter from './routes/auth.js'
import productsRouter from './routes/products.js'
import { productPhotoRouter } from './routes/productPhoto.js'
import customersRouter from './routes/customers.js'
import shiftsRouter from './routes/shifts.js'
import salesRouter from './routes/sales.js'
import returnsRouter from './routes/returns.js'
import reportsRouter from './routes/reports.js'
import backupsRouter from './routes/backups.js'
import syncRouter from './routes/sync.js'
import adminRouter, { settingsRouter } from './routes/admin.js'
import suppliersRouter from './routes/suppliers.js'
import importRouter from './routes/import.js'
import writeoffsRouter from './routes/writeoffs.js'
import auditRouter from './routes/audit.js'
import loyaltyRouter from './routes/loyalty.js'
import pricingRouter from './routes/pricing.js'
import cashOperationsRouter from './routes/cashOperations.js'
import telegramRouter from './routes/telegram.js'
import telegramWebhookRouter from './routes/telegramWebhook.js'
import customerCarsRouter from './routes/customerCars.js'
import chatsRouter from './routes/chats.js'
import channelsRouter from './routes/channels.js'
import inventoryRouter from './routes/inventory.js'
import analyticsRouter from './routes/analytics.js'
import expenseCategoriesRouter from './routes/expenseCategories.js'
import barcodeSearchRouter from './routes/barcodeSearch.js'
import hybridSearchRouter from './routes/hybridSearch.js'
import waitlistRouter from './routes/waitlist.js'
import { priceLinksRouter, publicPriceRouter } from './routes/priceLinks.js'
import { tillCommandsRouter } from './routes/tillCommands.js'
import { tillRpcRouter } from './routes/tillRpc.js'
import { systemRouter } from './routes/system.js'
import { tillLinkRouter } from './routes/tillLink.js'
import { tillDeviceRouter } from './routes/tillDevice.js'
import { lanRelayRouter } from './routes/lanRelay.js'
import { siteAdminRouter, siteRouter } from './routes/site.js'
import { supplierApiRouter, supplierOffersRouter } from './routes/supplierApi.js'
import customerOrdersRouter from './routes/customerOrders.js'
import customerGroupsRouter from './routes/customerGroups.js'
import salaryRouter from './routes/salary.js'
import coreReturnsRouter from './routes/coreReturns.js'
import supplierPOsRouter from './routes/supplierPOs.js'
import internalConsumptionsRouter from './routes/internalConsumptions.js'
import { startBot, stopBot, processOcrPhoto } from './services/telegramBot.js'
import { initMessengers, stopMessengers } from './services/messengers/MessengerService.js'
import { processOrderDeadlines } from './services/orderReminders.js'
import { JobWorker } from './workers/jobWorker.js'
import reservesRouter from './routes/reserves.js'
import pickingRouter from './routes/picking.js'
import commissionRouter from './routes/commission.js'
import supplierImportsRouter from './routes/supplierImports.js'
import warehouseMovementsRouter from './routes/warehouseMovements.js'
import notificationsRouter from './routes/notifications.js'
import autoPurchaseRouter from './routes/autoPurchase.js'
import onecImportRouter from './routes/onecImport.js'
import jobsRouter from './routes/jobs.js'
import { pool } from './db/pg.js'
import vinRouter from './routes/vin.js'
import aiRouter from './routes/ai.js'
import internalAiRouter from './routes/internalAi.js'
import { startImportWorkers, stopImportWorkers } from './workers/importWorker.js' // used in startup and shutdown
import { shutdownQueues } from './lib/bullmq.js'
import { processImport } from './services/supplierImportService.js'
import { ReserveService } from './services/reserveService.js'
import { TaskQueue } from './services/taskQueue.js'
import { closeStaleShifts } from './services/shiftService.js'
import { JOB_PRIORITY } from './services/taskQueue.js'
import { db } from './db/supabase.js'

const app = express()
const PORT = process.env.PORT ?? 3001

// Render і Vercel передають реальну IP-адресу через X-Forwarded-For.
// Без trust proxy express-rate-limit вважає це помилкою конфігурації та
// не може коректно розділяти ліміти між користувачами.
app.set('trust proxy', 1)

const corsEnv = (process.env.CORS_ORIGIN ?? '').split(',').map((s) => s.trim()).filter(Boolean)
const allowedOrigins = new Set<string>([
  'http://localhost:5173',
  ...(process.env.VERCEL_URL ? ['https://' + process.env.VERCEL_URL] : []),
  ...(process.env.VERCEL_PROJECT_PRODUCTION_URL ? ['https://' + process.env.VERCEL_PROJECT_PRODUCTION_URL] : []),
  'https://crm-forsage.vercel.app',
  'https://forsage-pos-crm-new.vercel.app',
  'https://forsage-pos-crm-new-web.vercel.app',
  // 27.11.2026: застосунок на телефоні (apps/mobile) — екрани відкриваються з цих адрес усередині застосунку.
  'https://localhost', 'capacitor://localhost',
  ...corsEnv,
])

app.use(cors({
  // Дозволяємо лише явно налаштовані адреси. Запити без Origin (health/curl) — теж.
  origin: (origin, cb) => {
    if (!origin) return cb(null, true)
    if (allowedOrigins.has(origin)) return cb(null, true)
    return cb(null, false)
  },
  credentials: true,
}))

// Більший ліміт тіла лише для OCR VIN (фото в base64) — до глобального парсера
app.use('/api/v1/vin/ocr', express.json({ limit: '10mb' }))
// AI-чат може містити вставлені таблиці/прайси (file_text) та фото замовлень
// (до 4 стиснутих зображень у base64) — більший ліміт
app.use('/api/v1/ai/chat', express.json({ limit: '25mb' }))
// Розбір накладної: PDF іде напряму в base64 (Vercel приймає до ~4.5 МБ тіла запиту)
app.use('/api/v1/ai/supply-invoice-photo', express.json({ limit: '6mb' }))
// Імпорт каталогу товарів: список «усіх товарів» легко перевищує стандартні 100kb
app.use('/api/v1/import', express.json({ limit: '25mb' }))
// Signed local snapshots exceed Express's 100kb default. Keep below Vercel's
// request limit; only this authenticated sync endpoint receives the larger body.
app.use('/api/v1/sync/push', express.json({ limit: '4mb' }))
// 22.11.2026: веб через головний ПК — фото накладної/товару в запиті, великі списки у відповіді каси.
app.use('/api/v1/till-rpc', express.json({ limit: '4mb' }))
// Те саме, коли відповідь каси віддає сам головний ПК своїм ключем зв'язку.
// 24.11.2026: помічник на головному ПК ключем ПК — ті самі обсяги, що й у звичайних адрес помічника.
// 26.11.2026: спільний чат помічника — стан чату до 2 МБ.
app.use('/api/v1/ai/chat-state', express.json({ limit: '3mb' }))
// 30.11.2026: запуск пошуку фото до 1000 товарів — перелік (назва, артикул, бренд) більший за стандартні 100 кБ.
app.use('/api/v1/ai/photo-ai/jobs', express.json({ limit: '1mb' }))
app.use('/api/v1/till-device/ai/chat-state', express.json({ limit: '3mb' }))
app.use('/api/v1/till-device/ai/chat', express.json({ limit: '25mb' }))
app.use('/api/v1/till-device/assistant-upload', express.json({ limit: '18mb' }))
// 02.12.2026: фото картки товару через сервер (веб і головний ПК своїм ключем; екран стискає до 1200 px).
app.use('/api/v1/product-photo', express.json({ limit: '6mb' }))
app.use('/api/v1/till-device/product-photo', express.json({ limit: '6mb' }))
app.use('/api/v1/till-device/vin/ocr', express.json({ limit: '10mb' }))
app.use('/api/v1/till-device', express.json({ limit: '4mb' }))
// 04.12.2026: ПК менеджера через інтернет — запечатані пакети двох ПК, ті самі обсяги, що й у запитів вебу.
app.use('/api/v1/lan-relay', express.json({ limit: '4mb' }))
// 24.11.2026: розділ «Сайт» — тексти статей і сторінок довші за типові 100 КБ.
app.use('/api/v1/site-admin/gateway', express.json({ limit: '1mb' }))
app.use(express.json())

// Глобальний rate limit: 300 запитів/хв (на IP)
app.use(rateLimit({
  windowMs: 60 * 1000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: { code: 'RATE_LIMIT', message: 'Забагато запитів', status: 429 } },
}))

// Rate limit для login: max 10 попыток/час (по ТЗ раздел 8.3)
const loginLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: { code: 'TOO_MANY_LOGIN_ATTEMPTS', message: 'Забагато спроб входу. Спробуйте через годину.', status: 429 } },
})

app.get('/api/v1/health', (_req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() })
})

app.get('/api/v1/health/database', async (_req, res) => {
  try {
    await pool.query('select 1')
    res.json({
      status: 'ok',
      database: 'connected',
      timestamp: new Date().toISOString(),
    })
  } catch {
    res.status(503).json({ status: 'unavailable', database: 'disconnected' })
  }
})

app.get('/api/v1/version', (_req, res) => {
  res.json({ version: '2.0.0-direct-sql', local_mirror_contract: 1 })
})

// Rate limit на login — підключаємо ДО роутера
app.use('/api/v1/auth/login', loginLimiter)

// Єдина точка запису — каса. Через веб дані тільки дивляться.
app.use(localFirstWriteGuard)

// Роуты
app.use('/api/v1/internal', internalAiRouter)
app.use('/api/v1/auth', authRouter)
app.use('/api/v1/products', productsRouter)
app.use('/api/v1/product-photo', productPhotoRouter)
app.use('/api/v1/customers', customersRouter)
app.use('/api/v1/shifts', shiftsRouter)
app.use('/api/v1/sales', salesRouter)
app.use('/api/v1/returns', returnsRouter)
app.use('/api/v1/reports', reportsRouter)
app.use('/api/v1/sync', syncRouter)
app.use('/api/v1/admin', adminRouter)
app.use('/api/v1/settings', settingsRouter)
app.use('/api/v1/suppliers', suppliersRouter)
app.use('/api/v1/import', importRouter)
app.use('/api/v1/writeoffs', writeoffsRouter)
app.use('/api/v1/audit', auditRouter)
app.use('/api/v1/loyalty', loyaltyRouter)
app.use('/api/v1/pricing', pricingRouter)
app.use('/api/v1/cash-operations', cashOperationsRouter)
app.use('/api/v1/telegram/webhook', telegramWebhookRouter)
app.use('/api/v1/telegram', telegramRouter)
app.use('/api/v1/customer-cars', customerCarsRouter)
app.use('/api/v1/chats', chatsRouter)
app.use('/api/v1/channels', channelsRouter)
app.use('/api/v1/inventory', inventoryRouter)
app.use('/api/v1/analytics', analyticsRouter)
app.use('/api/v1/expense-categories', expenseCategoriesRouter)
app.use('/api/v1/search', barcodeSearchRouter)
app.use('/api/v1/search', hybridSearchRouter)
app.use('/api/v1/waitlist', waitlistRouter)
app.use('/api/v1/price-links', priceLinksRouter)
app.use('/api/v1/till-commands', tillCommandsRouter)
app.use('/api/v1/till-rpc', tillRpcRouter)
app.use('/api/v1/system', systemRouter)
app.use('/api/v1/till-link', tillLinkRouter)
app.use('/api/v1/till-device', tillDeviceRouter)
app.use('/api/v1/lan-relay', lanRelayRouter)
app.use('/api/v1/public', publicPriceRouter)
app.use('/api/v1/site-admin', siteAdminRouter)
app.use('/api/v1/supplier-api', supplierApiRouter)
app.use('/api/v1/supplier-offers', supplierOffersRouter)
app.use('/api/v1/site', siteRouter)
app.use('/api/v1/customer-orders', customerOrdersRouter)
app.use('/api/v1/reserves', reservesRouter)
app.use('/api/v1/picking', pickingRouter)
app.use('/api/v1/commission', commissionRouter)
app.use('/api/v1/supplier-imports', supplierImportsRouter)
app.use('/api/v1/warehouse/movements', warehouseMovementsRouter)
app.use('/api/v1/notifications', notificationsRouter)
app.use('/api/v1/auto-purchase', autoPurchaseRouter)
app.use('/api/v1/import/1c',    onecImportRouter)
app.use('/api/v1/jobs',           jobsRouter)

app.use('/api/v1/customer-groups', customerGroupsRouter)
app.use('/api/v1/salary', salaryRouter)
app.use('/api/v1/core-returns', coreReturnsRouter)
app.use('/api/v1/supplier-pos', supplierPOsRouter)
app.use('/api/v1/internal-consumptions', internalConsumptionsRouter)
app.use('/api/v1/vin', vinRouter)
app.use('/api/v1/ai', aiRouter)
app.use('/api/v1/backups', backupsRouter)

// Централизованный error handler (всегда последний)
app.use(errorHandler)

export default app

function startStandaloneServer(): void {
const jobWorker = new JobWorker()
jobWorker.register('test_job', async (payload) => {
  logger.info({ payload }, 'Test job execution handler triggered')
  if (payload && payload.fail === true) {
    throw new Error('Simulated job failure for testing backoff')
  }
})
jobWorker.register('cleanup_expired_reserves', async (_payload, jobInfo) => {
  logger.info('Running cleanup_expired_reserves background job...')
  const released = await ReserveService.releaseExpiredReserves()
  logger.info({ releasedReservesCount: released }, 'Completed cleanup_expired_reserves job')
  await ReserveService.enqueueCleanupJob(jobInfo.tenantId)
})
jobWorker.register('import_supplier_price', async (payload, jobInfo) => {
  logger.info({ jobId: jobInfo.id, importId: payload.importId }, 'Starting background supplier price import')
  await processImport(jobInfo.id, payload)
  logger.info({ jobId: jobInfo.id, importId: payload.importId }, 'Completed background supplier price import')
})
jobWorker.register('ocr_photo', async (payload, jobInfo) => {
  logger.info({ jobId: jobInfo.id, chatId: payload.chatId }, 'Starting background OCR photo recognition')
  await processOcrPhoto(payload.fileId, payload.chatId, payload.username)
  logger.info({ jobId: jobInfo.id, chatId: payload.chatId }, 'Completed background OCR photo recognition')
})
jobWorker.register('close_stale_shifts', async (_payload, jobInfo) => {
  logger.info('Running close_stale_shifts background job...')
  const closed = await closeStaleShifts()
  logger.info({ closed }, 'Completed close_stale_shifts job')
  await TaskQueue.enqueue('close_stale_shifts', {}, {
    scheduledAt: new Date(Date.now() + 6 * 3600 * 1000),
    tenantId: jobInfo.tenantId,
    priority: JOB_PRIORITY.BACKGROUND,
  })
})
jobWorker.register('cleanup_suspended_sales', async (_payload, jobInfo) => {
  logger.info('Running cleanup_suspended_sales background job...')
  const { data } = await db.rpc('cleanup_expired_suspended_sales' as any)
  logger.info({ cancelled: data ?? 0 }, 'Completed cleanup_suspended_sales job')
  // Re-enqueue кожні 6 годин
  await TaskQueue.enqueue('cleanup_suspended_sales', {}, {
    scheduledAt: new Date(Date.now() + 6 * 3600 * 1000),
    tenantId: jobInfo.tenantId,
    priority: JOB_PRIORITY.BACKGROUND,
  })
})

const server = app.listen(PORT, () => {
  logger.info({ port: Number(PORT) }, 'Server running on localhost')
  // Спочатку initMessengers — створює канал у БД, потім startBot щоб не було race condition
  initMessengers().then(() => startBot()).catch(() => startBot())
  processOrderDeadlines()
  setInterval(() => processOrderDeadlines(), 6 * 3600 * 1000)

  // Вечірній звіт власнику в Telegram (21:00 за Києвом)
  import('./services/dailyDigestService.js')
    .then((m) => m.startDailyDigestScheduler())
    .catch((e) => logger.warn({ err: e?.message }, 'digest scheduler not started'))
  
  // Start background job worker
  jobWorker.start()
  startImportWorkers()

  // Ensure initial cleanup job is enqueued
  ;(async () => {
    try {
      const configuredTenantId = process.env.DEFAULT_TENANT_ID
      const { data: tenantSettings } = configuredTenantId
        ? { data: { tenant_id: configuredTenantId } }
        : await db.from('shop_settings').select('tenant_id').not('tenant_id', 'is', null).limit(1).maybeSingle()
      const schedulerTenantId = tenantSettings?.tenant_id
      if (!schedulerTenantId) {
        logger.warn('Initial background jobs skipped: DEFAULT_TENANT_ID and shop tenant are unavailable')
        return
      }

      const { data: existing } = await db.from('sys_background_jobs')
        .select('id')
        .eq('job_type', 'cleanup_expired_reserves')
        .eq('status', 'pending')
        .limit(1)
        .maybeSingle()

      if (!existing) {
        await TaskQueue.enqueue('cleanup_expired_reserves', {}, {
          scheduledAt: new Date(),
          tenantId: schedulerTenantId,
          priority: JOB_PRIORITY.NORMAL,
        })
        logger.info('Enqueued initial cleanup_expired_reserves job')
      }

      const { data: existingStaleShift } = await db.from('sys_background_jobs')
        .select('id').eq('job_type', 'close_stale_shifts').eq('status', 'pending').limit(1).maybeSingle()
      if (!existingStaleShift) {
        await TaskQueue.enqueue('close_stale_shifts', {}, {
          scheduledAt: new Date(Date.now() + 5 * 60 * 1000),
          tenantId: schedulerTenantId,
          priority: JOB_PRIORITY.BACKGROUND,
        })
        logger.info('Enqueued initial close_stale_shifts job')
      }

      const { data: existingSuspended } = await db.from('sys_background_jobs')
        .select('id').eq('job_type', 'cleanup_suspended_sales').eq('status', 'pending').limit(1).maybeSingle()
      if (!existingSuspended) {
        await TaskQueue.enqueue('cleanup_suspended_sales', {}, {
          scheduledAt: new Date(Date.now() + 10 * 60 * 1000),
          tenantId: schedulerTenantId,
          priority: JOB_PRIORITY.BACKGROUND,
        })
        logger.info('Enqueued initial cleanup_suspended_sales job')
      }
    } catch (err: any) {
      logger.error({ error: err ? err.message : 'Unknown error' }, 'Failed to check or enqueue initial jobs')
    }
  })()
})

// Graceful shutdown
process.on('SIGTERM', () => { jobWorker.stop(); stopImportWorkers(); shutdownQueues(); stopBot(); stopMessengers(); server.close() })
process.on('SIGINT',  () => { jobWorker.stop(); stopImportWorkers(); shutdownQueues(); stopBot(); stopMessengers(); server.close() })

// Запобігти краш від непойманих помилок
process.on('uncaughtException', (err) => {
  logger.fatal({ err }, 'uncaughtException — зупиняємо сервер')
  process.exit(1)
})
process.on('unhandledRejection', (reason) => {
  logger.fatal({ reason }, 'unhandledRejection — зупиняємо сервер')
  process.exit(1)
})
}

// Vercel імпортує Express-застосунок як serverless-функцію. Фонові воркери,
// Telegram polling та окремий HTTP-listener там запускати не можна. Звичайний
// локальний/довгоживучий сервер зберігає попередню поведінку.
if (!process.env.VERCEL) {
  startStandaloneServer()
}
