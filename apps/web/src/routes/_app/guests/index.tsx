// /guests opens Messages, the section's only page so far.
import { createFileRoute, Navigate } from '@tanstack/react-router'

export const Route = createFileRoute('/_app/guests/')({
  component: () => <Navigate to="/guests/messages" replace />,
})
