// One guest's profile (Stage 4 brick 9). A merged profile's address opens the kept one.
import { createFileRoute } from '@tanstack/react-router'
import { ProfilePage } from '@/components/guests/profile-page'
import { knownIds } from '@/lib/known-id'

export const Route = createFileRoute('/_app/guests/$guestId')({
  beforeLoad: ({ params }) => knownIds(params.guestId),
  staticData: { title: 'Guest profile' },
  component: ProfileRoute,
})

function ProfileRoute() {
  const { guestId } = Route.useParams()
  return <ProfilePage key={guestId} guestId={guestId} />
}
