// Guests › Messages › Templates (spec: docs/specs/stage-4-guest-messages.md, flows 1–2).
import { createFileRoute } from '@tanstack/react-router'
import { TemplatesPage } from '@/components/guest-messages/templates-page'

export const Route = createFileRoute('/_app/guests/messages/templates')({
  staticData: { title: 'Message templates' },
  component: TemplatesPage,
})
