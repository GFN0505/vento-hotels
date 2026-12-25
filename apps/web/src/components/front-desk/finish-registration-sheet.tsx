// Finish registration (paper-first check-in): a stay checked in with Finish details later gets its
// paper card typed in. The same registration form and ID photo as check-in, opened on what was
// saved (masked numbers stay on the server unless a new one is typed), and the rule set in force.
// Online only: the server checks every field. On success the "Registration not finished" badge
// goes from the Front desk and the reservation.
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { newId, type RegistrationView } from '@vento/shared'
import { AlertTriangle } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useDiscardGuard } from '@/components/ui/discard-guard'
import { Sheet } from '@/components/ui/sheet'
import { api, orpc } from '@/lib/api'
import { errorCode, problemMessage } from '@/lib/errors'
import { useMe } from '@/lib/me'
import { useOnline } from '@/offline/connection'
import { missingWords } from './finish-words'
import { IdPhoto, type IdPhotoChoice } from './id-photo'
import { RegistrationFields } from './registration-form'
import {
  fromView,
  type PassportCheck,
  problemsOf,
  type RegistrationForm,
  rulesOf,
  toInput,
} from './registration-model'

export function FinishRegistrationSheet({
  stayId,
  propertyId,
  arrival,
  onClose,
}: {
  stayId: string
  propertyId: string
  // The stay's arrival: a passport must still be valid on it.
  arrival: string
  onClose: () => void
}) {
  const online = useOnline()
  const me = useMe()
  const queryClient = useQueryClient()
  const registrations = useQuery(orpc.registrations.get.queryOptions({ input: { stayId } }))
  const ruleSet = useQuery(orpc.ruleSets.current.queryOptions({ input: { propertyId } }))
  const data = registrations.data
  const lead = data?.registrations.find((r) => r.lead)
  const others = data?.registrations.filter((r) => !r.lead) ?? []
  const [form, setForm] = useState<RegistrationForm>()
  const [photo, setPhoto] = useState<IdPhotoChoice>({ kind: 'none' })
  const [submitted, setSubmitted] = useState(false)
  const [failure, setFailure] = useState<string>()
  const [saving, setSaving] = useState(false)
  const [dirty, setDirty] = useState(false)
  const documentId = useRef(newId())
  const formRef = useRef<HTMLFormElement>(null)
  const guard = useDiscardGuard(dirty, onClose)

  useEffect(() => {
    if (!form && lead) setForm(fromView(lead))
  }, [form, lead])

  const title = lead
    ? `Finish registration · ${lead.firstName} ${lead.lastName}`
    : 'Finish registration'
  if (!data || !form || !ruleSet.data) {
    return (
      <Sheet open onClose={onClose} title={title} size="lg">
        {registrations.isError || ruleSet.isError ? (
          <div role="alert" className="flex flex-col items-start gap-3">
            <p className="flex items-center gap-2 font-medium">
              <AlertTriangle className="size-4 text-ro" aria-hidden="true" />
              {problemMessage(registrations.error ?? ruleSet.error)}
            </p>
            <Button
              onClick={() => {
                void registrations.refetch()
                void ruleSet.refetch()
              }}
            >
              Try again
            </Button>
          </div>
        ) : (
          <div role="status" aria-label="Loading the registration" className="flex flex-col gap-3">
            <span className="h-24 animate-pulse rounded-md bg-surface-2" />
            <span className="h-40 animate-pulse rounded-md bg-surface-2" />
          </div>
        )}
      </Sheet>
    )
  }

  const rules = rulesOf(ruleSet.data)
  const photoOnFile = Boolean(lead?.idDocument)
  const photoRequired = rules.lead.required.includes('id_document') && !photoOnFile
  const passport: PassportCheck = { arrival, canAccept: me.can('guest.expired_passport') }
  const problems = problemsOf(form, rules, passport)
  const photoProblem =
    photoRequired && photo.kind === 'none'
      ? 'Take a photo of the ID, or upload a scan.'
      : photo.kind === 'skip' && photo.reason.trim().length < 3
        ? "Say why there's no ID photo."
        : undefined
  const missing = missingWords(data.unfinished)

  async function finish() {
    if (!form || saving) return
    setSubmitted(true)
    setFailure(undefined)
    if (!online) return setFailure('Finishing a registration needs a connection.')
    const first = Object.values(problems)[0] ?? photoProblem
    if (first) {
      setFailure(first)
      requestAnimationFrame(() =>
        formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(),
      )
      return
    }
    setSaving(true)
    try {
      let idDocument: Parameters<typeof api.registrations.finish>[0]['idDocument'] = {
        kind: 'none',
      }
      if (photo.kind === 'file') {
        await api.registrations.uploadIdDocument({
          documentId: documentId.current,
          propertyId,
          contentType: photo.file.contentType,
          source: 'camera',
          data: photo.file.base64,
        })
        idDocument = { kind: 'uploaded', documentId: documentId.current }
      } else if (photo.kind === 'reuse') {
        idDocument = { kind: 'reuse', documentId: photo.documentId }
      } else if (photo.kind === 'skip') {
        idDocument = { kind: 'skip', reason: photo.reason.trim() }
      }
      // Other guests already registered go back as they are (their numbers stay on the server).
      const companions = others.map((other: RegistrationView) => toInput(fromView(other)))
      await api.registrations.finish({
        stayId,
        registrations: [toInput({ ...form, lead: true }, passport), ...companions],
        idDocument,
      })
      void queryClient.invalidateQueries({ queryKey: orpc.registrations.key() })
      void queryClient.invalidateQueries({ queryKey: orpc.frontDesk.key() })
      void queryClient.invalidateQueries({ queryKey: orpc.reservations.key() })
      toast.success(`Registration finished for ${form.firstName} ${form.lastName}`)
      onClose()
    } catch (error) {
      const code = errorCode(error)
      if (code === 'REGISTRATION_ALREADY_FINISHED') {
        void queryClient.invalidateQueries({ queryKey: orpc.registrations.key() })
        void queryClient.invalidateQueries({ queryKey: orpc.frontDesk.key() })
      }
      // A new photo is a new upload next time.
      documentId.current = newId()
      setFailure(problemMessage(error))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Sheet
      open
      onClose={guard.close}
      title={title}
      size="lg"
      description={
        data.unfinished ? (
          <span>
            Checked in by {data.unfinished.byName} with only the name and phone.
            {missing ? ` Still to enter: ${missing}.` : ''}
          </span>
        ) : (
          'This registration is finished.'
        )
      }
      footer={
        guard.bar ?? (
          <div className="flex w-full flex-wrap items-center justify-between gap-3">
            {failure ? (
              <p role="alert" className="text-sm text-ro">
                {failure}
              </p>
            ) : (
              <span />
            )}
            <span className="flex gap-2">
              <Button className="max-lg:h-11" onClick={guard.close}>
                Cancel
              </Button>
              <Button
                variant="primary"
                className="max-lg:h-11"
                loading={saving}
                disabled={!data.can.finish || !online}
                onClick={() => void finish()}
              >
                Finish registration
              </Button>
            </span>
          </div>
        )
      }
    >
      <form
        ref={formRef}
        className="flex flex-col gap-5"
        onSubmit={(event) => {
          event.preventDefault()
          void finish()
        }}
      >
        {lead?.cardNumber ? (
          <p className="num text-sm text-text-3">Card {lead.cardNumber}</p>
        ) : null}
        <RegistrationFields
          idPrefix="finish"
          form={form}
          onChange={(next) => {
            setForm(next)
            setDirty(true)
            setFailure(undefined)
          }}
          rules={rules}
          showErrors={submitted}
          keptLabel="On file"
          passport={passport}
        />
        <section className="flex flex-col gap-2">
          <h3 className="font-medium">ID photo</h3>
          {photoOnFile ? (
            <p className="text-sm text-text-2">ID photo on file from the check-in.</p>
          ) : (
            <IdPhoto
              idPrefix="finish-id"
              value={photo}
              onChange={(next) => {
                setPhoto(next)
                setDirty(true)
              }}
              required={photoRequired}
              canSkip={me.can('guest.id_skip')}
              error={submitted ? photoProblem : undefined}
            />
          )}
        </section>
        {others.length ? (
          <p className="text-sm text-text-2">
            Also registered in the room:{' '}
            {others.map((other) => `${other.firstName} ${other.lastName}`).join(', ')}.
          </p>
        ) : null}
        {/* Enter submits from any field, as on the check-in sheet. */}
        <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
      </form>
    </Sheet>
  )
}
