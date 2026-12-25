// What the walk-in says about a returning guest (tester's P2-8): a stay of theirs already in house or
// still to come, and the ID photo on file.
import { ID_TYPE_LABELS, type PreviousRegistration, type ReturningGuest } from '@vento/shared'
import { dateLabel, stayRange } from '../reservations/format'

export function alreadyBookedWords(firstName: string, stay: ReturningGuest['stays'][number]) {
  const where = `${stay.hotelName}${stay.roomNumber ? `, room ${stay.roomNumber}` : ''}`
  return stay.state === 'in_house'
    ? `${firstName} is already in house at ${where} (${stay.reservationNumber}, ${stayRange(stay.arrival, stay.departure)}).`
    : `${firstName} has a booking coming up at ${where} (${stay.reservationNumber}, ${stayRange(stay.arrival, stay.departure)}).`
}

export function onFileLine(previous: PreviousRegistration, timeZone: string): string | undefined {
  const document = previous.reusableDocument
  if (!document) return undefined
  const day = new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date(document.capturedAt))
  const id =
    previous.idType && previous.idNumberMasked
      ? ` · ${ID_TYPE_LABELS[previous.idType]} ${previous.idNumberMasked}`
      : ''
  return `ID photo on file from ${dateLabel(day, true)}${id}`
}
