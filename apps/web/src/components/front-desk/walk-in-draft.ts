// The walk-in's draft (tester's P2-9), like New reservation's: kept in memory for the session, so
// leaving the page and coming back restores it. Never written to the device's storage, and never
// holding an ID number, visa number or ID photo (guest details on a shared PC, NDPA). Cleared on
// check-in, Discard, sign-out and a new business date.
import type { GuestMatch } from '@vento/shared'
import { SIGNED_OUT } from '../../offline/saved-data'
import type { DiscountDraft } from '../reservations/new/booking-draft'
import type { RegistrationForm } from './registration-model'

export type WalkInDraft = {
  hotelId: string
  // The business date it was started on: a draft from another day is dropped.
  arrival: string
  departure: string
  adults: number
  children: number
  typeId: string | undefined
  roomId: string | undefined
  planId: string | undefined
  restrictionReason: string
  discount: DiscountDraft | null
  phone: string
  match: GuestMatch | null
  form: RegistrationForm
}

let current: WalkInDraft | undefined

// The ID's number and anything typed to excuse it stay off the draft; the guest gives them again.
export function keptForm(form: RegistrationForm): RegistrationForm {
  return { ...form, idNumber: '', visaNumber: '', expiredPassportReason: '' }
}

export function saveWalkInDraft(draft: WalkInDraft) {
  current = { ...draft, form: keptForm(draft.form) }
}

export function walkInDraftFor(hotelId: string, arrival: string): WalkInDraft | undefined {
  if (!current || current.hotelId !== hotelId || current.arrival !== arrival) return undefined
  return current
}

export function clearWalkInDraft() {
  current = undefined
}

if (typeof window !== 'undefined') window.addEventListener(SIGNED_OUT, clearWalkInDraft)
