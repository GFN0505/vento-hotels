// Phone search (privacy gaps, NDPA 2023): a stored phone matches only on its whole number or its
// last 7 or more digits (`phoneSearchKey` in @vento/shared), never on any part of it, so a masked
// number can't be worked out by searching a digit at a time.
import { emailSearchKey, phoneSearchKey } from '@vento/shared'
import { type AnyColumn, type SQL, sql } from 'drizzle-orm'

// The stored number's digits end with the key. The key is digits only, so it needs no escaping.
export function phoneEndsWith(column: AnyColumn | SQL, key: string): SQL {
  return sql`regexp_replace(coalesce(${column}, ''), '\\D', '', 'g') like ${`%${key}`}`
}

// An email only as the whole address, ignoring capitals (privacy gaps).
export function emailMatch(column: AnyColumn | SQL, text: string | undefined): SQL | undefined {
  const key = emailSearchKey(text ?? '')
  return key ? sql`lower(${column}) = ${key}` : undefined
}

// The match for a search box's text, or undefined when the text isn't a phone search.
export function phoneMatch(column: AnyColumn | SQL, text: string | undefined): SQL | undefined {
  const key = phoneSearchKey(text ?? '')
  return key ? phoneEndsWith(column, key) : undefined
}
