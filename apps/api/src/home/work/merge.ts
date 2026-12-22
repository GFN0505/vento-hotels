// All hotels: one part per hotel, added up. Counts add; lists join; a part one hotel can't show
// (null) leaves the others'. Times and dates keep the earliest (the oldest ticket), except the
// keys in LARGEST, which keep the largest (the oldest payment's age in days).
const LARGEST = new Set(['oldestPaymentDays', 'daysLeft'])

type Value = unknown

function mergeValue(key: string, a: Value, b: Value): Value {
  if (a === null || a === undefined) return b
  if (b === null || b === undefined) return a
  if (typeof a === 'number' && typeof b === 'number') {
    return LARGEST.has(key) ? Math.max(a, b) : a + b
  }
  if (typeof a === 'string' && typeof b === 'string') return a <= b ? a : b
  if (typeof a === 'boolean' && typeof b === 'boolean') return a || b
  if (Array.isArray(a) && Array.isArray(b)) return [...a, ...b]
  if (typeof a === 'object' && typeof b === 'object') {
    return mergeObjects(a as Record<string, Value>, b as Record<string, Value>)
  }
  return a
}

function mergeObjects(a: Record<string, Value>, b: Record<string, Value>): Record<string, Value> {
  const out: Record<string, Value> = { ...a }
  for (const [key, value] of Object.entries(b)) out[key] = mergeValue(key, out[key], value)
  return out
}

export function mergeParts<T>(parts: readonly (T | null)[]): T | null {
  let out: T | null = null
  for (const part of parts) out = mergeValue('', out, part) as T | null
  return out
}
