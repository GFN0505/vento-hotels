// Booking site settings (Stage 4 brick 1, spec: docs/specs/stage-4-booking-site.md): the Edit rates
// and restrictions row (rates.edit), a personal sign-in and a connection, behind booking_engine. The
// guest's pages themselves read /api/book/* (no session, apps/api/src/booking-site/http.ts).
import { oc } from '@orpc/contract'
import { z } from 'zod'
import {
  bookingSiteInputSchema,
  bookingSiteSettingsSchema,
  firstSitePhotoInputSchema,
  removeSitePhotoInputSchema,
  saveBookingSiteInputSchema,
  setPlanOnSiteInputSchema,
  setSitePaymentInputSchema,
  sitePhotoInputSchema,
} from '../booking-site.ts'
import { idSchema } from '../ids.ts'

export const bookingSiteContract = {
  bookingSite: {
    get: oc.input(bookingSiteInputSchema).output(bookingSiteSettingsSchema),
    save: oc.input(saveBookingSiteInputSchema).output(bookingSiteSettingsSchema),
    setPlan: oc.input(setPlanOnSiteInputSchema).output(bookingSiteSettingsSchema),
    setPayment: oc.input(setSitePaymentInputSchema).output(bookingSiteSettingsSchema),
    // The desk keeps a room reserved free past its cut-off (decision 0056).
    keepRoom: oc
      .input(z.object({ reservationId: idSchema }))
      .output(z.object({ reservationId: idSchema })),
    setPhoto: oc.input(sitePhotoInputSchema).output(bookingSiteSettingsSchema),
    firstPhoto: oc.input(firstSitePhotoInputSchema).output(bookingSiteSettingsSchema),
    removePhoto: oc.input(removeSitePhotoInputSchema).output(bookingSiteSettingsSchema),
  },
}
