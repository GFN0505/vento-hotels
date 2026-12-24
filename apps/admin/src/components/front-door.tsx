// The admin's sign-in, join and two-step screens: one calm card on the page, the staff label above.

import { useTitle } from '@admin/lib/title'
import type { ReactNode } from 'react'

export function FrontDoor({
  title,
  subtitle,
  children,
}: {
  title: string
  subtitle?: ReactNode
  children: ReactNode
}) {
  useTitle(title)
  return (
    <div className="flex min-h-dvh flex-col items-center bg-bg px-4 pt-[10vh] pb-12">
      <div className="mb-6 flex flex-col items-center gap-2">
        <span className="text-[17px] font-semibold">Vento admin</span>
        <span className="rounded-sm bg-am-bg px-1.5 py-0.5 text-[11px] font-semibold text-am">
          Vento staff only
        </span>
      </div>
      <main className="flex w-full max-w-[420px] flex-col gap-5 rounded-lg border border-border bg-surface p-6 text-md shadow-[var(--shadow-sm)] sm:p-8">
        <div className="flex flex-col gap-1.5">
          <h1 className="text-[22px] leading-7 font-semibold">{title}</h1>
          {subtitle ? <p className="text-text-2">{subtitle}</p> : null}
        </div>
        {children}
      </main>
    </div>
  )
}

export function FormAlert({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="rounded-sm bg-ro-bg px-3 py-2 text-ro">
      {children}
    </p>
  )
}
