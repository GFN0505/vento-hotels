// Joining the Vento team from an invitation link: choose a password, then set up two-step.

import { FormAlert, FrontDoor } from '@admin/components/front-door'
import { Loading } from '@admin/components/page'
import { api, isServerTrouble, problemText } from '@admin/lib/api'
import { authClient } from '@admin/lib/auth'
import { forgetMe } from '@admin/lib/me'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { getRouteApi, useNavigate } from '@tanstack/react-router'
import { isStrongPassword, PASSWORD_RULE_SUMMARY } from '@vento/shared'
import { type FormEvent, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Field } from '@/components/ui/field'

const route = getRouteApi('/join/$token')

export function JoinPage() {
  const { token } = route.useParams()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const invitation = useQuery({
    queryKey: ['invitation', token],
    queryFn: () => api.invitation.get({ token }),
    retry: false,
  })
  const [error, setError] = useState<string>()
  const [pending, setPending] = useState(false)

  if (invitation.isPending) {
    return (
      <FrontDoor title="Join the Vento team">
        <Loading />
      </FrontDoor>
    )
  }
  if (invitation.isError) {
    return (
      <FrontDoor title="This invitation can't be used">
        <p className="text-text-2">
          {isServerTrouble(invitation.error)
            ? problemText(invitation.error)
            : 'This link has expired or was already used. Ask a Vento colleague to send a new invitation.'}
        </p>
      </FrontDoor>
    )
  }
  const { name, email } = invitation.data

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const password = String(new FormData(event.currentTarget).get('password'))
    if (!isStrongPassword(password)) {
      setError(PASSWORD_RULE_SUMMARY)
      return
    }
    setPending(true)
    setError(undefined)
    try {
      await api.invitation.accept({ token, password })
      const signedIn = await authClient.signIn.email({ email, password })
      if (signedIn.error) throw new Error(signedIn.error.message)
      forgetMe(queryClient)
      await navigate({ to: '/set-up-two-step' })
    } catch (failure) {
      setPending(false)
      setError(problemText(failure))
    }
  }

  return (
    <FrontDoor
      title={`Welcome, ${name.split(' ')[0]}`}
      subtitle={`Choose a password for ${email}. Next you'll set up two-step sign-in with an authenticator app.`}
    >
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        {error ? <FormAlert>{error}</FormAlert> : null}
        <input type="email" name="username" value={email} autoComplete="username" readOnly hidden />
        <Field
          label="Password"
          name="password"
          type="password"
          autoComplete="new-password"
          hint={PASSWORD_RULE_SUMMARY}
          revealable
          autoFocus
        />
        <Button type="submit" variant="primary" size="lg" loading={pending}>
          Continue
        </Button>
      </form>
    </FrontDoor>
  )
}
