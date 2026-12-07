// The menu's categories in order (spec: stage-3-outlets-and-menus.md): add, rename, move up or down,
// archive an empty one. Each change saves at once; the list and the menu follow.
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { categoryNameSchema, type MenuCategory, type PosSetup } from '@vento/shared'
import { ArrowDown, ArrowUp, Plus } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Field } from '@/components/ui/field'
import { api, orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'

const problemOf = (value: string) => {
  const parsed = categoryNameSchema.safeParse(value)
  return parsed.success ? undefined : parsed.error.issues[0]?.message
}

export function CategoriesDialog({ setup, onClose }: { setup: PosSetup; onClose: () => void }) {
  const queryClient = useQueryClient()
  const propertyId = setup.hotel.id
  const [name, setName] = useState('')
  const [error, setError] = useState<string>()
  const [renaming, setRenaming] = useState<{ id: string; name: string }>()
  const refresh = () => queryClient.invalidateQueries({ queryKey: orpc.pos.key() })
  const onError = (problem: unknown) => toast.error(problemMessage(problem))
  const save = useMutation({
    mutationFn: (ask: { id?: string; name: string }) =>
      api.pos.saveCategory({ propertyId, ...ask }),
    onSuccess: async (saved, ask) => {
      toast.success(ask.id ? `Renamed ${saved.name}` : `${saved.name} added`)
      setName('')
      setRenaming(undefined)
      await refresh()
    },
    onError,
  })
  const move = useMutation({
    mutationFn: (ask: { id: string; direction: 'up' | 'down' }) =>
      api.pos.moveCategory({ propertyId, ...ask }),
    onSuccess: () => refresh(),
    onError,
  })
  const archive = useMutation({
    mutationFn: (category: MenuCategory) =>
      api.pos.archiveCategory({ propertyId, id: category.id }),
    onSuccess: async (_, category) => {
      toast.success(`${category.name} archived`)
      await refresh()
    },
    onError,
  })
  const busy = save.isPending || move.isPending || archive.isPending
  const add = () => {
    const problem = problemOf(name)
    setError(problem)
    if (problem) {
      document.getElementById('category-new')?.focus()
      return
    }
    save.mutate({ name: name.trim() })
  }
  const list = setup.categories
  return (
    <Dialog
      open
      onClose={onClose}
      title="Categories"
      description="The menu shows them in this order on the tablets."
      footer={
        <Button size="lg" onClick={onClose}>
          Done
        </Button>
      }
    >
      <div className="flex flex-col gap-4">
        {list.length ? (
          <ol className="flex flex-col divide-y divide-border rounded-lg border border-border">
            {list.map((category, index) => (
              <li key={category.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
                {renaming?.id === category.id ? (
                  <form
                    className="flex min-w-0 grow items-end gap-2"
                    onSubmit={(event) => {
                      event.preventDefault()
                      save.mutate({ id: category.id, name: renaming.name.trim() })
                    }}
                  >
                    <div className="min-w-0 grow">
                      <Field
                        label={`New name for ${category.name}`}
                        hideLabel
                        value={renaming.name}
                        maxLength={30}
                        autoFocus
                        onChange={(event) =>
                          setRenaming({ id: category.id, name: event.target.value })
                        }
                      />
                    </div>
                    <Button
                      type="submit"
                      variant="primary"
                      className="max-lg:h-11"
                      loading={save.isPending}
                    >
                      Save
                    </Button>
                  </form>
                ) : (
                  <>
                    <span className="flex min-w-0 grow flex-col">
                      <span className="font-medium">{category.name}</span>
                      <span className="num text-sm text-text-3">
                        {category.items === 1 ? '1 item' : `${category.items} items`}
                      </span>
                    </span>
                    <Button
                      size="icon"
                      variant="ghost"
                      aria-label={`Move ${category.name} up`}
                      disabled={busy || index === 0}
                      onClick={() => move.mutate({ id: category.id, direction: 'up' })}
                    >
                      <ArrowUp className="size-4" aria-hidden="true" />
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      aria-label={`Move ${category.name} down`}
                      disabled={busy || index === list.length - 1}
                      onClick={() => move.mutate({ id: category.id, direction: 'down' })}
                    >
                      <ArrowDown className="size-4" aria-hidden="true" />
                    </Button>
                    <Button
                      size="sm"
                      className="max-lg:h-11"
                      disabled={busy}
                      onClick={() => setRenaming({ id: category.id, name: category.name })}
                    >
                      Rename
                      <span className="sr-only"> {category.name}</span>
                    </Button>
                    <Button
                      size="sm"
                      variant="danger"
                      className="max-lg:h-11"
                      disabled={busy || category.items > 0}
                      title={
                        category.items > 0 ? 'Move its items to another category first' : undefined
                      }
                      onClick={() => archive.mutate(category)}
                    >
                      Archive
                      <span className="sr-only"> {category.name}</span>
                    </Button>
                  </>
                )}
              </li>
            ))}
          </ol>
        ) : (
          <p className="text-text-2">No categories yet. Add the first, e.g. Mains.</p>
        )}
        <form
          className="flex items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault()
            add()
          }}
        >
          <div className="min-w-0 grow">
            <Field
              id="category-new"
              label="New category"
              value={name}
              maxLength={30}
              error={error}
              onChange={(event) => setName(event.target.value)}
            />
          </div>
          <Button type="submit" className="max-lg:h-11" loading={save.isPending && !renaming}>
            <Plus className="size-4" aria-hidden="true" />
            Add
          </Button>
        </form>
      </div>
    </Dialog>
  )
}
