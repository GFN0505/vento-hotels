// One mask over every support-view answer (decision 0050): guest phone, email and ID numbers come
// back masked, and file or photo links never come back. Applied to whatever the hotel read service
// returned, so a field added to a hotel screen later is masked without anyone remembering to.

const EMAIL_KEY = /e-?mail/i
const PHONE_KEY = /phone|mobile|msisdn|whatsapp/i
const ID_KEY = /idnumber|id_number|passport|nin\b|bvn|documentnumber/i
// Signed links and files: dropped (set to null), never masked.
const LINK_KEY =
  /^(url|link|photo|image|document|upload|file)s?$|(Url|Link|Photo|Image|Document|Upload|File)s?$/

export function maskEmail(value: string): string {
  const at = value.indexOf('@')
  if (at < 1) return '•••'
  return `${value.slice(0, Math.min(2, at))}•••${value.slice(at)}`
}

export function maskTail(value: string): string {
  const digits = value.replace(/\s+/g, '')
  if (digits.length <= 4) return '••••'
  return `•••• ${digits.slice(-4)}`
}

function maskValue(key: string, value: string): string | null {
  if (LINK_KEY.test(key)) return null
  if (EMAIL_KEY.test(key)) return maskEmail(value)
  if (PHONE_KEY.test(key) || ID_KEY.test(key)) return maskTail(value)
  return value
}

export function maskForSupport<T>(value: T): T {
  return walk(value, '') as T
}

function walk(value: unknown, key: string): unknown {
  if (typeof value === 'string') return maskValue(key, value)
  if (Array.isArray(value)) return value.map((item) => walk(item, key))
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([k, v]) => [
        k,
        LINK_KEY.test(k) && v !== null && typeof v === 'object' ? null : walk(v, k),
      ]),
    )
  }
  return value
}
