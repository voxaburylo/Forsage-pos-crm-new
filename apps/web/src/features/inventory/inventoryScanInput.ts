export function normalizeScanCode(value: string): string {
  return Array.from(value).filter(c => c.charCodeAt(0) > 31 && c.charCodeAt(0) !== 127 && !/\s/.test(c)).join('')
}

export function isNotFoundError(error: unknown): boolean {
  // A missing revision, transport failure or HTTP 404 alone does not prove
  // that the store has no such product.
  const message = error instanceof Error ? error.message : String(error ?? '')
  return /товар\s*не\s*(знайден|найден)|product\s*not\s*found/i.test(message)
}

/** Restore focus between scans, but never interrupt editing a quantity or price. */
export function focusInventorySearch(input: HTMLInputElement | null) {
  if (!input?.isConnected || input.disabled || input.closest('[hidden], .hidden')) return
  const active = input.ownerDocument.activeElement
  if (active === input || active?.closest('[role="dialog"], [aria-modal="true"], [contenteditable="true"], input, select, textarea')) return
  input.focus({ preventScroll: true })
}
