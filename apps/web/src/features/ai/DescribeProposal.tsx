import { SPEC_TEMPLATES } from '@/features/products/productSpecs'
import type { DescribeFields } from './aiJobs'

/** Підпис поля характеристики за ключем шаблону («capacity» → «Ємність, Ач»). */
const LABELS = new Map<string, string>()
for (const { template } of SPEC_TEMPLATES) for (const field of template.fields) if (!LABELS.has(field.key)) LABELS.set(field.key, field.label + (field.unit ? ', ' + field.unit : ''))
export const specLabel = (key: string) => LABELS.get(key) ?? key

/** 29.11.2026: що фонова задача «опис і характеристики» пропонує записати в картку — для перегляду перед «Застосувати». */
export function DescribeProposal({ fields }: { fields: DescribeFields | null | undefined }) {
  if (!fields || (!fields.notes && !fields.specs)) return <span className="text-gray-400">—</span>
  return (
    <span className="block space-y-1" data-describe-proposal>
      {fields.notes && <span className="block whitespace-pre-line">{fields.notes}</span>}
      {fields.specs && Object.keys(fields.specs).length > 0 && (
        <span className="block text-xs text-gray-600">
          {Object.entries(fields.specs).map(([key, value]) => <span key={key} className="mr-2 inline-block">{specLabel(key)}: <b className="font-medium text-gray-800">{value}</b></span>)}
        </span>
      )}
    </span>
  )
}
