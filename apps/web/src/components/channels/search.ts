// What Rates & channels › Channels keeps in the address: the tab, the sync log's and Incoming's
// filters, and the page.
import type { ChannelEventResult, ChannelPushStatus } from '@vento/shared'

export type ChannelsSearch = {
  tab?: 'log' | 'incoming' | undefined
  status?: ChannelPushStatus | undefined
  result?: ChannelEventResult | undefined
  from?: string | undefined
  to?: string | undefined
  page?: number | undefined
}

export type OnChannelsSearch = (
  patch: Partial<ChannelsSearch>,
  options?: { push?: boolean },
) => void
