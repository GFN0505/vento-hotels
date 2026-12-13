// Guest profiles (Stage 4 brick 9): the Guests list and possible duplicates, a profile with its
// stays, the edits (details, VIP, preferences, notes), blacklist and merge, and each hotel's Block
// blacklisted guests switch. Behind the guests_sales switch. Reading needs a reservation reader's
// permission, editing reservation.manage, blacklisting and merging guest.blacklist_merge.
import { oc } from '@orpc/contract'
import { z } from 'zod'
import {
  addNoteInputSchema,
  archiveNoteInputSchema,
  blacklistBlockInputSchema,
  blacklistBlockSchema,
  blacklistInputSchema,
  duplicatePairsSchema,
  guestContactSchema,
  guestIdInputSchema,
  guestListInputSchema,
  guestListSchema,
  guestProfileSchema,
  guestStaysInputSchema,
  guestStaysSchema,
  mergeCompareInputSchema,
  mergeCompareSchema,
  mergeGuestsInputSchema,
  mergeResultSchema,
  setBlacklistBlockInputSchema,
  setPreferencesInputSchema,
  setVipInputSchema,
  updateGuestInputSchema,
} from '../guest-profiles.ts'

export const guestProfilesContract = {
  guests: {
    list: oc.input(guestListInputSchema).output(guestListSchema),
    duplicates: oc.input(z.object({})).output(duplicatePairsSchema),
    get: oc.input(guestIdInputSchema).output(guestProfileSchema),
    stays: oc.input(guestStaysInputSchema).output(guestStaysSchema),
    contact: oc.input(guestIdInputSchema).output(guestContactSchema),
    update: oc.input(updateGuestInputSchema).output(guestProfileSchema),
    setVip: oc.input(setVipInputSchema).output(guestProfileSchema),
    setPreferences: oc.input(setPreferencesInputSchema).output(guestProfileSchema),
    addNote: oc.input(addNoteInputSchema).output(guestProfileSchema),
    archiveNote: oc.input(archiveNoteInputSchema).output(guestProfileSchema),
    blacklist: oc.input(blacklistInputSchema).output(guestProfileSchema),
    liftBlacklist: oc.input(blacklistInputSchema).output(guestProfileSchema),
    compare: oc.input(mergeCompareInputSchema).output(mergeCompareSchema),
    merge: oc.input(mergeGuestsInputSchema).output(mergeResultSchema),
    blacklistBlock: oc.input(blacklistBlockInputSchema).output(blacklistBlockSchema),
    setBlacklistBlock: oc.input(setBlacklistBlockInputSchema).output(blacklistBlockSchema),
  },
}
