// A record's address with something other than an id in it ("/reservations/inspect") is a page that
// doesn't exist (round 2, N5): say "Page not found" in the app rather than load it and show the
// API's "Input validation failed". Plain, so it can sit in route options on the first page.
import { notFound } from '@tanstack/react-router'

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function knownIds(...ids: string[]): void {
  if (!ids.every((id) => ID.test(id))) throw notFound()
}
