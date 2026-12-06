// Notifications (spec: docs/specs/stage-2-notifications.md): the bell's count, the list on #29, and
// marking your own alerts read. Reads are always the signed-in member's own; no input carries an
// organizationId or a member id.
import { oc } from '@orpc/contract'
import { z } from 'zod'
import { idSchema } from '../ids.ts'
import { notificationViewSchema } from '../notifications.ts'
import { pageQuerySchema, pageSchema } from '../pagination.ts'

export const listNotificationsSchema = pageQuerySchema.extend({
  propertyId: idSchema.optional(),
  needsAction: z.boolean().optional(),
})
export type ListNotificationsInput = z.input<typeof listNotificationsSchema>

const scope = z.object({ propertyId: idSchema.optional() })

export const notificationsContract = {
  notifications: {
    list: oc.input(listNotificationsSchema).output(
      pageSchema(notificationViewSchema).extend({
        unread: z.number().int(),
        needsAction: z.number().int(),
      }),
    ),
    count: oc.input(scope).output(z.object({ unread: z.number().int() })),
    markRead: oc.input(z.object({ id: idSchema })).output(z.object({ ok: z.literal(true) })),
    markAllRead: oc.input(scope).output(z.object({ marked: z.number().int() })),
  },
}
