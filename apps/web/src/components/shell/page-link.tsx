// A note that sends someone to another page links to it (owner, 26 Dec 2026). The link shows only to
// people who can make the change there; everyone else reads the page's name, or who to ask. The API
// still checks every call.
import { Link } from '@tanstack/react-router'
import { useMe } from '@/lib/me'
import { canOpenPage, PAGES, type Page, type PageKey, splitNote } from './page-link-model'

type LinkProps = {
  page: PageKey
  // For notes inside a form or dialog: opening a new tab keeps what was typed.
  newTab?: boolean
}

export function PageLink({ page: key, newTab }: LinkProps) {
  const me = useMe()
  const page: Page = PAGES[key]
  if (!canOpenPage(key, me)) return <>{page.label}</>
  return (
    <Link
      to={page.to}
      {...(page.search ? { search: page.search } : {})}
      {...(newTab ? { target: '_blank', rel: 'noopener' } : {})}
      className="font-medium text-pri-ink underline underline-offset-2"
    >
      {page.label}
      {newTab ? <span className="sr-only"> (opens in a new tab)</span> : null}
    </Link>
  )
}

// A whole note as text: the page's name in it becomes the link. With `ask`, someone who can't open
// the page reads that instead.
export function PageNote({
  page,
  text,
  ask,
  newTab = false,
}: LinkProps & { text: string; ask?: string }) {
  const me = useMe()
  if (ask !== undefined && !canOpenPage(page, me)) return <>{ask}</>
  const parts = splitNote(text, PAGES[page].label)
  if (!parts) return <>{text}</>
  return (
    <>
      {parts[0]}
      <PageLink page={page} newTab={newTab} />
      {parts[1]}
    </>
  )
}

export function NoHotelNote() {
  return (
    <>
      You're not on a hotel yet. An owner can give you access from <PageLink page="members" />.
    </>
  )
}
