// The guest inbox's reply windows (Stage 4 bricks 6 and 7): WhatsApp free text for 24 hours, then
// only the template; Instagram free text for 24 hours, a person's reply to 7 days, then nothing.
import { describe, expect, it } from 'vitest'
import { chatWindow, chatWindowEnds, mediaLine } from './inbox.ts'

const now = new Date('2026-12-13T12:00:00Z')
const ago = (hours: number) => new Date(now.getTime() - hours * 60 * 60 * 1000)

describe('chatWindow', () => {
  it('lets WhatsApp reply freely for 24 hours, then only with the template', () => {
    expect(chatWindow('whatsapp', ago(23.9), now)).toBe('open')
    expect(chatWindow('whatsapp', ago(24), now)).toBe('template')
    expect(chatWindow('whatsapp', null, now)).toBe('template')
  })

  it('lets Instagram reply freely for 24 hours, as a person to 7 days, then not at all', () => {
    expect(chatWindow('instagram', ago(23.9), now)).toBe('open')
    expect(chatWindow('instagram', ago(24), now)).toBe('human_agent')
    expect(chatWindow('instagram', ago(7 * 24 - 0.1), now)).toBe('human_agent')
    expect(chatWindow('instagram', ago(7 * 24), now)).toBe('closed')
    expect(chatWindow('instagram', null, now)).toBe('closed')
  })

  it('says when the current window ends', () => {
    expect(chatWindowEnds('instagram', ago(30), now)?.toISOString()).toBe(
      new Date(ago(30).getTime() + 7 * 24 * 60 * 60 * 1000).toISOString(),
    )
    expect(chatWindowEnds('whatsapp', ago(2), now)?.toISOString()).toBe(
      new Date(ago(2).getTime() + 24 * 60 * 60 * 1000).toISOString(),
    )
  })
})

describe('mediaLine', () => {
  it('names the channel to open', () => {
    expect(mediaLine('image')).toBe('Sent a photo · open WhatsApp to see it')
    expect(mediaLine('story_mention', 'instagram')).toBe(
      'Mentioned you in their story · open Instagram to see it',
    )
  })
})
