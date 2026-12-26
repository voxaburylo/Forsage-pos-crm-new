import { TableSkeleton } from './Skeleton'

interface Column<T> {
  key: string
  header: string
  className?: string
  render: (row: T) => React.ReactNode
}

interface Props<T> {
  columns: Column<T>[]
  data: T[]
  keyFn: (row: T) => string
  loading?: boolean
  empty?: React.ReactNode
  /** Натиск будь-де в рядку. Кнопки й посилання в рядку працюють самі; виділення тексту мишею рядок не відкриває. */
  onRowClick?: (row: T) => void
}

export function Table<T>({ columns, data, keyFn, loading, empty, onRowClick }: Props<T>) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="sticky top-0 z-10 bg-gray-50 border-b border-gray-100">
          <tr>
            {columns.map((col) => (
              <th key={col.key} className={`text-left px-4 py-3 text-gray-500 font-medium ${col.className ?? ''}`}>
                {col.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-50">
          {loading ? (
            <TableSkeleton rows={6} cols={columns.length} />
          ) : data.length === 0 ? (
            <tr>
              <td colSpan={columns.length} className="px-4 py-12 text-center text-gray-400 text-sm">
                {empty ?? 'Нічого не знайдено'}
              </td>
            </tr>
          ) : (
            data.map((row) => (
              <tr key={keyFn(row)} className={'hover:bg-gray-50 transition-colors' + (onRowClick ? ' cursor-pointer' : '')}
                onClick={onRowClick && (event => {
                  if ((event.target as HTMLElement).closest('button, a, input, select') || window.getSelection()?.toString()) return
                  onRowClick(row)
                })}>
                {columns.map((col) => (
                  <td key={col.key} data-label={col.header} className={`px-4 py-3 ${col.className ?? ''}`}>
                    {col.render(row)}
                  </td>
                ))}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  )
}
