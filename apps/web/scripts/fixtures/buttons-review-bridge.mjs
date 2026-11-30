// Вигадана «каса» для знімків екранів (buttons-review-shots.mjs): window.forsageDesktop, що відповідає на будь-який виклик.
// Відомі виклики — з вигаданих даних нижче; невідомі — порожнім списком чи порожнім обʼєктом за назвою методу (і записуються
// в window.__calls, щоб було видно, чого бракує). Нічого не пише й нікуди не ходить.
export function bridgeInit() {
  const day = n => new Date(Date.UTC(2026, 10, 29 - n, 9, 30)).toISOString()
  const id = n => '74bea2cd-26be-4e83-a8aa-' + String(n).padStart(12, '0')
  const product = (n, sku, name, extra = {}) => ({
    id: id(n), tenant_id: 't', sku, name, barcode: '48200000' + String(n).padStart(5, '0'), unit: 'шт', purchase_price: 10000 + n * 731, retail_price: 15000 + n * 1050,
    qty_on_hand: n % 5 === 0 ? 0 : n % 7 + 1, qty_reserved: n % 4 === 0 ? 1 : 0, qty_available: n % 5 === 0 ? 0 : n % 7 + (n % 4 === 0 ? 0 : 1), reorder_point: 2,
    is_active: 1, is_service: 0, requires_core_return: 0, core_deposit_amount: 0, storage_bin: 'A-' + n, is_favorite: n < 3 ? 1 : 0, photo_url: null, specs_json: null,
    brand_id: 'b' + (n % 4), brand_name: ['MANN-FILTER', 'BOSCH', 'Castrol', 'TRW'][n % 4], category_id: 'c' + (n % 3), category_name: ['Фільтри', 'Оливи', 'Гальмівна система'][n % 3],
    cross_numbers_count: n % 3, created_at: day(30), updated_at: day(1), notes: null, ...extra,
  })
  const products = [
    product(1, 'W712/95', 'Фільтр масляний MANN W712/95'), product(2, 'F026407143', 'Фільтр масляний BOSCH F026407143'),
    product(3, '15669A', 'Олива моторна Castrol EDGE 5W-30 LL 4л 15669A'), product(4, 'GDB1330', 'Колодки гальмівні передні TRW GDB1330'),
    product(5, '64210', 'Лампа H7 12V 55W Osram 64210'), product(6, 'WA6684', 'Фільтр повітряний WIX WA6684'),
    product(7, 'OC 90', 'Фільтр масляний KNECHT OC 90'), product(8, '0986452041', 'Фільтр масляний BOSCH 0 986 452 041'),
  ]
  const staff = [
    { id: 'u-owner', full_name: 'Власник', role: 'owner', phone: '+380990000000', email: 'owner@example.test', is_active: 1, can_login: 1 },
    { id: 'u-man', full_name: 'Менеджер Ельдар', role: 'manager', phone: '+380990000001', email: null, is_active: 1, can_login: 1 },
    { id: 'u-cash', full_name: 'Касир Олексій', role: 'cashier', phone: '+380990000002', email: null, is_active: 1, can_login: 1 },
  ]
  const customers = [
    { id: id(101), full_name: 'Олександр Коваленко', phone: '+380960000001', email: null, discount_percent: 3, balance: 0, bonus_balance: 1250, total_spent: 1890000, notes: null, created_at: day(40), cars: [] },
    { id: id(102), full_name: 'ТОВ «Агроснаб»', phone: '+380670000003', email: 'agro@example.test', discount_percent: 5, balance: -45000, bonus_balance: 0, total_spent: 9200000, notes: 'Безготівка', created_at: day(90), cars: [] },
    { id: id(103), full_name: 'Іван', phone: '+380930000004', email: null, discount_percent: 0, balance: 0, bonus_balance: 0, total_spent: 125000, notes: null, created_at: day(3), cars: [] },
  ]
  const suppliers = [
    { id: id(201), name: 'Vitol', phone: '+380500000010', contact_person: 'Сергій', email: null, notes: null, is_active: 1, balance: -1250000, debt: 1250000, created_at: day(200) },
    { id: id(202), name: 'Омега', phone: '+380500000011', contact_person: null, email: 'omega@example.test', notes: null, is_active: 1, balance: 0, debt: 0, created_at: day(100) },
  ]
  const item = (n, p, extra) => ({ id: id(n), order_id: id(300), name: p.name, sku: p.sku, product_id: p.id, supplier_id: null, source_type: 'warehouse', item_type: 'product', item_status: 'pending', buy_price: p.purchase_price, sell_price: p.retail_price, qty: 1, expected_date: null, ...extra })
  const orderItems = [
    item(301, products[0], {}),
    item(302, products[3], { source_type: 'supplier', supplier_id: id(201), item_status: 'ordered', expected_date: day(-1) }),
    item(303, products[2], { qty: 2, item_status: 'arrived' }),
  ]
  const cust = c => ({ id: c.id, phone: c.phone, full_name: c.full_name })
  const order = (n, status, c, items, extra) => ({ id: id(n), order_number: n - 86, kp_number: null, customer_id: c?.id ?? null, chat_id: null, manager_id: 'u-man', vehicle_info: null, status, prepayment: 0, prepayment_method: null,
    total_amount: items.reduce((s, i) => s + i.sell_price * i.qty, 0), total_paid: 0, discount_amount: 0, sale_id: null, pickup_deadline_at: null, pickup_cell: null, comment: null, source: 'phone', created_at: day(1), updated_at: day(0), sent_to_telegram_at: null, customer: c ? cust(c) : null, items, activity: [], ...extra })
  const orders = [
    order(300, 'in_progress', customers[0], orderItems, { prepayment: 50000, prepayment_method: 'cash', total_paid: 50000, vehicle_info: { make: 'Renault', model: 'Logan', year: 2012, vin: 'VF1LSRAD123456789' }, comment: 'Передзвонити після 18:00' }),
    order(310, 'lead', customers[2], [item(311, products[5], { order_id: id(310) })], { source: 'site', created_at: day(2) }),
    order(320, 'ready', customers[1], [item(321, products[1], { order_id: id(320), qty: 4, item_status: 'arrived' })], { source: 'walk_in', pickup_cell: 'B-2', created_at: day(4) }),
  ]
  const invoiceItems = products.slice(0, 4).map((p, i) => ({ id: id(410 + i), invoice_id: id(400), product_id: p.id, qty: i + 1, purchase_price: p.purchase_price, total: p.purchase_price * (i + 1),
    product: { id: p.id, sku: p.sku, name: p.name, unit: 'шт', retail_price: p.retail_price, barcode: p.barcode, storage_bin: p.storage_bin, category_id: p.category_id, photo_url: null } }))
  const invoice = (n, number, status, items, extra) => ({ id: id(n), supplier_id: id(201), invoice_number: number, status, total: items.reduce((s, i) => s + i.total, 0) || 1250000, paid_amount: 0, payment_method: null, notes: null,
    posted_by: status === 'posted' ? 'u-owner' : null, posted_at: status === 'posted' ? day(13) : null, created_at: day(0), updated_at: day(0), supplier: { id: id(201), name: 'Vitol' }, items, ...extra })
  const invoices = [
    invoice(400, 'UT-26784', 'posted', invoiceItems, { posted_at: day(0) }),
    invoice(401, '36214', 'posted', [], { created_at: day(13) }),
  ]
  const shift = { id: id(500), shift_number: 88, cashier_id: 'u-owner', cashier_name: 'Власник', status: 'open', opened_at: day(0), opening_cash: 50000, cash_sales: 312000, card_sales: 145000, total_sales: 457000, sales_count: 9 }
  const sales = [1, 2, 3].map(n => ({ id: id(600 + n), sale_number: 1200 + n, receipt_number: 1200 + n, total: 37000 * n, status: 'completed', payment_method: n === 2 ? 'card' : 'cash', cashier_id: 'u-owner', cashier_name: 'Власник', customer_id: n === 1 ? id(101) : null, customer_name: n === 1 ? 'Олександр Коваленко' : null, completed_at: day(0), created_at: day(0), shift_id: shift.id, items_count: n, sale_items: [{ id: id(650 + n), product_id: id(1), product_name: products[0].name, name: products[0].name, sku: 'W712/95', qty: n, unit_price: 37000, total: 37000 * n }] }))
  const F = {
    getRuntimeInfo: { build: { releaseId: '20261129T120000-review', builtAt: day(0) }, version: '0.1.0', platform: 'win32', dataPath: 'C:\\Forsage\\data', lan: { mode: 'hub' } },
    'auth.restore': staff[0], 'auth.pinRoster': [], 'auth.rememberedStatus': { locked: false, available: false },
    'link.status': { registered: true, online: true, lastSeenAt: day(0) },
    'staff.list': staff, 'staff.listStaff': staff,
    'pos.getOpenShift': shift, 'catalog.listStaff': staff, 'pos.listSuspended': [], 'orders.listReady': [], 'orders.itemPhotos': {}, 'orders.listPayments': [],
    'inventory.listSessions': { data: [{ id: id(700), name: 'Ревізія полиці A', status: 'in_progress', created_at: day(1), started_at: day(1), items_count: 42, counted: 30, created_by_name: 'Власник' }, { id: id(701), name: 'Повна ревізія 15.11', status: 'completed', created_at: day(14), completed_at: day(13), items_count: 1240, counted: 1240, created_by_name: 'Власник' }], pagination: { page: 1, per_page: 20, total: 2, total_pages: 1 } },
    'externalBackup.status': { folder: 'E:\\Forsage', available: true, same_drive: false, last_copy_at: day(0), last_error: null, stale: false, running: false, copies: [] },
    'shiftBackups.status': [], 'problems.list': [], 'problems.summary': { open: 0, errors: 0, warnings: 0 }, 'print.listPrinters': [{ name: 'XP-80', displayName: 'XP-80', isDefault: true }],
    'fiscal.getConfig': { enabled: false, provider: 'none', folder: null, cashierName: null, comPort: null },
    'staff.outboxPreview': { rows: 0, bytes: 0, older_than: day(30), journal_rows: 0, journal_bytes: 0 },
    'catalog.getSettings': { store_name: 'Форсаж', markup_grid: [] },
    'lan.phoneAccess': { enabled: false, key: null, addresses: ['192.168.0.10'], port: 8787, hub: true }, 'staff.listUsers': staff, 'staff.dailySummary': [], 'staff.salarySummary': [], 'staff.listCommissionRules': [],
    'staff.myRights': { orders: true, purchase_prices: true, reports: true, writeoffs: true },
    'pos.expectedCash': { opening_cash: 50000, cash_sales: 312000, cash_returns: 0, cash_in: 0, cash_out: 0, expected: 362000 },
    'catalog.listProducts': { data: products, total: products.length }, 'catalog.listPopular': products, 'catalog.listAnalogs': [products[1], products[6]],
    'catalog.listCategories': [{ id: 'c0', name: 'Фільтри', sort_order: 1 }, { id: 'c1', name: 'Оливи', sort_order: 2 }, { id: 'c2', name: 'Гальмівна система', sort_order: 3 }],
    'catalog.listBrands': [{ id: 'b0', name: 'MANN-FILTER', country: null }, { id: 'b1', name: 'BOSCH', country: null }, { id: 'b2', name: 'Castrol', country: null }, { id: 'b3', name: 'TRW', country: null }],
    'catalog.listCrossNumbers': [{ id: 'x1', number: 'OC 90', source: 'manual', brand: 'KNECHT' }, { id: 'x2', number: 'F026407143', source: 'omega', brand: 'BOSCH' }],
    'orders.count': 3, 'orders.offlineStatus': { client: false, connected: true, pending: 0, blocked: 0, lastError: null },
    'supply.listSuppliers': { data: suppliers }, 'auth.restoreServerSession': null, 'link.assistant': null, getBuildInfo: { build: { releaseId: '20261129T120000-review' }, lan: { mode: 'hub' } },
    'catalog.search': products, 'catalog.searchProducts': products, 'catalog.get': products[0], 'catalog.getProduct': products[0], 'catalog.findById': products[0],
    'pos.listCustomers': { data: customers, pagination: { page: 1, per_page: 50, total: customers.length, total_pages: 1 } }, 'pos.getCustomer': customers[0],
    'pos.searchCustomers': customers, 'pos.listDebtors': [], 'pos.getCustomerDeposit': { balance: 0, transactions: [] }, 'pos.customerHistory': { data: [], has_more: false },
    'pos.listCustomerVehicles': [{ id: 'v1', customer_id: id(101), make: 'Renault', model: 'Logan', year: 2012, vin: 'VF1LSRAD123456789', plate: 'AE1234KX' }],
    'lan.firstRunStatus': { canPair: false, mode: 'hub', configured: true }, 'lan.getStatus': { mode: 'hub', port: 8787, hubAddress: '', accessKey: '', allowedUserId: '', addresses: ['192.168.0.10'], running: true, connected: true, lastError: null },
    'supply.getSupplier': suppliers[0], 'supply.getDebts': { data: [] },
    'orders.list': orders, 'orders.get': orders[0],
    'supply.listInvoices': { data: invoices, pagination: { page: 1, per_page: 50, total: invoices.length, total_pages: 1 } }, 'supply.getInvoice': invoices[0],
    'pos.listSales': { data: sales, pagination: { page: 1, per_page: 50, total: sales.length, total_pages: 1 } },
    'warehouse.listWriteoffs': { data: [], pagination: { page: 1, per_page: 50, total: 0, total_pages: 0 } },
  }
  window.__FIX = F
  window.__calls = []
  const guess = name => /^(list|search|recent|history|find\w*s$|get\w*s$|top|suggest)|s$|List$|Rows$|Items$/.test(name) ? [] : /count|Count|total/.test(name) ? 0 : /^(is|has|can)/.test(name) ? false : {}
  const make = pathParts => new Proxy(function () {}, {
    get(_target, key) {
      if (key === 'then' || typeof key === 'symbol') return undefined
      return make([...pathParts, key])
    },
    apply(_target, _this, args) {
      const key = pathParts.join('.')
      const name = pathParts[pathParts.length - 1]
      const known = Object.prototype.hasOwnProperty.call(window.__FIX, key)
      window.__calls.push({ path: key, unknown: !known })
      // Підписки на події (onX) повертають «відписатися», без обіцянки.
      if (/^on[A-Z]/.test(name) || name === 'reportError' || name === 'restoreInputFocus') return () => undefined
      const value = known ? window.__FIX[key] : guess(name)
      return Promise.resolve(typeof value === 'function' ? value(...args) : JSON.parse(JSON.stringify(value)))
    },
  })
  window.forsageDesktop = make([])
}

