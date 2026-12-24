import { FEATURES, type Feature } from '@vento/shared'

// Dates as Lagos reads them: "24 Dec 2026, 10:21".
const DATE_TIME = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'Africa/Lagos',
})
const DATE = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'Africa/Lagos',
})
const TIME = new Intl.DateTimeFormat('en-GB', {
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'Africa/Lagos',
})

export const dateTime = (iso: string) => DATE_TIME.format(new Date(iso))
export const day = (iso: string) =>
  DATE.format(new Date(iso.length === 10 ? `${iso}T12:00:00Z` : iso))
export const clock = (iso: string) => TIME.format(new Date(iso))

export function naira(amount: string): string {
  const value = Number(amount)
  return `₦${value.toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

// Activity actions in words: "feature.switched_on" → "Switched on a module".
const ACTIONS: Record<string, string> = {
  'staff.invited': 'Invited a colleague',
  'staff.joined': 'Joined the Vento team',
  'staff.removed': 'Removed a colleague',
  'staff.invitation_withdrawn': 'Withdrew an invitation',
  'feature.switched_on': 'Switched on',
  'feature.switched_off': 'Switched off',
  'feature.reset': 'Set back to default',
  'sms_sender.changed': 'Changed the SMS sender',
  'email_sender.changed': 'Changed the email sender',
  'support.view_opened': 'Opened a read-only support view',
  'support.view_closed': 'Closed a support view',
  'group.suspended': 'Suspended the group',
  'group.reactivated': 'Reactivated the group',
  'user.two_step_turned_off': "Turned off an owner's two-step",
  'user.password_reset_sent': 'Sent an owner a password reset link',
  'user.email_changed': "Changed an owner's sign-in email",
}
export function actionWords(action: string, after: unknown): string {
  const words = ACTIONS[action] ?? action
  const feature = (after as { feature?: string } | null)?.feature
  return feature ? `${words} ${featureLabel(feature)}` : words
}

export function featureLabel(feature: string): string {
  return feature in FEATURES ? FEATURES[feature as Feature].label : feature
}
