// Back to Stores, above Requisitions and Transfers.
import { Link } from '@tanstack/react-router'
import { ChevronLeft } from 'lucide-react'

export function BackToStores() {
  return (
    <Link
      to="/stores"
      className="flex min-h-11 items-center gap-2 self-start text-sm text-text-2 hover:text-text"
    >
      <ChevronLeft className="size-4" aria-hidden="true" />
      Stores
    </Link>
  )
}
