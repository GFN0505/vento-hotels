// What a registration finished later still needs, in words: "Home address, ID number and ID photo".
import { BLANK_CARDS_MAX, REGISTRATION_FIELD_LABELS, type StayRegistrations } from '@vento/shared'

export function missingWords(missing: StayRegistrations['unfinished']): string | null {
  const labels = (missing?.missing ?? []).map((field) =>
    field === 'id_document' ? 'ID photo' : REGISTRATION_FIELD_LABELS[field],
  )
  if (!labels.length) return null
  if (labels.length === 1) return labels[0] ?? null
  return `${labels.slice(0, -1).join(', ')} and ${labels.at(-1)}`
}

// Print blank cards: 1 to 50 whole cards at a time.
export function copiesProblem(value: string): string | undefined {
  const n = Number(value)
  if (!value.trim() || !Number.isInteger(n)) return 'Enter a whole number'
  if (n < 1) return 'Print at least 1 card'
  if (n > BLANK_CARDS_MAX) return `Print ${BLANK_CARDS_MAX} cards or fewer at a time`
  return undefined
}
