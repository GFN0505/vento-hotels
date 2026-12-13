// The two sample chats on the settings page (spec: flow 1), to read before turning it on: one that
// ends in a booking link, one handed to the team. Laid out as the inbox shows a chat.
import { sampleChats } from '@vento/shared'
import { Card } from '@/components/ui/card'
import { cn } from '@/lib/cn'

export function SampleChats({ hotelName }: { hotelName: string }) {
  return (
    <section aria-labelledby="sample-chats" className="flex flex-col gap-3">
      <div>
        <h2 id="sample-chats" className="text-md font-semibold">
          How it answers
        </h2>
        <p className="text-sm text-text-2">
          Two examples. Prices here are made up; the assistant quotes only live prices from your
          booking site.
        </p>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        {sampleChats(hotelName).map((chat) => (
          <Card key={chat.title} className="flex flex-col gap-3 p-4">
            <h3 className="text-sm font-semibold text-text-2">{chat.title}</h3>
            <ol className="flex flex-col gap-2">
              {chat.lines.map((line) =>
                line.from === 'system' ? (
                  <li key={line.text} className="self-center text-center text-xs text-text-3">
                    {line.text}
                  </li>
                ) : (
                  <li
                    key={line.text}
                    className={cn(
                      'max-w-[85%] rounded-lg px-3 py-2 text-sm',
                      line.from === 'guest'
                        ? 'self-start rounded-bl-sm bg-surface-2 text-text'
                        : 'self-end rounded-br-sm bg-pri-soft text-text',
                    )}
                  >
                    {line.from === 'assistant' ? (
                      <span className="mb-0.5 block text-xs font-medium text-pri-ink">
                        Assistant
                      </span>
                    ) : (
                      <span className="sr-only">Guest: </span>
                    )}
                    <span className="break-words">{line.text}</span>
                  </li>
                ),
              )}
            </ol>
          </Card>
        ))}
      </div>
    </section>
  )
}
