// My rooms (spec: docs/specs/stage-2-attendant-rooms.md): the attendant's rooms on the housekeeping
// phone, behind the housekeeping module (decision 0021). The room open stays in the URL (?room=), so
// Back on the phone returns to the list.
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { FeatureGate } from '@/components/feature-gate'
import { MyRoomsPage } from '@/components/housekeeping/my-rooms-page'

type Search = { room?: string }

export const Route = createFileRoute('/_app/my-rooms')({
  staticData: { title: 'My rooms' },
  validateSearch: (search: Record<string, unknown>): Search =>
    typeof search.room === 'string' && /^[0-9a-f-]{36}$/i.test(search.room)
      ? { room: search.room }
      : {},
  component: MyRoomsRoute,
})

function MyRoomsRoute() {
  const { room } = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  return (
    <FeatureGate feature="housekeeping">
      <MyRoomsPage
        room={room}
        onRoom={(next) =>
          void navigate({
            search: ({ room: _, ...rest }) => (next ? { ...rest, room: next } : rest),
          })
        }
      />
    </FeatureGate>
  )
}
