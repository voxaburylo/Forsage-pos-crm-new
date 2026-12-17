/**
 * 17.12.2026 (план власника, пункт 2 «дати змін стану позиції», слово «Так роби»): каса сама записує кожну зміну стану
 * позиції замовлення — тригер у базі, тож жодна дія програми не проскочить. Лише локально (каса — головне місце запису),
 * на сервер не йде. Історію з 26.07 беремо з черги передачі. Версію 30 лишено неопублікованій гілці аудиту
 * fix/refund-payments-1210: пропущену версію каса доставить і пізніше (migrate бере всі відсутні).
 */
export const ORDER_ITEM_STATUS_HISTORY_SQL = `
    CREATE TABLE IF NOT EXISTS order_item_status_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id TEXT NOT NULL,
      order_id TEXT NOT NULL,
      item_id TEXT NOT NULL,
      item_status TEXT NOT NULL,
      changed_at TEXT NOT NULL,
      source TEXT NOT NULL DEFAULT 'live' CHECK (source IN ('live', 'outbox'))
    );
    CREATE INDEX IF NOT EXISTS idx_order_item_status_history_item
      ON order_item_status_history(tenant_id, item_id, changed_at);
    INSERT INTO order_item_status_history(tenant_id, order_id, item_id, item_status, changed_at, source)
      SELECT o.tenant_id, json_extract(o.payload_json, '$.order_id'), json_extract(o.payload_json, '$.item_id'),
        json_extract(o.payload_json, '$.item_status'), o.created_at, 'outbox'
      FROM sync_outbox o
      WHERE o.operation_type = 'order.item_status_updated' AND json_valid(o.payload_json)
        AND json_extract(o.payload_json, '$.order_id') IS NOT NULL AND json_extract(o.payload_json, '$.item_id') IS NOT NULL
        AND json_extract(o.payload_json, '$.item_status') IS NOT NULL;
    INSERT INTO order_item_status_history(tenant_id, order_id, item_id, item_status, changed_at, source)
      SELECT o.tenant_id, i.order_id, i.id, 'arrived', o.created_at, 'outbox'
      FROM sync_outbox o JOIN json_each(o.payload_json, '$.item_ids') j JOIN customer_order_items i ON i.id = j.value
      WHERE o.operation_type = 'order.items_arrived' AND json_valid(o.payload_json);
    CREATE TRIGGER IF NOT EXISTS trg_order_item_status_insert AFTER INSERT ON customer_order_items
    BEGIN
      INSERT INTO order_item_status_history(tenant_id, order_id, item_id, item_status, changed_at)
      VALUES (NEW.tenant_id, NEW.order_id, NEW.id, COALESCE(NEW.item_status, 'pending'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_order_item_status_update AFTER UPDATE OF item_status ON customer_order_items
    WHEN NEW.item_status IS NOT OLD.item_status
    BEGIN
      INSERT INTO order_item_status_history(tenant_id, order_id, item_id, item_status, changed_at)
      VALUES (NEW.tenant_id, NEW.order_id, NEW.id, COALESCE(NEW.item_status, ''), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
`