// Екрани для обходу. hash — адреса в програмі (каса працює з hash-маршрутами); act — що натиснути перед знімком.
export const SCREENS = [
  { name: 'kasa', hash: '#/pos' },
  { name: 'kasa-poshuk', hash: '#/pos', act: async page => { await page.getByPlaceholder(/пошук/i).first().click(); await page.keyboard.type('фільтр', { delay: 20 }); await page.waitForTimeout(900) } },
  { name: 'kasa-chek', hash: '#/pos', act: async page => {
    await page.getByPlaceholder(/пошук/i).first().click(); await page.keyboard.type('фільтр', { delay: 20 }); await page.waitForTimeout(900)
    await page.keyboard.press('Enter'); await page.waitForTimeout(400); await page.keyboard.press('Escape')
  } },
  { name: 'cheky', hash: '#/sales' },
  { name: 'tovary', hash: '#/products' },
  { name: 'tovar-kartka', hash: '#/products/74bea2cd-26be-4e83-a8aa-000000000001' },
  { name: 'tovar-novyi', hash: '#/products/new' },
  { name: 'klienty', hash: '#/customers' },
  { name: 'klient-kartka', hash: '#/customers/74bea2cd-26be-4e83-a8aa-000000000101' },
  { name: 'zamovlennya', hash: '#/orders' },
  { name: 'zamovlennya-blank', hash: '#/orders/new' },
  { name: 'zamovlennya-blank-pozytsii', hash: '#/orders/new', act: async page => {
    await page.getByText(/Швидке замовлення/i).first().click(); await page.waitForTimeout(600)
    await page.getByPlaceholder(/артикул|пошук|назв/i).first().click(); await page.keyboard.type('фільтр', { delay: 20 }); await page.waitForTimeout(900)
    await page.keyboard.press('Enter'); await page.waitForTimeout(500)
  } },
  { name: 'zamovlennya-kartka', hash: '#/orders/74bea2cd-26be-4e83-a8aa-000000000300' },
  { name: 'zamovyty-postachalnykam', hash: '#/supplier-order' },
  { name: 'zbirka', hash: '#/inventory/picking' },
  { name: 'postachalnyky', hash: '#/suppliers' },
  { name: 'postachalnyk-kartka', hash: '#/suppliers/74bea2cd-26be-4e83-a8aa-000000000201' },
  { name: 'nakladni', hash: '#/suppliers/invoices' },
  { name: 'nakladna-nova', hash: '#/suppliers/invoices/new' },
  { name: 'nakladna-kartka', hash: '#/suppliers/invoices/74bea2cd-26be-4e83-a8aa-000000000400' },
  { name: 'reviziya', hash: '#/inventory' },
  { name: 'spysannya', hash: '#/inventory/writeoffs' },
  { name: 'shi-pomichnyk', hash: '#/ai-assistant' },
  { name: 'analityka', hash: '#/analytics/statistics' },
  { name: 'analityka-prodazhi', hash: '#/analytics/sales' },
  { name: 'nalashtuvannya', hash: '#/settings' },
  { name: 'pratsivnyky', hash: '#/staff' },
  { name: 'rukh-koshtiv', hash: '#/cashflow' },
  { name: 'povernennya', hash: '#/returns' },
  { name: 'sait', hash: '#/site' },
]
