// What Rates & channels › Channels keeps in the address: the tab, the sync log's filters and page.
import type { ChannelPushStatus } from '@vento/shared'

export type ChannelsSearch = {
  tab?: 'log' | undefined
  status?: ChannelPushStatus | undefined
  from?: string | undefined
  to?: string | undefined
  page?: number | undefined
}

export type OnChannelsSearch = (
  patch: Partial<ChannelsSearch>,
  options?: { push?: boolean },
) => void
