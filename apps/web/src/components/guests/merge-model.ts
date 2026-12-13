// The merge's choices as the server takes them: which profile is kept, and for each field whether
// the kept or the other profile's value stays. Pure, so it's unit-tested.
import type { MergeField, MergeGuestsInput, MergeSide } from '@vento/shared'

export type Side = 'a' | 'b'

// What a field reads as on each side (contact masked), to compare and to choose between.
export function mergeFieldValue(side: MergeSide, field: MergeField): string {
  if (field === 'title') return side.title ?? ''
  if (field === 'names') return `${side.firstName} ${side.lastName}`
  if (field === 'phone') return side.maskedPhone ?? ''
  if (field === 'email') return side.maskedEmail ?? ''
  return side.nationality
}

export function mergeFieldsFor(
  kept: Side,
  chosen: Record<MergeField, Side>,
): MergeGuestsInput['fields'] {
  const pick = (field: MergeField) => (chosen[field] === kept ? 'kept' : 'other')
  return {
    title: pick('title'),
    names: pick('names'),
    phone: pick('phone'),
    email: pick('email'),
    nationality: pick('nationality'),
  }
}
