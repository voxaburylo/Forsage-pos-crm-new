export function ReadFailure({ message, retry }: { message: string; retry: () => void }) {
  return <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
    <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{message}</span>
    <button type="button" onClick={retry} className="rounded-lg bg-yellow-400 px-4 py-2 font-semibold text-gray-900 hover:bg-yellow-500">Повторити</button>
  </div>
}
