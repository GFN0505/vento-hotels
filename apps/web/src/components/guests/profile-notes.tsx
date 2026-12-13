// Preferences (short tags, up to 20) and notes (dated, with who wrote them; append-only, the author
// archives their own) on a guest's profile. Both are group data, saved at once and audited.
import { useMutation } from '@tanstack/react-query'
import { type GuestProfile, NOTE_MAX, PREFERENCES_MAX, preferenceSchema } from '@vento/shared'
import { Plus, X } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { toast } from 'sonner'
import { instantLabel } from '@/components/reservations/format'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/field'
import { api } from '@/lib/api'
import { problemMessage } from '@/lib/errors'

type Props = { profile: GuestProfile; online: boolean; onSaved: (next: GuestProfile) => void }

export function PreferencesCard({ profile, online, onSaved }: Props) {
  const [text, setText] = useState('')
  const [problem, setProblem] = useState<string>()
  const save = useMutation({
    mutationFn: (preferences: string[]) =>
      api.guests.setPreferences({ id: profile.id, preferences }),
    onSuccess: (next) => {
      onSaved(next)
      setText('')
    },
    onError: (error) => toast.error(problemMessage(error)),
  })
  const editable = profile.can.edit && online
  const full = profile.preferences.length >= PREFERENCES_MAX

  function add(event: FormEvent) {
    event.preventDefault()
    const parsed = preferenceSchema.safeParse(text)
    if (!parsed.success) return setProblem(parsed.error.issues[0]?.message)
    const value = parsed.data
    if (profile.preferences.some((p) => p.toLowerCase() === value.toLowerCase())) {
      return setProblem('Already in the list')
    }
    setProblem(undefined)
    save.mutate([...profile.preferences, value])
  }

  return (
    <Card className="overflow-hidden">
      <h2 className="border-b border-border px-5 py-3.5 text-[15px] font-semibold">Preferences</h2>
      <div className="flex flex-col gap-3 px-5 py-4">
        {profile.preferences.length ? (
          <ul aria-label="Preferences" className="flex flex-wrap gap-1.5">
            {profile.preferences.map((preference) => (
              <li
                key={preference}
                className="inline-flex items-center gap-1 rounded-full bg-surface-2 py-0.5 pr-1 pl-2.5 text-sm"
              >
                {preference}
                {editable ? (
                  <button
                    type="button"
                    aria-label={`Remove ${preference}`}
                    disabled={save.isPending}
                    onClick={() => save.mutate(profile.preferences.filter((p) => p !== preference))}
                    className="grid size-6 place-items-center rounded-full text-text-3 hover:bg-surface-3 hover:text-text max-lg:size-8"
                  >
                    <X className="size-3.5" aria-hidden="true" />
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-text-3">No preferences yet.</p>
        )}
        {editable && !full ? (
          <form onSubmit={add} noValidate className="flex flex-col gap-1">
            <div className="flex gap-2">
              <label htmlFor="guest-preference" className="sr-only">
                Add a preference
              </label>
              <Input
                id="guest-preference"
                value={text}
                maxLength={40}
                placeholder="e.g. High floor"
                aria-invalid={problem ? true : undefined}
                aria-describedby={problem ? 'guest-preference-problem' : undefined}
                onChange={(event) => {
                  setText(event.target.value)
                  setProblem(undefined)
                }}
                className="h-11 lg:h-8"
              />
              <Button type="submit" className="max-lg:h-11" loading={save.isPending}>
                <Plus className="size-4" aria-hidden="true" />
                Add
              </Button>
            </div>
            {problem ? (
              <p id="guest-preference-problem" className="text-sm text-ro">
                {problem}
              </p>
            ) : null}
          </form>
        ) : full ? (
          <p className="text-sm text-text-3">
            {PREFERENCES_MAX} preferences, the most a guest keeps.
          </p>
        ) : null}
      </div>
    </Card>
  )
}

export function NotesCard({ profile, online, onSaved }: Props) {
  const [body, setBody] = useState('')
  const [problem, setProblem] = useState<string>()
  const add = useMutation({
    mutationFn: () => api.guests.addNote({ id: profile.id, body: body.trim() }),
    onSuccess: (next) => {
      onSaved(next)
      setBody('')
      toast.success('Note added')
    },
    onError: (error) => setProblem(problemMessage(error)),
  })
  const archive = useMutation({
    mutationFn: (noteId: string) => api.guests.archiveNote({ noteId }),
    onSuccess: (next) => {
      onSaved(next)
      toast.success('Note archived')
    },
    onError: (error) => toast.error(problemMessage(error)),
  })
  const editable = profile.can.edit && online

  return (
    <Card className="overflow-hidden">
      <h2 className="border-b border-border px-5 py-3.5 text-[15px] font-semibold">Notes</h2>
      {profile.notes.length ? (
        <ul className="divide-y divide-border">
          {profile.notes.map((note) => (
            <li key={note.id} className="flex flex-col gap-1 px-5 py-3">
              <p className="text-sm break-words whitespace-pre-line">{note.body}</p>
              <p className="flex flex-wrap items-center gap-x-2 text-sm text-text-3">
                <span className="num">
                  {note.byName} · {instantLabel(note.at, 'Africa/Lagos', true)}
                </span>
                {note.mine && editable ? (
                  <button
                    type="button"
                    disabled={archive.isPending}
                    onClick={() => archive.mutate(note.id)}
                    className="inline-flex min-h-11 items-center font-medium text-pri-ink hover:underline lg:min-h-0"
                  >
                    Archive
                  </button>
                ) : null}
              </p>
            </li>
          ))}
        </ul>
      ) : (
        <p className="px-5 pt-4 text-sm text-text-3">No notes yet.</p>
      )}
      {editable ? (
        <form
          noValidate
          className="flex flex-col gap-2 px-5 py-4"
          onSubmit={(event) => {
            event.preventDefault()
            if (!body.trim()) return setProblem('Write the note first')
            setProblem(undefined)
            add.mutate()
          }}
        >
          <label htmlFor="guest-note" className="text-sm font-medium text-text-2">
            Add note
          </label>
          <textarea
            id="guest-note"
            value={body}
            maxLength={NOTE_MAX}
            rows={3}
            aria-invalid={problem ? true : undefined}
            aria-describedby="guest-note-hint"
            onChange={(event) => {
              setBody(event.target.value)
              setProblem(undefined)
            }}
            className="rounded-sm border border-input bg-surface px-3 py-2 focus-visible:outline-2 focus-visible:outline-ring"
          />
          <p id="guest-note-hint" className={problem ? 'text-sm text-ro' : 'text-sm text-text-3'}>
            {problem ?? 'Seen by the team at every hotel. Notes stay; you can archive your own.'}
          </p>
          <Button type="submit" className="self-end max-lg:h-11" loading={add.isPending}>
            Add note
          </Button>
        </form>
      ) : null}
    </Card>
  )
}
