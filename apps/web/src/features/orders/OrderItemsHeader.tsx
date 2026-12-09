/**
 * Заголовок «Позиції замовлення» в бланку замовлення: скриншот кошика, вставка з буфера, кількість позицій.
 * 29.11.2026 (огляд кнопок): винесено з OrderFormPage.tsx. На телефоні «Скрин кошика», «Вставити з буфера» й «1 шт»
 * стискались у вузькі стовпчики по два рядки поруч із назвою — тепер, якщо не вміщаються, переносяться під назву цілими.
 */
export function OrderItemsHeader({ count, quantity, cartBusy, onCartFiles, onPaste }: {
  count: number
  quantity: number
  cartBusy: boolean
  onCartFiles: (files: File[]) => void
  onPaste: () => void
}) {
  const link = `whitespace-nowrap text-xs font-semibold ${cartBusy ? 'text-gray-400' : 'cursor-pointer text-blue-600 hover:text-blue-700'}`
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 border-b border-gray-100 px-4 py-3" data-order-items-header>
      <h4 className="text-sm font-bold text-gray-800">Позиції замовлення</h4>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <label title="Скриншот кошика постачальника: вставте (Ctrl+V), перетягніть сюди або виберіть файл"
          onDragOver={(event) => event.preventDefault()}
          onDrop={(event) => { event.preventDefault(); onCartFiles(Array.from(event.dataTransfer.files)) }}
          className={link}>
          {/* 09.12.2026 (власник: «чому скрин кошика — скріпка, це ж скриншот»): значок картинки замість скріпки. */}
          {cartBusy ? 'Розпізнаю…' : '🖼️ Скрин кошика'}
          <input type="file" accept="image/*" multiple className="hidden" disabled={cartBusy}
            onChange={(event) => { const files = Array.from(event.target.files ?? []); event.target.value = ''; onCartFiles(files) }} />
        </label>
        {/* 25.11.2026: скриншот або текст кошика з буфера одним натиском (або Ctrl+V будь-де поза полями). */}
        <button type="button" onClick={onPaste} disabled={cartBusy} data-order-paste-clipboard
          title="Вставити з буфера обміну скриншот кошика або скопійований текст: позиції розпізнаються й розкладаються по полях. Те саме — Ctrl+V у вікні замовлення."
          className={link}>
          📋 Вставити з буфера
        </button>
        <span className="whitespace-nowrap text-xs text-gray-400">{count} поз. · к-сть {quantity.toLocaleString('uk-UA', { maximumFractionDigits: 3 })}</span>
      </div>
    </div>
  )
}
