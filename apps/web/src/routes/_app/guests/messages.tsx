// Guests › Messages (Stage 4 brick 3): Templates and Message log as tabs, each its own address.
import { createFileRoute, Outlet } from '@tanstack/react-router'
import { MessageTabs } from '@/components/guest-messages/messages-hotel'

export const Route = createFileRoute('/_app/guests/messages')({
  component: () => (
    <>
      <MessageTabs />
      <Outlet />
    </>
  ),
})
