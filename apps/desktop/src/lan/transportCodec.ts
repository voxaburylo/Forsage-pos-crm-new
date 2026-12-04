/**
 * Запис даних між двома ПК: JSON не переносить байти (фото, шматок оновлення), тому вони їдуть рядком base64 під міткою.
 * Винесено з localNetwork.ts 04.12.2026: той самий запис потрібен і передачі через інтернет (internetRelay.ts).
 */
export function encodeTransport(value: unknown): unknown {
  if (value instanceof ArrayBuffer) {
    return { $forsageBinary: Buffer.from(new Uint8Array(value)).toString('base64') }
  }
  if (ArrayBuffer.isView(value)) {
    return { $forsageBinary: Buffer.from(value.buffer, value.byteOffset, value.byteLength).toString('base64') }
  }
  if (Array.isArray(value)) return value.map(encodeTransport)
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, item]) => [key, encodeTransport(item)]))
  }
  return value
}

export function decodeTransport(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(decodeTransport)
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>
    if (typeof record.$forsageBinary === 'string') return Uint8Array.from(Buffer.from(record.$forsageBinary, 'base64'))
    return Object.fromEntries(Object.entries(record).map(([key, item]) => [key, decodeTransport(item)]))
  }
  return value
}
