// Small helpers for the Data import page: file downloads, times in Lagos and each kind's icon.
import type { DataImportKind } from '@vento/shared'
import {
  BedDouble,
  Building,
  CalendarRange,
  History,
  IdCard,
  Landmark,
  type LucideIcon,
  Package,
  ReceiptText,
  Truck,
  UsersRound,
} from 'lucide-react'

export const KIND_ICONS: Record<DataImportKind, LucideIcon> = {
  rooms: BedDouble,
  guests: UsersRound,
  companies: Building,
  reservations: CalendarRange,
  opening_balances: ReceiptText,
  ledger_opening_balances: Landmark,
  suppliers: Truck,
  stock_items: Package,
  employees: IdCard,
  past_figures: History,
}

export function saveFile(file: { fileName: string; contentType: string; base64: string }) {
  const bytes = Uint8Array.from(atob(file.base64), (ch) => ch.charCodeAt(0))
  const url = URL.createObjectURL(new Blob([bytes], { type: file.contentType }))
  const link = document.createElement('a')
  link.href = url
  link.download = file.fileName
  link.click()
  URL.revokeObjectURL(url)
}

export async function base64Of(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }
  return btoa(binary)
}

// "25 Nov 18:58"
export const clock = (at: string) =>
  new Date(at).toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: 'Africa/Lagos',
  })

// "23 h 54 min left"
export function timeLeft(until: string, now = Date.now()): string {
  const minutes = Math.max(0, Math.floor((new Date(until).getTime() - now) / 60_000))
  const h = Math.floor(minutes / 60)
  return h > 0 ? `${h} h ${minutes % 60} min left` : `${minutes} min left`
}

export const count = (n: number, one: string, many: string) =>
  `${n.toLocaleString('en-NG')} ${n === 1 ? one : many}`

export const IMPORTS_OFFLINE =
  'Imports need a connection to check rows against your rooms and rates.'
