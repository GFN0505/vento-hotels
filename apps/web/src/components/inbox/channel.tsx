// The chat's channel (Stage 4 brick 7): a small label on each row and chat ("Instagram"), and the
// list's Channel filter (All · WhatsApp · Instagram). Words, not colour: both channels look alike
// apart from the label.
import type { ConversationChannel } from '@vento/shared'
import { useId } from 'react'
import { cn } from '@/lib/cn'

// Written out rather than imported from @vento/shared's labels: this sits in the inbox's first
// paint and the two words never change.
export const CHANNEL_NAMES: Record<ConversationChannel, string> = {
  whatsapp: 'WhatsApp',
  instagram: 'Instagram',
}

export function ChannelBadge({
  channel,
  className,
}: {
  channel: ConversationChannel
  className?: string
}) {
  return (
    <span
      className={cn(
        'inline-flex flex-none items-center rounded-full border border-border bg-surface-2 px-1.5 text-[11px] leading-4 font-semibold text-text-2',
        className,
      )}
    >
      {CHANNEL_NAMES[channel]}
    </span>
  )
}

export function ChannelFilter({
  value,
  onChange,
}: {
  value: ConversationChannel | undefined
  onChange: (next: ConversationChannel | undefined) => void
}) {
  const id = useId()
  return (
    <div className="flex flex-none items-center gap-2">
      <label htmlFor={id} className="text-sm font-medium text-text-2">
        Channel
      </label>
      <select
        id={id}
        value={value ?? 'all'}
        onChange={(event) => {
          const next = event.target.value
          onChange(next === 'whatsapp' || next === 'instagram' ? next : undefined)
        }}
        className="h-11 rounded-sm border border-input bg-surface px-2 text-base outline-none focus-visible:ring-2 focus-visible:ring-ring lg:h-8 lg:text-sm"
      >
        <option value="all">All</option>
        <option value="whatsapp">WhatsApp</option>
        <option value="instagram">Instagram</option>
      </select>
    </div>
  )
}
