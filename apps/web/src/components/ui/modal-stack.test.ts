import { describe, expect, it, vi } from 'vitest'
import { modalClosed, modalOpened, onModalsChange, topModal } from './modal-stack'
import { toastTop } from './toaster'

const dialog = () => ({}) as HTMLDialogElement

describe('the open modals', () => {
  it('keeps the innermost on top and tells listeners, closed in any order', () => {
    const sheet = dialog()
    const payment = dialog()
    const heard = vi.fn()
    const stop = onModalsChange(heard)
    modalOpened(sheet)
    modalOpened(payment)
    expect(topModal()).toBe(payment)
    modalClosed(sheet)
    expect(topModal()).toBe(payment)
    modalClosed(payment)
    expect(topModal()).toBeNull()
    expect(heard).toHaveBeenCalledTimes(4)
    stop()
  })
})

describe('toastTop', () => {
  it('sits under the top bar, or under an open dialog’s Close button when that is lower', () => {
    expect(toastTop(72, null)).toBe(72)
    expect(toastTop(72, 44)).toBe(72)
    expect(toastTop(72, 112)).toBe(120)
    expect(toastTop(64, 88.4)).toBe(97)
  })
})
