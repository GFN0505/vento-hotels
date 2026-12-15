// What the storekeeper types on the issue and receive screens stays on the phone until it is done
// (spec: "Offline"): per line quantities, the tick and the reason, in sessionStorage for this tab,
// so a reload or a dropped connection doesn't lose them.
import { useCallback, useEffect, useState } from 'react'

export type Typed = { quantities: Record<string, string>; nothingMore: boolean; reason: string }

const EMPTY: Typed = { quantities: {}, nothingMore: false, reason: '' }

function read(key: string): Typed {
  try {
    const raw = sessionStorage.getItem(key)
    if (!raw) return EMPTY
    const saved = JSON.parse(raw) as Partial<Typed>
    return {
      quantities: saved.quantities ?? {},
      nothingMore: saved.nothingMore === true,
      reason: typeof saved.reason === 'string' ? saved.reason : '',
    }
  } catch {
    return EMPTY
  }
}

export function useTyped(key: string) {
  const [typed, setTyped] = useState(() => read(key))
  useEffect(() => {
    try {
      sessionStorage.setItem(key, JSON.stringify(typed))
    } catch {
      // Storage full or off: the typed values stay on screen only.
    }
  }, [key, typed])
  const update = useCallback(
    (change: Partial<Typed>) => setTyped((now) => ({ ...now, ...change })),
    [],
  )
  const clear = useCallback(() => {
    try {
      sessionStorage.removeItem(key)
    } catch {
      // Nothing to clear.
    }
  }, [key])
  return { typed, update, clear }
}
