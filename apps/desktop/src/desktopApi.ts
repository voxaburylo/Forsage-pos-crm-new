// 22.11.2026: перелік дій програми каси (назва → канал). Один для програми (preload) і для вебу,
// який виконує ці самі дії на головному ПК через сервер (apps/web/src/lib/remoteDesktop). Без Electron.
export interface DesktopInvoker { invoke(channel: string, ...args: unknown[]): Promise<unknown> }

export function createDesktopApi(ipcRenderer: DesktopInvoker) {
  return {
    /** 22.11.2026: зв'язок головного ПК із сервером власним ключем (працює й на екрані входу). */
    link: {
      status: () => ipcRenderer.invoke('desktop:link:status'),
      wake: () => ipcRenderer.invoke('desktop:link:wake'),
      register: (token: string) => ipcRenderer.invoke('desktop:link:register', token),
      commandsTaken: () => ipcRenderer.invoke('desktop:link:commands-taken'),
      configureCloud: () => ipcRenderer.invoke('desktop:link:configure-cloud'),
      pushOutbox: () => ipcRenderer.invoke('desktop:link:push-outbox'),
      assistant: (input: { method: string; path: string; body?: string }) => ipcRenderer.invoke('desktop:link:assistant', input),
    },
    // 30.11.2026: товари постачальників для бланка замовлення — і з ПК менеджера (через головний ПК).
    supplierOffers: {
      get: (input: { kind: 'search' | 'crosses' | 'details' | 'by-barcode' | 'barcode-price'; q: string }) => ipcRenderer.invoke('desktop:supplier-offers:get', input),
      // 04.12.2026: фото товару постачальника з диска головного ПК (працює без інтернету).
      photo: (input: { url: string }) => ipcRenderer.invoke('desktop:supplier-offers:photo', input),
    },
    // 07.12.2026 (пакет 181): доступи постачальників на головному ПК — без сервера на Vercel (лише власник, лише цей ПК).
    supplierAccess: {
      status: () => ipcRenderer.invoke('desktop:supplier-access:status'),
      save: (input: { provider: 'autotechnics' | 'omega' | 'gpl' | 'elit'; key?: string; login?: string; password?: string }) => ipcRenderer.invoke('desktop:supplier-access:save', input),
      remove: (input: { provider: 'autotechnics' | 'omega' | 'gpl' }) => ipcRenderer.invoke('desktop:supplier-access:remove', input),
    },
    auth: {
      login: (phone: string, password: string) => ipcRenderer.invoke('desktop:auth:login', phone, password),
      loginByPassword: (password: string) => ipcRenderer.invoke('desktop:auth:login-password', password),
      pinRoster: () => ipcRenderer.invoke('desktop:auth:pin-roster'),
      /** 22.11.2026: виконати на головному ПК запит, що прийшов із вебу, від імені його працівника. */
      executeWebRequest: (userId: string, channel: string, args: unknown[]) => ipcRenderer.invoke('desktop:web-rpc:execute', userId, channel, args),
      loginByPin: (pin: string) => ipcRenderer.invoke('desktop:auth:login-pin', pin),
      loginOnline: (phone: string, password: string) => ipcRenderer.invoke('desktop:auth:login-online', phone, password),
      logout: () => ipcRenderer.invoke('desktop:auth:logout'),
      rememberedStatus: () => ipcRenderer.invoke('desktop:auth:remembered-status'),
      restore: () => ipcRenderer.invoke('desktop:auth:restore'),
      saveServerSession: (tokens: { access_token: string; refresh_token: string }) => ipcRenderer.invoke('desktop:auth:save-server-session', tokens),
      restoreServerSession: () => ipcRenderer.invoke('desktop:auth:restore-server-session'),
    },
    getRuntimeInfo: () => ipcRenderer.invoke('desktop:get-runtime-info'),
    getBuildInfo: () => ipcRenderer.invoke('desktop:get-runtime-info-build'),
    lan: {
      firstRunStatus: () => ipcRenderer.invoke('desktop:lan:first-run-status'),
      discover: () => ipcRenderer.invoke('desktop:lan:discover'),
      pair: (input: { hubAddress: string; accessKey?: string; ownerPhone?: string; ownerPassword?: string; port?: number }) => ipcRenderer.invoke('desktop:lan:pair', input),
      getStatus: () => ipcRenderer.invoke('desktop:lan:get-status'),
      update: (input: unknown) => ipcRenderer.invoke('desktop:lan:update', input),
      test: () => ipcRenderer.invoke('desktop:lan:test'),
      diagnose: () => ipcRenderer.invoke('desktop:lan:diagnose'),
      allowFirewall: () => ipcRenderer.invoke('desktop:lan:allow-firewall'),
      /** 27.11.2026: код і адреса для телефонів через Wi-Fi (QR-код у налаштуваннях головного ПК). */
      phoneAccess: () => ipcRenderer.invoke('desktop:lan:phone-access'),
      setPhoneAccess: (action: 'enable' | 'rotate' | 'disable') => ipcRenderer.invoke('desktop:lan:phone-access-set', action),
      /** 28.11.2026: ПК менеджера — закрити програму, поставити завантажену нову версію й відкрити програму знову. */
      updateNow: () => ipcRenderer.invoke('desktop:lan:update-now'),
    },
    /** 27.11.2026: телефон (через сервер, від імені того, хто увійшов) отримує адресу, код і сеанс для роботи через Wi-Fi. */
    phone: {
      wifiPairing: () => ipcRenderer.invoke('desktop:phone:wifi-pairing'),
    },
    problems: {
      list: (options?: { includeResolved?: boolean; limit?: number }) =>
        ipcRenderer.invoke('desktop:problems:list', options),
      summary: () => ipcRenderer.invoke('desktop:problems:summary'),
      resolve: (id: string) => ipcRenderer.invoke('desktop:problems:resolve', id),
      resolveAll: () => ipcRenderer.invoke('desktop:problems:resolve-all'),
      export: () => ipcRenderer.invoke('desktop:problems:export'),
    },
    backupNow: () => ipcRenderer.invoke('desktop:backup-now'),
    shiftBackups: {
      pending: () => ipcRenderer.invoke('desktop:backup:pending'),
      status: () => ipcRenderer.invoke('desktop:backup:status'),
      upload: (id: string, url: string, part?: number) => ipcRenderer.invoke('desktop:backup:upload', id, url, part),
      confirmed: (id: string, sha: string) => ipcRenderer.invoke('desktop:backup:confirmed', id, sha),
      failed: (id: string, message: string) => ipcRenderer.invoke('desktop:backup:failed', id, message),
    },
    listBackups: () => ipcRenderer.invoke('desktop:backup:list'),
    restoreBackup: (fileName: string) => ipcRenderer.invoke('desktop:backup:restore', fileName),
    fetchCloudBackup: (request: unknown) => ipcRenderer.invoke('desktop:backup:fetch-cloud', request),
    externalBackup: {
      status: () => ipcRenderer.invoke('desktop:backup:external-status'),
      choose: () => ipcRenderer.invoke('desktop:backup:external-choose'),
      use: (drive: string) => ipcRenderer.invoke('desktop:backup:external-use', drive),
      clear: () => ipcRenderer.invoke('desktop:backup:external-clear'),
      run: () => ipcRenderer.invoke('desktop:backup:external-run'),
      importCopy: (fileName: string) => ipcRenderer.invoke('desktop:backup:external-import', fileName),
    },
    catalog: {
      findByBarcode: (barcode: string) =>
        ipcRenderer.invoke('desktop:catalog:find-by-barcode', barcode),
      findById: (id: string) =>
        ipcRenderer.invoke('desktop:catalog:find-by-id', id),
      findBySku: (sku: string) =>
        ipcRenderer.invoke('desktop:catalog:find-by-sku', sku),
      listProducts: (options?: unknown) =>
        ipcRenderer.invoke('desktop:catalog:list-products', options),
      listProductBarcodes: () =>
        ipcRenderer.invoke('desktop:catalog:list-product-barcodes'),
      agentScan: (input: unknown) => ipcRenderer.invoke('desktop:catalog:agent-scan', input),
      cleanupScan: () => ipcRenderer.invoke('desktop:catalog:cleanup-scan'),
      cleanupPreview: (input: unknown) => ipcRenderer.invoke('desktop:catalog:cleanup-preview', input),
      cleanupApply: (input: unknown) => ipcRenderer.invoke('desktop:catalog:cleanup-apply', input),
      cleanupApplySku: (input: unknown) => ipcRenderer.invoke('desktop:catalog:cleanup-apply-sku', input),
      cleanupTidyPlan: () => ipcRenderer.invoke('desktop:catalog:cleanup-tidy-plan'),
      cleanupTidyApply: (input: unknown) => ipcRenderer.invoke('desktop:catalog:cleanup-tidy-apply', input),
      agentApply: (input: unknown) => ipcRenderer.invoke('desktop:catalog:agent-apply', input),
      agentFingerprints: (ids: unknown) => ipcRenderer.invoke('desktop:catalog:agent-fingerprints', ids),
      listCategories: () =>
        ipcRenderer.invoke('desktop:catalog:list-categories'),
      listBrands: () =>
        ipcRenderer.invoke('desktop:catalog:list-brands'),
      createCategory: (name: string, sortOrder?: number) =>
        ipcRenderer.invoke('desktop:catalog:create-category', name, sortOrder),
      updateCategory: (id: string, name: string) =>
        ipcRenderer.invoke('desktop:catalog:update-category', id, name),
      deleteCategory: (id: string) =>
        ipcRenderer.invoke('desktop:catalog:delete-category', id),
      createBrand: (name: string, country?: string | null) =>
        ipcRenderer.invoke('desktop:catalog:create-brand', name, country),
      updateBrand: (id: string, input: unknown) =>
        ipcRenderer.invoke('desktop:catalog:update-brand', id, input),
      deleteBrand: (id: string) =>
        ipcRenderer.invoke('desktop:catalog:delete-brand', id),
      generateBarcode: () =>
        ipcRenderer.invoke('desktop:catalog:generate-barcode'),
      listStaff: () =>
        ipcRenderer.invoke('desktop:catalog:list-staff'),
      getSettings: () =>
        ipcRenderer.invoke('desktop:catalog:get-settings'),
      updateSettings: (input: unknown, expected?: Record<string, unknown>) =>
        ipcRenderer.invoke('desktop:catalog:update-settings', input, expected),
      searchProducts: (query: string, limit?: number) =>
        ipcRenderer.invoke('desktop:catalog:search-products', query, limit),
      analytics: (input: unknown) => ipcRenderer.invoke('desktop:catalog:analytics', input),
      applyBatch: (input: unknown) => ipcRenderer.invoke('desktop:catalog:apply-batch', input),
      saveProduct: (product: unknown, options?: { reuseExistingSku?: boolean }) =>
        ipcRenderer.invoke('desktop:catalog:save-product', product, options),
      savePhoto: (folder: string, bytes: ArrayBuffer) =>
        ipcRenderer.invoke('desktop:catalog:save-photo', folder, bytes),
      deletePhoto: (photoUrl: string) =>
        ipcRenderer.invoke('desktop:catalog:delete-photo', photoUrl),
      photoThumbnails: (productIds: string[]) =>
        ipcRenderer.invoke('desktop:catalog:photo-thumbnails', productIds),
      deleteProduct: (id: string) =>
        ipcRenderer.invoke('desktop:catalog:delete-product', id),
      listPopular: (limit?: number) =>
        ipcRenderer.invoke('desktop:catalog:list-popular', limit),
      listCrossNumbers: (productId: string) =>
        ipcRenderer.invoke('desktop:catalog:list-cross-numbers', productId),
      changeCrossNumbers: (productId: string, change: unknown) =>
        ipcRenderer.invoke('desktop:catalog:change-cross-numbers', productId, change),
      listAnalogs: (productId: string, limit?: number) =>
        ipcRenderer.invoke('desktop:catalog:list-analogs', productId, limit),
      negativeStock: () => ipcRenderer.invoke('desktop:catalog:negative-stock'),
    },
    supplierCatalog: {
      importOperationIds: true,
      resolveImport: (operationId: string) => ipcRenderer.invoke('desktop:supplier-catalog:resolve-import', operationId),
      list: (options?: unknown) =>
        ipcRenderer.invoke('desktop:supplier-catalog:list', options),
      listImports: (tenantId?: string, limit?: number) =>
        ipcRenderer.invoke('desktop:supplier-catalog:list-imports', tenantId, limit),
      getImport: (id: string, tenantId?: string) =>
        ipcRenderer.invoke('desktop:supplier-catalog:get-import', id, tenantId),
      create: (input: unknown) =>
        ipcRenderer.invoke('desktop:supplier-catalog:create', input),
      update: (id: string, input: unknown, tenantId?: string) =>
        ipcRenderer.invoke('desktop:supplier-catalog:update', id, input, tenantId),
      delete: (id: string, tenantId?: string) =>
        ipcRenderer.invoke('desktop:supplier-catalog:delete', id, tenantId),
      importRows: (filename: string, rows: unknown[], options: unknown) =>
        ipcRenderer.invoke('desktop:supplier-catalog:import-rows', filename, rows, options),
    },
    staff: {
        listUsers: (includeArchived?: boolean) => ipcRenderer.invoke('desktop:staff:list-users', includeArchived),
        restoreUser: (id: string) => ipcRenderer.invoke('desktop:staff:restore-user', id),
        saveSettings: (id: string, input: unknown, rules: unknown[]) => ipcRenderer.invoke('desktop:staff:save-settings', id, input, rules),
      saveServerUser: (input: unknown, password?: string) => ipcRenderer.invoke('desktop:staff:save-server-user', input, password),
      updateUser: (id: string, input: unknown) => ipcRenderer.invoke('desktop:staff:update-user', id, input),
      deleteUser: (id: string) => ipcRenderer.invoke('desktop:staff:delete-user', id),
      saveServerPassword: (id: string, password: string) => ipcRenderer.invoke('desktop:staff:save-server-password', id, password),
      saleAccess: () => ipcRenderer.invoke('desktop:staff:sale-access'),
      setSaleAccess: (id: string, enabled: boolean) => ipcRenderer.invoke('desktop:staff:set-sale-access', id, enabled),
      webAccess: () => ipcRenderer.invoke('desktop:staff:web-access'),
      setWebAccess: (id: string, enabled: boolean) => ipcRenderer.invoke('desktop:staff:set-web-access', id, enabled),
      rights: () => ipcRenderer.invoke('desktop:staff:rights'),
      outboxPreview: () => ipcRenderer.invoke('desktop:maintenance:outbox-preview'),
      outboxCompact: () => ipcRenderer.invoke('desktop:maintenance:outbox-compact'),
      setRight: (id: string, right: string, enabled: boolean) => ipcRenderer.invoke('desktop:staff:set-right', id, right, enabled),
      myRights: () => ipcRenderer.invoke('desktop:staff:my-rights'),
      depositAccess: () => ipcRenderer.invoke('desktop:staff:deposit-access'),
      setDepositAccess: (id: string, enabled: boolean) => ipcRenderer.invoke('desktop:staff:set-deposit-access', id, enabled),
      employeePricing: () => ipcRenderer.invoke('desktop:staff:employee-pricing'),
      setEmployeePricing: (id: string, value: unknown) => ipcRenderer.invoke('desktop:staff:set-employee-pricing', id, value),
      setPin: (userId: string, pin: string) => ipcRenderer.invoke('desktop:staff:set-pin', userId, pin),
      /** 22.11.2026: застосувати PIN/пароль, змінений у вебі (лише хеш; автор — із команди сервера). */
      applyRemoteSecret: (requestedBy: string, payload: unknown) => ipcRenderer.invoke('desktop:staff:apply-remote-secret', requestedBy, payload),
      verifyPin: (userId: string, pin: string) => ipcRenderer.invoke('desktop:staff:verify-pin', userId, pin),
      listCommissionRules: () => ipcRenderer.invoke('desktop:staff:list-commission-rules'),
      createCommissionRule: (input: unknown) => ipcRenderer.invoke('desktop:staff:create-commission-rule', input),
      deleteCommissionRule: (id: string) => ipcRenderer.invoke('desktop:staff:delete-commission-rule', id),
      listSalary: (input?: unknown) => ipcRenderer.invoke('desktop:staff:list-salary', input),
      salarySummary: (period?: string) => ipcRenderer.invoke('desktop:staff:salary-summary', period),
      dailySummary: (workDate?: string) => ipcRenderer.invoke('desktop:staff:daily-summary', workDate),
      tireServiceReport: (workDate?: string) => ipcRenderer.invoke('desktop:staff:tire-service-report', workDate),
      tireCashHandover: (input: unknown) => ipcRenderer.invoke('desktop:staff:tire-cash-handover', input),
      createSalary: (input: unknown) => ipcRenderer.invoke('desktop:staff:create-salary', input),
      dailyPayout: (input: unknown) => ipcRenderer.invoke('desktop:staff:daily-payout', input),
      payoutList: (workDate?: string) => ipcRenderer.invoke('desktop:staff:payout-list', workDate),
      resolveOperation: (kind: 'salary' | 'daily-salary', operationId: string) => ipcRenderer.invoke('desktop:staff:resolve-operation', kind, operationId),
      deleteSalary: (id: string) => ipcRenderer.invoke('desktop:staff:delete-salary', id),
    },  warehouse: {
      listConsumptions: (input: unknown) => ipcRenderer.invoke('desktop:warehouse:list-consumptions', input),
      resolveOperation: (kind: 'movement' | 'reserve' | 'consumption', id: string) => ipcRenderer.invoke('desktop:warehouse:resolve-' + kind, id),
      createConsumption: (input: unknown) => ipcRenderer.invoke('desktop:warehouse:create-consumption', input),
      listMovements: (input?: unknown) => ipcRenderer.invoke('desktop:warehouse:list-movements', input),
      createMovement: (input: unknown) => ipcRenderer.invoke('desktop:warehouse:create-movement', input),
      listReserves: (tenantId?: string) => ipcRenderer.invoke('desktop:warehouse:list-reserves', tenantId),
      createReserve: (input: unknown) => ipcRenderer.invoke('desktop:warehouse:create-reserve', input),
      releaseReserve: (id: string, tenantId?: string) => ipcRenderer.invoke('desktop:warehouse:release-reserve', id, tenantId),
      writeoffsSummary: (input: { month: string }) => ipcRenderer.invoke('desktop:warehouse:writeoffs-summary', input),
      listWriteoffs: (input?: unknown) => ipcRenderer.invoke('desktop:warehouse:list-writeoffs', input),
      getWriteoff: (id: string, tenantId?: string) => ipcRenderer.invoke('desktop:warehouse:get-writeoff', id, tenantId),
      getWriteoffByOperation: (id: string) => ipcRenderer.invoke('desktop:warehouse:get-writeoff-by-operation', id),
      createWriteoff: (input: unknown) => ipcRenderer.invoke('desktop:warehouse:create-writeoff', input),
    }, purchases: {
      listRules: () => ipcRenderer.invoke('desktop:purchases:list-rules'),
      createRule: (input: unknown) => ipcRenderer.invoke('desktop:purchases:create-rule', input),
      deleteRule: (id: string) => ipcRenderer.invoke('desktop:purchases:delete-rule', id),
      suggestions: () => ipcRenderer.invoke('desktop:purchases:suggestions'),
      generateInvoices: (input: unknown) => ipcRenderer.invoke('desktop:purchases:generate-invoices', input),
      supplierNeeds: () => ipcRenderer.invoke('desktop:purchases:supplier-needs'),
      restockNeeds: () => ipcRenderer.invoke('desktop:purchases:restock-needs'),
      productSuppliers: (ids: string[]) => ipcRenderer.invoke('desktop:purchases:product-suppliers', ids),
    },
    inventory: {
      scanOperationIds: true,
      listSessions: (input?: unknown) => ipcRenderer.invoke('desktop:inventory:list-sessions', input),
      createSession: (input: unknown) => ipcRenderer.invoke('desktop:inventory:create-session', input),
      startSession: (sessionId: string, input?: unknown) => ipcRenderer.invoke('desktop:inventory:start-session', sessionId, input),
      deleteSession: (sessionId: string, tenantId?: string) => ipcRenderer.invoke('desktop:inventory:delete-session', sessionId, tenantId),
      getSession: (sessionId: string, input?: unknown) => ipcRenderer.invoke('desktop:inventory:get-session', sessionId, input),
      findProduct: (sessionId: string, input: unknown) => ipcRenderer.invoke('desktop:inventory:find-product', sessionId, input),
      count: (sessionId: string, input: unknown) => ipcRenderer.invoke('desktop:inventory:count', sessionId, input),
      createProduct: (sessionId: string, input: unknown) => ipcRenderer.invoke('desktop:inventory:create-product', sessionId, input),
      scan: (sessionId: string, input: unknown) => ipcRenderer.invoke('desktop:inventory:scan', sessionId, input),
      setItemQty: (sessionId: string, itemId: string, input: unknown) => ipcRenderer.invoke('desktop:inventory:set-item-qty', sessionId, itemId, input),
      removeItem: (sessionId: string, itemId: string, tenantId?: string, expectedRevision?: string) => ipcRenderer.invoke('desktop:inventory:remove-item', sessionId, itemId, tenantId, expectedRevision),
      labels: (sessionId: string, tenantId?: string) => ipcRenderer.invoke('desktop:inventory:labels', sessionId, tenantId),
      applyPrice: (sessionId: string, input: unknown) => ipcRenderer.invoke('desktop:inventory:apply-price', sessionId, input),
      updateProducts: (sessionId: string, input: unknown) => ipcRenderer.invoke('desktop:inventory:update-products', sessionId, input),
      complete: (sessionId: string, input?: unknown) => ipcRenderer.invoke('desktop:inventory:complete', sessionId, input),
    },
    // 17.12.2026: «Журнал дій» з бази головного ПК (repositories/localAuditLog.ts).
    audit: {
      list: (input?: unknown) => ipcRenderer.invoke('desktop:audit:list', input),
    },
    orders: {
      offlineStatus: () => ipcRenderer.invoke('desktop:orders:offline-status'),
      discardOffline: (id: string) => ipcRenderer.invoke('desktop:orders:discard-offline', id),
      resolveCustomer: (input: unknown) => ipcRenderer.invoke('desktop:orders:resolve-customer', input),
      retryOffline: (id: string) => ipcRenderer.invoke('desktop:orders:retry-offline', id),
      listReady: (input?: unknown) => ipcRenderer.invoke('desktop:orders:list-ready', input),
      list: (input?: unknown) => ipcRenderer.invoke('desktop:orders:list', input),
      count: (input: { statuses: string[]; picking?: boolean }) => ipcRenderer.invoke('desktop:orders:count', input),
      analytics: (input: unknown) => ipcRenderer.invoke('desktop:orders:analytics', input),
      attention: () => ipcRenderer.invoke('desktop:orders:attention'),
      save: (input: unknown, id?: string) => ipcRenderer.invoke('desktop:orders:save', input, id),
      getSaveResult: (operationId: string, id?: string) => ipcRenderer.invoke('desktop:orders:get-save-result', operationId, id),
      delete: (id: string, tenantId?: string) => ipcRenderer.invoke('desktop:orders:delete', id, tenantId),
      updateStatus: (id: string, status: string, tenantId?: string, expected?: string) => ipcRenderer.invoke('desktop:orders:update-status', id, status, tenantId, expected),
      updateItemStatus: (orderId: string, itemId: string, status: string, tenantId?: string, expectedUpdatedAt?: string) =>
        ipcRenderer.invoke('desktop:orders:update-item-status', orderId, itemId, status, tenantId,
          ...(expectedUpdatedAt === undefined ? [] : [expectedUpdatedAt])),
      setPickupCell: (orderId: string, cell: string, expectedUpdatedAt: string) =>
        ipcRenderer.invoke('desktop:orders:set-pickup-cell', orderId, cell, expectedUpdatedAt),
      linkProduct: (orderId: string, itemId: string, input: unknown) =>
        ipcRenderer.invoke('desktop:orders:link-product', orderId, itemId, input),
      confirmPackages: (orderId: string, expectedUpdatedAt: string) =>
        ipcRenderer.invoke('desktop:orders:confirm-packages', orderId, expectedUpdatedAt),
      cancel: (id: string, input?: unknown) => ipcRenderer.invoke('desktop:orders:cancel', id, input),
      pendingItems: (supplierId: string, tenantId?: string) => ipcRenderer.invoke('desktop:orders:pending-items', supplierId, tenantId),
      bulkArrival: (itemIds: string[], tenantId?: string, snapshot?: { order_id: string; expected_updated_at: string }) =>
        ipcRenderer.invoke('desktop:orders:bulk-arrival', itemIds, tenantId, ...(snapshot === undefined ? [] : [snapshot])),
      supplierLines: () => ipcRenderer.invoke('desktop:orders:supplier-lines'),
      cancelNotebookBatch: (input: { order_ids: string[]; customer_ids: string[] }) => ipcRenderer.invoke('desktop:orders:cancel-notebook-batch', input),
      itemPhotos: (orderId: string) => ipcRenderer.invoke('desktop:orders:item-photos', orderId),
      bulkOrdered: (itemIds: string[]) => ipcRenderer.invoke('desktop:orders:bulk-ordered', itemIds),
      arrivalFromInvoice: (invoiceId: string) => ipcRenderer.invoke('desktop:orders:arrival-from-invoice', invoiceId),
      suggestParts: (query: string) => ipcRenderer.invoke('desktop:orders:suggest-parts', query),
      get: (id: string, tenantId?: string) => ipcRenderer.invoke('desktop:orders:get', id, tenantId),
      listPayments: (orderId: string, tenantId?: string) => ipcRenderer.invoke('desktop:orders:list-payments', orderId, tenantId),
      listPaymentsByPeriod: (input?: unknown) => ipcRenderer.invoke('desktop:orders:list-payments-period', input),
      addPayment: (orderId: string, input: unknown) => ipcRenderer.invoke('desktop:orders:add-payment', orderId, input),
      complete: (orderId: string, input?: unknown) => ipcRenderer.invoke('desktop:orders:complete', orderId, input),
      partialIssue: (orderId: string, request: unknown) => ipcRenderer.invoke('desktop:orders:partial-issue', orderId, request),
      handOver: (orderId: string, itemIds?: string[], approval?: unknown) => ipcRenderer.invoke('desktop:orders:hand-over', orderId, itemIds, approval),
    },
    supply: {
      listSuppliers: (input?: unknown) => ipcRenderer.invoke('desktop:supply:list-suppliers', input),
      getSupplier: (id: string, tenantId?: string) => ipcRenderer.invoke('desktop:supply:get-supplier', id, tenantId),
      saveSupplier: (input: unknown, id?: string) => ipcRenderer.invoke('desktop:supply:save-supplier', input, id),
      deleteSupplier: (id: string, tenantId?: string) => ipcRenderer.invoke('desktop:supply:delete-supplier', id, tenantId),
      mergeSuppliers: (primaryId: string, duplicateId: string, tenantId?: string) => ipcRenderer.invoke('desktop:supply:merge-suppliers', primaryId, duplicateId, tenantId),
      getDebts: (tenantId?: string) => ipcRenderer.invoke('desktop:supply:get-debts', tenantId),
      listInvoices: (input?: unknown) => ipcRenderer.invoke('desktop:supply:list-invoices', input),
      getInvoice: (id: string, tenantId?: string) => ipcRenderer.invoke('desktop:supply:get-invoice', id, tenantId),
      createInvoice: (input: unknown) => ipcRenderer.invoke('desktop:supply:create-invoice', input),
      commitReceiving: (input: unknown) => ipcRenderer.invoke('desktop:supply:commit-receiving', input),
      createInvoiceFromAi: (input: unknown) => ipcRenderer.invoke('desktop:supply:create-invoice-from-ai', input),
      previewInvoiceFromAi: (input: unknown) => ipcRenderer.invoke('desktop:supply:preview-invoice-from-ai', input),
      prewarmInvoiceCheck: () => ipcRenderer.invoke('desktop:supply:prewarm-invoice-check'),
      updateInvoice: (id: string, input: unknown) => ipcRenderer.invoke('desktop:supply:update-invoice', id, input),
      payInvoice: (id: string, input: unknown) => ipcRenderer.invoke('desktop:supply:pay-invoice', id, input),
      postInvoice: (id: string, input?: unknown) => ipcRenderer.invoke('desktop:supply:post-invoice', id, input),
      cancelInvoice: (id: string, tenantId?: string, expectedRevision?: string) => ipcRenderer.invoke('desktop:supply:cancel-invoice', id, tenantId, expectedRevision),
      deleteInvoice: (id: string, tenantId?: string, expectedRevision?: string) => ipcRenderer.invoke('desktop:supply:delete-invoice', id, tenantId, expectedRevision),
    },
    pos: {
      openShift: (input: { cashier_id: string; opening_cash?: number; notes?: string | null }) =>
        ipcRenderer.invoke('desktop:pos:open-shift', input),
      getOpenShift: (cashierId: string) =>
        ipcRenderer.invoke('desktop:pos:get-open-shift', cashierId),
      listOpenShifts: () => ipcRenderer.invoke('desktop:pos:list-open-shifts'),
      listClosedShifts: (limit?: number) => ipcRenderer.invoke('desktop:pos:list-closed-shifts', limit),
      cashJournal: () => ipcRenderer.invoke('desktop:pos:cash-journal'),
      remoteShifts: (requestedBy: string) => ipcRenderer.invoke('desktop:pos:remote-shifts', requestedBy),
      remoteCloseShift: (requestedBy: string, input: unknown) => ipcRenderer.invoke('desktop:pos:remote-close-shift', requestedBy, input),
      checkout: (input: unknown) => ipcRenderer.invoke('desktop:pos:checkout', input),
      listSales: (input?: unknown) => ipcRenderer.invoke('desktop:pos:list-sales', input),
      dashboardSummary: (input: unknown) => ipcRenderer.invoke('desktop:pos:dashboard-summary', input),
      soldItemsReport: (input: unknown) => ipcRenderer.invoke('desktop:pos:sold-items-report', input),
      salesPeriodReport: (input: unknown) => ipcRenderer.invoke('desktop:pos:sales-period-report', input),
      controlReport: (input: unknown) => ipcRenderer.invoke('desktop:pos:control-report', input),
      listReturns: (input?: unknown) => ipcRenderer.invoke('desktop:pos:list-returns', input),
      getReturn: (id: string, tenantId?: string) => ipcRenderer.invoke('desktop:pos:get-return', id, tenantId),
      getReturnByOperation: (id: string) => ipcRenderer.invoke('desktop:pos:get-return-by-operation', id),
      getSaleForReturn: (saleId: string, tenantId?: string) => ipcRenderer.invoke('desktop:pos:get-sale-for-return', saleId, tenantId),
      createReturn: (input: unknown) => ipcRenderer.invoke('desktop:pos:create-return', input),
      refundCoreDeposit: (input: unknown) => ipcRenderer.invoke('desktop:pos:refund-core-deposit', input),
      getSale: (id: string, tenantId?: string) => ipcRenderer.invoke('desktop:pos:get-sale', id, tenantId),
      calculatePrices: (items: unknown[], tenantId?: string) => ipcRenderer.invoke('desktop:pos:calculate-prices', items, tenantId),
      suspendSale: (input: unknown) => ipcRenderer.invoke('desktop:pos:suspend-sale', input),
      listSuspended: (tenantId?: string) => ipcRenderer.invoke('desktop:pos:list-suspended', tenantId),
      resumeSale: (id: string, tenantId?: string) => ipcRenderer.invoke('desktop:pos:resume-sale', id, tenantId),
      confirmResumeSale: (id: string, tenantId?: string) => ipcRenderer.invoke('desktop:pos:confirm-resume-sale', id, tenantId),
      discardSuspendedSale: (id: string, tenantId?: string) => ipcRenderer.invoke('desktop:pos:discard-suspended-sale', id, tenantId),
      checkSaleAfterPayment: (shiftId: string, after: string, tenantId?: string) => ipcRenderer.invoke('desktop:pos:check-sale-after-payment', shiftId, after, tenantId),
      listDebtors: (limit?: number) => ipcRenderer.invoke('desktop:pos:list-debtors', limit),
      searchCustomers: (input?: unknown) => ipcRenderer.invoke('desktop:pos:search-customers', input),
      listCustomers: (input?: unknown) => ipcRenderer.invoke('desktop:pos:list-customers', input),
      findCustomerByBarcode: (barcode: string) =>
        ipcRenderer.invoke('desktop:pos:find-customer-by-barcode', barcode),
      cardBatches: () => ipcRenderer.invoke('desktop:pos:card-batches'),
      cardBatchCodes: (id: string) => ipcRenderer.invoke('desktop:pos:card-batch-codes', id),
      createCardBatch: (input: { count: number; format: 'ean13' | 'digits10' }) => ipcRenderer.invoke('desktop:pos:card-batch-create', input),
      isFreeCard: (code: string) => ipcRenderer.invoke('desktop:pos:free-card', code),
      getCustomer: (id: string, tenantId?: string) => ipcRenderer.invoke('desktop:pos:get-customer', id, tenantId),
      getCustomerSales: (id: string, tenantId?: string) => ipcRenderer.invoke('desktop:pos:get-customer-sales', id, tenantId),
      customerHistory: (id: string, kind: string, options: unknown) => ipcRenderer.invoke('desktop:pos:customer-history', id, kind, options),
      saveCustomer: (input: unknown, id?: string) => ipcRenderer.invoke('desktop:pos:save-customer', input, id),
      deleteCustomer: (id: string, tenantId?: string) => ipcRenderer.invoke('desktop:pos:delete-customer', id, tenantId),
      mergeCustomers: (input: unknown) => ipcRenderer.invoke('desktop:pos:merge-customers', input),
      listCustomerVehicles: (customerId: string, tenantId?: string) => ipcRenderer.invoke('desktop:pos:list-customer-vehicles', customerId, tenantId),
      saveCustomerVehicle: (customerId: string, input: unknown, vehicleId?: string) => ipcRenderer.invoke('desktop:pos:save-customer-vehicle', customerId, input, vehicleId),
      deleteCustomerVehicle: (customerId: string, vehicleId: string, tenantId?: string) => ipcRenderer.invoke('desktop:pos:delete-customer-vehicle', customerId, vehicleId, tenantId),
      getCustomerDeposit: (customerId: string, tenantId?: string) => ipcRenderer.invoke('desktop:pos:get-customer-deposit', customerId, tenantId),
      payDebt: (input: unknown) => ipcRenderer.invoke('desktop:pos:pay-debt', input),
      adjustDebt: (input: unknown) => ipcRenderer.invoke('desktop:pos:adjust-debt', input),
      addCustomerDeposit: (input: unknown) => ipcRenderer.invoke('desktop:pos:add-customer-deposit', input),
      payOutCustomerDeposit: (input: unknown) => ipcRenderer.invoke('desktop:pos:payout-customer-deposit', input),
      createCashOperation: (input: unknown) => ipcRenderer.invoke('desktop:pos:create-cash-operation', input),
      listCashOperations: (shiftId: string, tenantId?: string) => ipcRenderer.invoke('desktop:pos:list-cash-operations', shiftId, tenantId),
      cashOperationSummary: (shiftId: string, tenantId?: string) => ipcRenderer.invoke('desktop:pos:cash-operation-summary', shiftId, tenantId),
      expectedCash: (cashierId: string) => ipcRenderer.invoke('desktop:pos:expected-cash', cashierId),
      shiftReport: (cashierId: string) => ipcRenderer.invoke('desktop:pos:shift-report', cashierId),
      reconcile: (cashierId: string, actualAmount: number, comment: string | null) =>
        ipcRenderer.invoke('desktop:pos:reconcile', cashierId, actualAmount, comment),
      closeShift: (cashierId: string, actualAmount: number, comment: string | null, shiftId: string, keepInDrawer?: number | null) =>
        ipcRenderer.invoke('desktop:pos:close-shift', cashierId, actualAmount, comment, shiftId, keepInDrawer ?? null),
    },
    sync: {
      listPending: (limit?: number) =>
        ipcRenderer.invoke('desktop:sync:list-pending', limit),
      getPullState: () =>
        ipcRenderer.invoke('desktop:sync:get-pull-state'),
      status: () =>
        ipcRenderer.invoke('desktop:sync:status'),
      listStuck: (limit?: number) =>
        ipcRenderer.invoke('desktop:sync:list-stuck', limit),
      markPullFailed: (error: string) =>
        ipcRenderer.invoke('desktop:sync:mark-pull-failed', error),
      applyPushResults: (results: unknown[]) =>
        ipcRenderer.invoke('desktop:sync:apply-push-results', results),
      markBatchFailed: (sequences: number[], error: string) =>
        ipcRenderer.invoke('desktop:sync:mark-batch-failed', sequences, error),
    },
    print: {
      html: (html: string, options?: unknown) =>
        ipcRenderer.invoke('desktop:print:html', html, options),
      listPrinters: () => ipcRenderer.invoke('desktop:print:list-printers'),
      labelsTspl: (html: string, options: unknown) =>
        ipcRenderer.invoke('desktop:print:labels-tspl', html, options),
    },
    fiscal: {
      pickFolder: (defaultPath?: string) => ipcRenderer.invoke('desktop:fiscal:pick-folder', defaultPath),
      getConfig: () => ipcRenderer.invoke('desktop:fiscal:get-config'),
      setConfig: (update: unknown) => ipcRenderer.invoke('desktop:fiscal:set-config', update),
      registerCom: () => ipcRenderer.invoke('desktop:fiscal:register-com'),
      status: () => ipcRenderer.invoke('desktop:fiscal:status'),
      openShift: () => ipcRenderer.invoke('desktop:fiscal:open-shift'),
      closeShift: () => ipcRenderer.invoke('desktop:fiscal:close-shift'),
      xReport: () => ipcRenderer.invoke('desktop:fiscal:x-report'),
      serviceCash: (amount: number, direction: 'in' | 'out') =>
        ipcRenderer.invoke('desktop:fiscal:service-cash', amount, direction),
      fiscalizeSale: (request: unknown) =>
        ipcRenderer.invoke('desktop:fiscal:fiscalize-sale', request),
      getSaleIntent: (operationId: string) =>
        ipcRenderer.invoke('desktop:fiscal:get-sale-intent', operationId),
      resolveUnknownSale: (operationId: string, resolution: unknown) =>
        ipcRenderer.invoke('desktop:fiscal:resolve-unknown-sale', operationId, resolution),
      fiscalizeReturn: (request: unknown) =>
        ipcRenderer.invoke('desktop:fiscal:fiscalize-return', request),
      listUnresolvedReturns: (scope: unknown) =>
        ipcRenderer.invoke('desktop:fiscal:list-unresolved-returns', scope),
      resumeReturn: (operationId: string, scope: unknown) =>
        ipcRenderer.invoke('desktop:fiscal:resume-return', operationId, scope),
      resolveUnknownReturn: (operationId: string, resolution: unknown) =>
        ipcRenderer.invoke('desktop:fiscal:resolve-unknown-return', operationId, resolution),
      cancelPreparedReturn: (operationId: string, input: unknown) =>
        ipcRenderer.invoke('desktop:fiscal:cancel-prepared-return', operationId, input),
    },
  }
}
