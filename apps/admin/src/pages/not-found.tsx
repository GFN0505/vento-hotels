import { FrontDoor } from '@admin/components/front-door'
import { Link } from '@tanstack/react-router'

export function NotFoundPage() {
  return (
    <FrontDoor title="Page not found" subtitle="This page doesn't exist, or it's not for you.">
      <Link to="/" className="text-pri-ink hover:underline">
        Go to Groups
      </Link>
    </FrontDoor>
  )
}
