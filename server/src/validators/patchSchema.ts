import { z } from 'zod'

/**
 * 29.11.2026 (перехід на zod 4, аудит: вразливість zod 3): у zod 4 `.partial()` ЗАЛИШАЄ значення за замовчуванням.
 * Тобто правка одного поля товару ({ is_service: true }) прийшла б як { is_service: true, qty_on_hand: 0,
 * min_price: 0, status: 'active', … } — і переписала б залишок, ціни й стан. У zod 3 пропущене поле лишалось пропущеним.
 *
 * patchOf(schema) — частковий варіант без значень за замовчуванням: пропущене поле так і лишається пропущеним,
 * а перевірки самого значення (тип, межі, формат) — ті самі. Використовувати для всіх правок (PATCH/PUT частинами).
 */
/** Кожне поле — необовʼязкове, зі своїм типом значення (без значення за замовчуванням). */
export type PatchShape<Shape extends z.ZodRawShape> = { [K in keyof Shape]: z.ZodOptional<z.ZodType<z.output<Shape[K]>, z.input<Shape[K]>>> }

export function patchOf<Shape extends z.ZodRawShape>(schema: z.ZodObject<Shape>): z.ZodObject<PatchShape<Shape>> {
  return buildPatch(schema) as unknown as z.ZodObject<PatchShape<Shape>>
}

function buildPatch<Shape extends z.ZodRawShape>(schema: z.ZodObject<Shape>) {
  const partial = schema.partial()
  const changed: Record<string, z.ZodType> = {}
  for (const [key, field] of Object.entries(schema.shape) as Array<[string, z.ZodType]>) {
    let inner: z.ZodType = field
    let hadDefault = false
    // Знімаємо обгортки optional/default (у будь-якому порядку); nullable та інші — лишаються.
    for (;;) {
      if (inner instanceof z.ZodDefault) { hadDefault = true; inner = inner.unwrap() as z.ZodType; continue }
      if (inner instanceof z.ZodOptional) { inner = inner.unwrap() as z.ZodType; continue }
      break
    }
    if (hadDefault) changed[key] = inner.optional()
  }
  return Object.keys(changed).length ? partial.extend(changed) : partial
}
