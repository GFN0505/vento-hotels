// Account paused (decision 0052): where every page lands while Vento has suspended the group. The
// API refuses everything with GROUP_SUSPENDED; nothing is deleted, so this page only says so.
import { createFileRoute } from '@tanstack/react-router'
import { useState } from 'react'
import { AuthCard } from '@/components/auth-card'
import { Button } from '@/components/ui/button'
import { authClient } from '@/lib/auth'
import { usePageTitle } from '@/lib/title'

export const Route = createFileRoute('/paused')({
  validateSearch: (search: Record<string, unknown>): { group?: string } =>
    typeof search.group === 'string' && search.group ? { group: search.group.slice(0, 80) } : {},
  component: Paused,
})

function Paused() {
  usePageTitle('Account paused')
  const { group } = Route.useSearch()
  const [pending, setPending] = useState(false)
  async function signOut() {
    setPending(true)
    await authClient.signOut().catch(() => undefined)
    // A full load: nothing from the paused group stays in memory.
    window.location.assign('/sign-in')
  }
  return (
    <AuthCard
      title={group ? `${group}'s Vento account is paused` : 'Your Vento account is paused'}
      subtitle="Your data is safe: nothing has been deleted."
    >
      <div className="flex flex-col gap-4">
        <p className="text-text-2">
          Vento has paused your group's account, so Vento, your booking sites and guest messages are
          off for now. Call Vento to switch it back on. Everything comes back as it was.
        </p>
        <Button variant="primary" size="lg" loading={pending} onClick={signOut}>
          Sign out
        </Button>
      </div>
    </AuthCard>
  )
}
