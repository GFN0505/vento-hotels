// A hotel's generators (name and tank size; add, rename, change the tank, archive) and its diesel
// target per occupied room, from the Assets & power tab (spec: docs/specs/stage-2-power-log.md).
// Both need a connection; every change is audited on the server.
import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  GENERATOR_NAME_MAX,
  type Generator,
  generatorNameSchema,
  setPowerTargetInputSchema,
} from '@vento/shared'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Field } from '@/components/ui/field'
import { api, orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'
import { useOnline } from '@/offline/connection'
import { naira } from './power-model'

function useRefresh() {
  const queryClient = useQueryClient()
  return () => void queryClient.invalidateQueries({ queryKey: orpc.powerLog.key() })
}

export function GeneratorDialog({
  propertyId,
  generator,
  onClose,
}: {
  propertyId: string
  generator: Generator | undefined
  onClose: () => void
}) {
  const refresh = useRefresh()
  const online = useOnline()
  const [name, setName] = useState(generator?.name ?? '')
  const [tank, setTank] = useState(generator ? String(generator.tankLitres) : '')
  const [tried, setTried] = useState(false)
  const [archiving, setArchiving] = useState(false)
  const litres = Number(tank.trim())
  const problems = {
    name: generatorNameSchema.safeParse(name).error?.issues[0]?.message,
    tank:
      tank.trim() !== '' && Number.isInteger(litres) && litres >= 1 && litres <= 1_000_000
        ? undefined
        : 'Enter the tank size in whole litres.',
  }
  const save = useMutation({
    mutationFn: () =>
      api.powerLog.saveGenerator({
        propertyId,
        ...(generator ? { id: generator.id } : {}),
        name: name.trim(),
        tankLitres: litres,
      }),
    onSuccess: (saved) => {
      refresh()
      toast.success(generator ? `Saved ${saved.name}` : `Added ${saved.name}`)
      onClose()
    },
  })
  const archive = useMutation({
    mutationFn: (id: string) => api.powerLog.archiveGenerator({ id }),
    onSuccess: (gone) => {
      refresh()
      toast.success(`Archived ${gone.name}`)
      onClose()
    },
  })
  const failed = save.error ?? archive.error
  const submit = () => {
    setTried(true)
    if (!problems.name && !problems.tank) save.mutate()
  }
  return (
    <Dialog
      open
      onClose={onClose}
      title={generator ? 'Edit generator' : 'Add generator'}
      description="A name and the size of its diesel tank"
      footer={
        archiving && generator ? (
          <>
            <span className="mr-auto text-sm text-text-2">
              Archive {generator.name}? Its readings stay in the log.
            </span>
            <Button variant="ghost" onClick={() => setArchiving(false)}>
              Keep it
            </Button>
            <Button
              variant="danger"
              disabled={!online}
              loading={archive.isPending}
              onClick={() => archive.mutate(generator.id)}
            >
              Archive generator
            </Button>
          </>
        ) : (
          <>
            {generator ? (
              <Button variant="danger" className="mr-auto" onClick={() => setArchiving(true)}>
                Archive
              </Button>
            ) : null}
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button variant="primary" disabled={!online} loading={save.isPending} onClick={submit}>
              Save
            </Button>
          </>
        )
      }
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault()
          submit()
        }}
      >
        {failed ? (
          <p role="alert" className="rounded-sm bg-ro-bg px-3 py-2 text-sm text-ro">
            {problemMessage(failed)}
          </p>
        ) : null}
        <Field
          label="Name"
          placeholder="e.g. Generator 1 · 500 kVA diesel"
          maxLength={GENERATOR_NAME_MAX}
          value={name}
          onChange={(event) => setName(event.target.value)}
          error={tried ? problems.name : undefined}
          className="max-lg:h-12"
        />
        <Field
          label="Tank size"
          inputMode="numeric"
          suffix="L"
          value={tank}
          onChange={(event) => setTank(event.target.value)}
          error={tried ? problems.tank : undefined}
          className="max-lg:h-12"
        />
        <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
      </form>
    </Dialog>
  )
}

export function TargetDialog({
  propertyId,
  target,
  onClose,
}: {
  propertyId: string
  target: string | null
  onClose: () => void
}) {
  const refresh = useRefresh()
  const online = useOnline()
  const [value, setValue] = useState(target ?? '')
  const [tried, setTried] = useState(false)
  const parsed = setPowerTargetInputSchema.safeParse({
    propertyId,
    target: value.trim() === '' ? null : value.trim().replace(/,/g, ''),
  })
  const problem = parsed.success
    ? undefined
    : (parsed.error.issues[0]?.message ?? 'Check the target.')
  const save = useMutation({
    mutationFn: () => {
      if (!parsed.success) throw new Error(problem)
      return api.powerLog.setTarget(parsed.data)
    },
    onSuccess: (next) => {
      refresh()
      toast.success(next ? `Target ${naira(next)} per occupied room` : 'Target cleared')
      onClose()
    },
  })
  const submit = () => {
    setTried(true)
    if (!problem) save.mutate()
  }
  return (
    <Dialog
      open
      onClose={onClose}
      title="Diesel target"
      description="Per occupied room. Days above it show in amber."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" disabled={!online} loading={save.isPending} onClick={submit}>
            Save
          </Button>
        </>
      }
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault()
          submit()
        }}
      >
        {save.error ? (
          <p role="alert" className="rounded-sm bg-ro-bg px-3 py-2 text-sm text-ro">
            {problemMessage(save.error)}
          </p>
        ) : null}
        <Field
          label="Target per occupied room"
          hint="Leave empty for no target"
          inputMode="decimal"
          prefix="₦"
          value={value}
          onChange={(event) => setValue(event.target.value)}
          error={tried ? problem : undefined}
          className="max-lg:h-12"
        />
        <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
      </form>
    </Dialog>
  )
}
