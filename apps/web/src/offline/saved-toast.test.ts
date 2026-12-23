// The "Saved on this device" toast (fix brief D13): one at a time, cleared once the outbox has sent.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const sonner = vi.hoisted(() => {
  const toast = Object.assign(vi.fn(), { dismiss: vi.fn() })
  return { toast }
})
vi.mock('sonner', () => sonner)

import { clearSavedToast, toastSavedOffline } from './saved-toast'

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('saved-offline toast', () => {
  beforeEach(() => {
    sonner.toast.mockClear()
    sonner.toast.dismiss.mockClear()
  })

  it('shows under one id, so a second save replaces the first instead of stacking', async () => {
    toastSavedOffline('Saved on this device · sends when you’re back online')
    toastSavedOffline('Saved on this device · sends when you’re back online')
    await settle()
    expect(sonner.toast).toHaveBeenCalledTimes(2)
    const ids = sonner.toast.mock.calls.map((call) => (call[1] as { id: string }).id)
    expect(new Set(ids).size).toBe(1)
  })

  it('clears it when the sync is done, once', async () => {
    toastSavedOffline('Saved on this device · sends when you’re back online')
    clearSavedToast()
    clearSavedToast()
    await settle()
    expect(sonner.toast.dismiss).toHaveBeenCalledTimes(1)
  })

  it('does nothing when no such toast was shown', async () => {
    clearSavedToast()
    await settle()
    expect(sonner.toast.dismiss).not.toHaveBeenCalled()
  })
})
