// What Musa has typed at the gate stays on the phone until it is received (spec: "Offline
// behaviour"): quantities, the delivery note number, the reason and the photo, in sessionStorage
// for this tab, so a reload or a dropped connection doesn't lose them. A photo too large to keep is
// left out rather than failing the rest.
import { useCallback, useEffect, useState } from 'react'
import { receiveDraftKey } from './format'

export type ReceivePhoto = { base64: string; preview: string }
export type ReceiveDraft = {
  quantities: Record<string, string>
  deliveryNote: string
  overReason: string
  photo: ReceivePhoto | undefined
}

const EMPTY: ReceiveDraft = { quantities: {}, deliveryNote: '', overReason: '', photo: undefined }

function read(orderId: string): ReceiveDraft {
  try {
    const raw = sessionStorage.getItem(receiveDraftKey(orderId))
    if (!raw) return EMPTY
    const saved = JSON.parse(raw) as Partial<Omit<ReceiveDraft, 'photo'>> & { photo?: string }
    return {
      quantities: saved.quantities ?? {},
      deliveryNote: saved.deliveryNote ?? '',
      overReason: saved.overReason ?? '',
      photo: saved.photo
        ? { base64: saved.photo, preview: `data:image/jpeg;base64,${saved.photo}` }
        : undefined,
    }
  } catch {
    return EMPTY
  }
}

function write(orderId: string, draft: ReceiveDraft) {
  const { photo, ...rest } = draft
  const key = receiveDraftKey(orderId)
  try {
    sessionStorage.setItem(key, JSON.stringify({ ...rest, photo: photo?.base64 }))
  } catch {
    try {
      sessionStorage.setItem(key, JSON.stringify(rest))
    } catch {
      // Storage full or off: the typed values stay on screen only.
    }
  }
}

export function useReceiveDraft(orderId: string) {
  const [draft, setDraft] = useState(() => read(orderId))
  useEffect(() => write(orderId, draft), [orderId, draft])
  const update = useCallback(
    (change: Partial<ReceiveDraft>) => setDraft((now) => ({ ...now, ...change })),
    [],
  )
  const clear = useCallback(() => {
    try {
      sessionStorage.removeItem(receiveDraftKey(orderId))
    } catch {
      // Nothing to clear.
    }
  }, [orderId])
  return { draft, update, clear }
}
