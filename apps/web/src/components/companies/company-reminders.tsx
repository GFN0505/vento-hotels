// Statements and reminders for a company's corporate accounts (spec: "Switches"): off until finance
// turns it on, saved the moment it's switched (not with the company's form). Each account's own
// switch is on by default, on its page. Behind the finance switch; only someone with
// `city_ledger.remind` who works at every hotel of the company can change it.
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { type Entity, REMINDERS_HINT } from '@vento/shared'
import { useState } from 'react'
import { toast } from 'sonner'
import { Switch } from '@/components/ui/switch'
import { api, orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'
import { useOnline } from '@/offline/connection'

type Props = { company: Entity; reminders: NonNullable<Entity['reminders']> }

export function CompanyReminders({ company, reminders }: Props) {
  const online = useOnline()
  const client = useQueryClient()
  const [on, setOn] = useState(reminders.on)
  const save = useMutation({
    mutationFn: (next: boolean) =>
      api.cityLedger.setCompanyReminders({ entityId: company.id, on: next }),
    onSuccess: (saved) => {
      setOn(saved.on)
      toast.success(
        saved.on ? `Reminders on for ${company.name}` : `Reminders off for ${company.name}`,
      )
      for (const key of [orpc.entities.key(), orpc.corporate.key()]) {
        void client.invalidateQueries({ queryKey: key })
      }
    },
    onError: (error) => toast.error(problemMessage(error)),
  })
  return (
    <section
      aria-labelledby="company-reminders"
      className="flex flex-col gap-3 border-t border-border pt-4"
    >
      <h3 id="company-reminders" className="font-semibold">
        Statements and reminders
      </h3>
      <Switch
        label="Send reminders"
        hint={
          reminders.canSwitch
            ? `${REMINDERS_HINT} Each corporate account can turn its own off.`
            : `${REMINDERS_HINT} Only finance or the owner, working at every ${company.name} hotel, can change this.`
        }
        checked={save.isPending ? (save.variables ?? on) : on}
        disabled={!reminders.canSwitch || !online}
        busy={save.isPending}
        onChange={(next) => save.mutate(next)}
      />
    </section>
  )
}
