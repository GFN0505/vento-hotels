// Finance's Accounting tab (spec: stage-5-finance-home, "Tabs"): a menu button holding the books
// for finance: Journals, Chart of accounts, Account mapping and Months (the Ledger page at
// /finance/accounting) and the Trial balance and Profit and loss reports. The ARIA menu button
// pattern: arrows, Home and End move between items, Escape closes and returns focus, Tab closes.
// Fixed position, so the tab bar's sideways scroll on phones never clips it.
import { Link, useLocation } from '@tanstack/react-router'
import { ChevronDown } from 'lucide-react'
import {
  Fragment,
  type KeyboardEvent,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react'
import { cn } from '@/lib/cn'
import { viaState } from '@/lib/via'
import type { AccountingItem } from './finance-tabs'

const WIDTH = 224

export function AccountingMenu({ items }: { items: readonly AccountingItem[] }) {
  const [open, setOpen] = useState(false)
  const [at, setAt] = useState({ top: 0, left: 0 })
  const trigger = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const focusOn = useRef<'first' | 'last'>('first')
  const menuId = useId()
  // The tabs show on a report only when it was opened from Finance (report-page.tsx), and every
  // report reached from here is one of the books, so Accounting is the tab it sits under.
  const active = useLocation({
    select: (l) =>
      l.pathname.startsWith('/finance/accounting') || l.pathname.startsWith('/reports/'),
  })

  // Under the button, kept inside the screen; followed on scroll and resize.
  const place = useCallback(() => {
    const box = trigger.current?.getBoundingClientRect()
    if (!box) return
    setAt({
      top: box.bottom + 4,
      left: Math.max(8, Math.min(box.left, window.innerWidth - WIDTH - 8)),
    })
  }, [])

  useEffect(() => {
    if (!open) return
    const list = itemsOf(menu.current)
    ;(focusOn.current === 'first' ? list[0] : list[list.length - 1])?.focus({ preventScroll: true })
    const close = (event: Event) => {
      const target = event.target as Node
      if (!menu.current?.contains(target) && !trigger.current?.contains(target)) setOpen(false)
    }
    document.addEventListener('pointerdown', close)
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      document.removeEventListener('pointerdown', close)
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [open, place])

  const show = (first: 'first' | 'last') => {
    focusOn.current = first
    place()
    setOpen(true)
  }
  const hide = (refocus: boolean) => {
    setOpen(false)
    if (refocus) trigger.current?.focus()
  }

  const onTriggerKey = (event: KeyboardEvent) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      show(event.key === 'ArrowDown' ? 'first' : 'last')
    }
  }

  const onMenuKey = (event: KeyboardEvent) => {
    const list = itemsOf(menu.current)
    const current = list.indexOf(document.activeElement as HTMLElement)
    const move = (index: number) => {
      event.preventDefault()
      list[(index + list.length) % list.length]?.focus()
    }
    if (event.key === 'ArrowDown') move(current + 1)
    else if (event.key === 'ArrowUp') move(current - 1)
    else if (event.key === 'Home') move(0)
    else if (event.key === 'End') move(list.length - 1)
    else if (event.key === 'Escape') {
      event.preventDefault()
      hide(true)
    } else if (event.key === 'Tab') hide(false)
  }

  return (
    <>
      <button
        ref={trigger}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-current={active ? 'page' : undefined}
        onClick={() => (open ? hide(false) : show('first'))}
        onKeyDown={onTriggerKey}
        className={cn(
          'flex h-11 items-center gap-1 border-b-2 border-transparent px-3 font-medium whitespace-nowrap text-text-2 hover:text-text lg:h-10',
          active && 'border-pri text-text',
        )}
      >
        Accounting
        <ChevronDown
          className={cn('size-4 transition-transform', open && 'rotate-180')}
          aria-hidden="true"
        />
      </button>
      {open ? (
        <div
          ref={menu}
          id={menuId}
          role="menu"
          aria-label="Accounting"
          tabIndex={-1}
          onKeyDown={onMenuKey}
          style={{ top: at.top, left: at.left, width: WIDTH }}
          className="fixed z-50 rounded-md border border-border bg-surface p-1 shadow-[var(--shadow-lg)]"
        >
          {items.map((item, index) => (
            <Fragment key={item.label}>
              {index > 0 && item.group !== items[index - 1]?.group ? (
                <hr className="my-1 border-border" />
              ) : null}
              <Link
                to={item.to}
                params={item.params as never}
                search={item.search as never}
                // A report opens from here as a Finance page (lib/via.ts).
                {...(item.group === 'reports' ? { state: viaState('/finance') } : {})}
                role="menuitem"
                tabIndex={-1}
                onClick={() => setOpen(false)}
                className="flex h-11 items-center rounded-sm px-3 text-text outline-offset-[-2px] hover:bg-surface-2 focus-visible:bg-surface-2 lg:h-9"
              >
                {item.label}
              </Link>
            </Fragment>
          ))}
        </div>
      ) : null}
    </>
  )
}

const itemsOf = (root: HTMLElement | null): HTMLElement[] =>
  root ? [...root.querySelectorAll<HTMLElement>('[role="menuitem"]')] : []
