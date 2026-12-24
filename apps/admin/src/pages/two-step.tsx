// Two-step set-up, required for every staff member before anything else opens (decision 0050):
// confirm the password, scan the code, enter a code, save the backup codes.

import { FormAlert, FrontDoor } from '@admin/components/front-door'
import { CANT_REACH } from '@admin/lib/api'
import { authClient } from '@admin/lib/auth'
import { forgetMe } from '@admin/lib/me'
import { useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { type FormEvent, useState } from 'react'
import { renderSVG } from 'uqr'
import { Button } from '@/components/ui/button'
import { Field } from '@/components/ui/field'

type Step =
  | { name: 'password' }
  | { name: 'scan'; uri: string; key: string; backupCodes: string[] }
  | { name: 'codes'; backupCodes: string[] }

export function TwoStepPage() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [step, setStep] = useState<Step>({ name: 'password' })
  const [error, setError] = useState<string>()
  const [pending, setPending] = useState(false)

  async function submitPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const password = String(new FormData(event.currentTarget).get('password'))
    setPending(true)
    setError(undefined)
    const { data, error: failure } = await authClient.twoFactor.enable({ password })
    setPending(false)
    if (failure || !data || data.method !== 'totp') {
      setError(failure?.status === 400 || failure?.status === 401 ? 'Wrong password.' : CANT_REACH)
      return
    }
    const key = new URL(data.totpURI).searchParams.get('secret') ?? ''
    setStep({ name: 'scan', uri: data.totpURI, key, backupCodes: data.backupCodes })
  }

  async function submitCode(event: FormEvent<HTMLFormElement>, backupCodes: string[]) {
    event.preventDefault()
    const code = String(new FormData(event.currentTarget).get('code')).trim()
    setPending(true)
    setError(undefined)
    const { error: failure } = await authClient.twoFactor.verifyTotp({ code })
    setPending(false)
    if (failure) {
      setError("That code didn't work. Check the time on your phone and try again.")
      return
    }
    setStep({ name: 'codes', backupCodes })
  }

  async function finish() {
    forgetMe(queryClient)
    await navigate({ to: '/' })
  }

  if (step.name === 'codes') {
    return (
      <FrontDoor
        title="Save your backup codes"
        subtitle="If you lose your phone, each code signs you in once. Keep them somewhere safe, away from this computer."
      >
        <ul className="num grid grid-cols-2 gap-2 rounded-md bg-surface-2 p-4 font-mono text-md">
          {step.backupCodes.map((code) => (
            <li key={code}>{code}</li>
          ))}
        </ul>
        <Button variant="primary" size="lg" onClick={finish}>
          I've saved them
        </Button>
      </FrontDoor>
    )
  }

  if (step.name === 'scan') {
    return (
      <FrontDoor
        title="Scan with your authenticator app"
        subtitle="Use Google Authenticator, Microsoft Authenticator or 1Password, then enter the 6-digit code it shows."
      >
        <div
          className="mx-auto size-44 rounded-md bg-white p-2 [&_svg]:size-full"
          role="img"
          aria-label="QR code for your authenticator app"
          // biome-ignore lint/security/noDangerouslySetInnerHtml: uqr's own SVG of the otpauth link, no outside input.
          dangerouslySetInnerHTML={{ __html: renderSVG(step.uri) }}
        />
        <p className="text-text-2">
          Can't scan? Enter this key:{' '}
          <span className="num font-mono break-all text-text">{step.key}</span>
        </p>
        <form
          onSubmit={(event) => submitCode(event, step.backupCodes)}
          className="flex flex-col gap-4"
          noValidate
        >
          {error ? <FormAlert>{error}</FormAlert> : null}
          <Field
            label="Code"
            name="code"
            autoComplete="one-time-code"
            inputMode="numeric"
            autoFocus
          />
          <Button type="submit" variant="primary" size="lg" loading={pending}>
            Turn on two-step
          </Button>
        </form>
      </FrontDoor>
    )
  }

  return (
    <FrontDoor
      title="Set up two-step sign-in"
      subtitle="Every Vento staff member signs in with a password and a code from an authenticator app. Confirm your password to start."
    >
      <form onSubmit={submitPassword} className="flex flex-col gap-4" noValidate>
        {error ? <FormAlert>{error}</FormAlert> : null}
        <Field
          label="Password"
          name="password"
          type="password"
          autoComplete="current-password"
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
