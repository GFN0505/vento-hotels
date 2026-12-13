// Guests › Messages (Stage 4 brick 3): Templates and Message log as tabs, each its own address,
// under the section's Guests | Messages switch (brick 9).
import { createFileRoute, Outlet } from '@tanstack/react-router'
import { MessageTabs } from '@/components/guest-messages/messages-hotel'
import { GuestsTabs } from '@/components/guests/guests-tabs'

export const Route = createFileRoute('/_app/guests/messages')({
  component: () => (
    <>
      <GuestsTabs />
      <MessageTabs />
      <Outlet />
    </>
  ),
})
