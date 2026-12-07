// Shared devices (decision 0022): what each kind is for and how long it waits before signing out.
import { z } from 'zod'

export const DEVICE_KINDS = {
  front_desk: { label: 'Front desk PC', idleSeconds: 300 },
  pos: { label: 'Restaurant & bar tablet', idleSeconds: 90 },
  housekeeping: { label: 'Housekeeping phone', idleSeconds: 300 },
  // A tablet or TV at the pass (Stage 3 brick 3, plan ⚑ 3): shows its stations' tickets without a
  // PIN, so nobody signs in on it and the idle time never applies.
  kitchen_display: { label: 'Kitchen display', idleSeconds: 300 },
} as const

export type DeviceKind = keyof typeof DEVICE_KINDS
export const deviceKindSchema = z.enum(Object.keys(DEVICE_KINDS) as [DeviceKind, ...DeviceKind[]])
