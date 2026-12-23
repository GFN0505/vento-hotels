// Tests never reach a real provider (owner, 23 Dec 2026): the keys that would make Vento send a
// real email or SMS, or call a paid model, are removed from the environment after .env loads.
// WhatsApp, Instagram and Paystack keys live per hotel in the database, never in .env.
export const REAL_PROVIDER_KEYS = [
  'ZEPTOMAIL_API_KEY',
  'RESEND_API_KEY',
  'TERMII_API_KEY',
  'ANTHROPIC_API_KEY',
] as const

export function stripRealProviderKeys(env: Record<string, string | undefined>): void {
  for (const key of REAL_PROVIDER_KEYS) delete env[key]
}
