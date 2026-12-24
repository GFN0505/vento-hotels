// Sign in: email and password, then the authenticator code (or a backup code). No "trust this
// computer": staff enter a code every time (decision 0050).

import { FormAlert, FrontDoor } from '@admin/components/front-door'
import { CANT_REACH } from '@admin/lib/api'
import { authClient } from '@admin/lib/auth'
import { forgetMe } from '@admin/lib/me'
import { useQueryClient } from '@tanstack/react-query'
import { getRouteApi, useNavigate } from '@tanstack/react-router'
import { type FormEvent, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Field } from '@/components/ui/field'

const route = getRouteApi('/sign-in')

export function SignInPage() {
  const { idle } = route.useSearch()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [step, setStep] = useState<'password' | 'code'>('password')
  const [backup, setBackup] = useState(false)
  const [error, setError] = useState<string>()
  const [pending, setPending] = useState(false)

  async function goIn() {
    forgetMe(queryClient)
    await navigate({ to: '/' })
  }

  async function submitPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const email = String(form.get('email')).trim()
    const password = String(form.get('password'))
    if (!email || !password) {
      setError('Enter your email and password.')
      return
    }
    setPending(true)
    setError(undefined)
    const { data, error: failure } = await authClient.signIn.email({ email, password })
    setPending(false)
    if (failure) {
      setError(
        failure.status === 401 || failure.status === 403
          ? 'Wrong email or password.'
          : failure.status === 429
            ? 'Too many tries. Wait a few minutes and try again.'
            : CANT_REACH,
      )
      return
    }
    if (data && 'twoFactorRedirect' in data && data.twoFactorRedirect) {
      setStep('code')
      return
    }
    // Two-step isn't set up yet: the guard sends the person to set it up.
    await goIn()
  }

  async function submitCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const code = String(new FormData(event.currentTarget).get('code')).trim()
    if (!code) {
      setError(backup ? 'Enter a backup code.' : 'Enter the 6-digit code.')
      return
    }
    setPending(true)
    setError(undefined)
    const { error: failure } = backup
      ? await authClient.twoFactor.verifyBackupCode({ code })
      : await authClient.twoFactor.verifyTotp({ code })
    setPending(false)
    if (failure) {
      setError(
        failure.status === 429 || /lock/i.test(failure.message ?? '')
          ? 'Too many wrong codes. Code entry is locked for 15 minutes.'
          : "That code didn't work. Check the time on your phone and try again.",
      )
      return
    }
    await goIn()
  }

  if (step === 'code') {
    return (
      <FrontDoor
        title="Enter your code"
        subtitle={
          backup
            ? 'Enter one of the backup codes you saved. Each works once.'
            : 'Open your authenticator app and enter the 6-digit code for Vento admin.'
        }
      >
        <form onSubmit={submitCode} className="flex flex-col gap-4" noValidate>
          {error ? <FormAlert>{error}</FormAlert> : null}
          <Field
            key={backup ? 'backup' : 'code'}
            label={backup ? 'Backup code' : 'Code'}
            name="code"
            autoComplete="one-time-code"
            inputMode={backup ? 'text' : 'numeric'}
            autoFocus
          />
          <Button type="submit" variant="primary" size="lg" loading={pending}>
            Confirm
          </Button>
          <button
            type="button"
            className="self-start text-pri-ink hover:underline"
            onClick={() => {
              setBackup(!backup)
              setError(undefined)
            }}
          >
            {backup ? 'Use the authenticator app' : 'Use a backup code'}
          </button>
        </form>
      </FrontDoor>
    )
  }

  return (
    <FrontDoor title="Sign in" subtitle="For the Vento team. Hotel staff sign in at their own app.">
      <form onSubmit={submitPassword} className="flex flex-col gap-4" noValidate>
        {idle ? (
          <p role="status" className="rounded-sm bg-bl-bg px-3 py-2 text-bl">
            You were signed out after 30 minutes without activity.
          </p>
        ) : null}
        {error ? <FormAlert>{error}</FormAlert> : null}
        <Field label="Email" name="email" type="email" autoComplete="username" autoFocus />
        <Field
          label="Password"
          name="password"
          type="password"
          autoComplete="current-password"
          revealable
        />
        <Button type="submit" variant="primary" size="lg" loading={pending}>
          Sign in
        </Button>
      </form>
    </FrontDoor>
  )
}
