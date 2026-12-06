// Times and counts for the sync queue, on the device's clock (the queue is about this device).
const CLOCK = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' })
const DAY_CLOCK = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
})

// "17:41" today, "5 Dec, 17:41" before.
export function clock(at: number | string): string {
  const date = new Date(at)
  const today = date.toDateString() === new Date().toDateString()
  return (today ? CLOCK : DAY_CLOCK).format(date)
}

export const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`
