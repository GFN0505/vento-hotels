// The merge's choices as the server takes them: which profile is kept, and for each field whether
// the kept or the other profile's value stays. Pure, so it's unit-tested.
import type { MergeField, MergeGuestsInput, MergeSide } from '@vento/shared'
import { dateLabel, instantLabel } from '../reservations/format'
import { fullName } from './format'

export type Side = 'a' | 'b'

// What a field reads as on each side (contact masked), to compare and to choose between.
export function mergeFieldValue(side: MergeSide, field: MergeField): string {
  if (field === 'title') return side.title ?? ''
  if (field === 'names') return `${side.firstName} ${side.lastName}`
  if (field === 'phone') return side.maskedPhone ?? ''
  if (field === 'email') return side.maskedEmail ?? ''
  return side.nationality ?? ''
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

// What each field starts on: the kept profile's value, unless it has none and the other has one,
// so a merge never drops an email or phone by default (D48).
export function defaultChoices(a: MergeSide, b: MergeSide, kept: Side): Record<MergeField, Side> {
  const keptSide = kept === 'a' ? a : b
  const other: Side = kept === 'a' ? 'b' : 'a'
  const otherSide = kept === 'a' ? b : a
  const pick = (field: MergeField): Side =>
    !mergeFieldValue(keptSide, field) && mergeFieldValue(otherSide, field) ? other : kept
  return {
    title: pick('title'),
    names: pick('names'),
    phone: pick('phone'),
    email: pick('email'),
    nationality: pick('nationality'),
  }
}

// The "Profile to keep" choice for one side. Two profiles often share a name, so when they do each
// adds the first fact that tells them apart: the last stay, an ID on file, which contact it has, or
// when it was made (D48). Group profiles carry no hotel, so times read in Lagos, where the group works.
export function profileChoiceLabel(side: MergeSide, other: MergeSide): string {
  const name = fullName(side)
  if (name !== fullName(other)) return name
  const facts = (s: MergeSide) => [
    s.lastStay ? `last stay ${dateLabel(s.lastStay.arrival)}` : 'no stays',
    s.idOnFile ? 'ID on file' : 'no ID',
    [s.maskedPhone ? 'phone' : '', s.maskedEmail ? 'email' : ''].filter(Boolean).join(' and ') ||
      'no contact',
    `added ${instantLabel(s.since, 'Africa/Lagos').split(',')[0]}`,
    `added ${instantLabel(s.since, 'Africa/Lagos')}`,
  ]
  const mine = facts(side)
  const theirs = facts(other)
  const index = mine.findIndex((fact, i) => fact !== theirs[i])
  const tell = index === -1 ? mine[mine.length - 1] : mine[index]
  // "with" reads better before a contact: "Ms Ama Owusu · with phone and email".
  return `${name} · ${index === 2 && tell !== 'no contact' ? `with ${tell}` : tell}`
}
