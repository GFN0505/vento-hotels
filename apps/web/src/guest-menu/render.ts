// The menu on guests' phones, drawn as HTML (Stage 3 brick 2b, spec: docs/specs/stage-3-qr-menu.md).
// Plain strings rather than React: the page is read-only and small, so a guest on a weak 3G phone
// downloads a few KB instead of the app's framework. Every value from the server is escaped.
import type { GuestMenu, GuestMenuItem } from '@vento/shared'

const escapeHtml = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c,
  )

type Group = GuestMenuItem['groups'][number]

const RULE_WORDS: Record<Group['rule'], string> = {
  one_required: 'choose one',
  one_optional: 'optional',
  any: 'add any',
}

export const EXCLUSIVE_NOTE = 'Prices exclude service charge and taxes'
export const INCLUSIVE_NOTE = 'Prices include service charge and taxes.'

function group(g: Group): string {
  const options = g.options
    .map(
      (o) =>
        `<span class="whitespace-nowrap">${escapeHtml(o.name)}${o.priceText ? ` <span class="num">${escapeHtml(o.priceText)}</span>` : ''}</span>`,
    )
    .join('<span aria-hidden="true"> · </span>')
  return `<p class="mt-1 text-[14px] leading-5 text-text-2"><span class="font-semibold text-text">${escapeHtml(g.name)}</span> <span class="text-text-3">(${RULE_WORDS[g.rule]})</span> ${options}</p>`
}

// A dish's photo beside its name (brick 2c): a fixed square, so nothing jumps while it loads, and
// loaded only as it scrolls near. Decorative: the dish's name is right beside it.
function photo(i: GuestMenuItem): string {
  if (!i.photo) return ''
  return `<img src="${escapeHtml(i.photo)}" alt="" width="80" height="80" loading="lazy" decoding="async" class="size-20 flex-none rounded-md bg-surface-2 object-cover">`
}

function item(i: GuestMenuItem): string {
  return `<li class="flex gap-3.5 py-3.5"><div class="min-w-0 grow">
<div class="flex items-baseline gap-3"><span class="text-[17px] leading-6 font-medium">${escapeHtml(i.name)}</span><span aria-hidden="true" class="min-w-6 grow -translate-y-1 border-b border-dotted border-border-strong"></span><span class="num text-[17px] leading-6 font-semibold whitespace-nowrap">${escapeHtml(i.priceText)}</span></div>
${i.groups.map(group).join('')}
</div>${photo(i)}</li>`
}

export function renderMenu(menu: GuestMenu): string {
  const header = `<header class="flex flex-col items-center gap-1 pt-12 pb-8 text-center">
<p class="text-[12px] leading-4 font-semibold tracking-[0.16em] text-text-2 uppercase">${escapeHtml(menu.hotel)}</p>
<h1 class="serif text-[34px] leading-tight font-medium tracking-[-0.01em] break-words">${escapeHtml(menu.outlet)}</h1>
<p class="flex items-center gap-3 text-[14px] text-text-3"><span aria-hidden="true" class="h-px w-8 bg-border-strong"></span>Menu<span aria-hidden="true" class="h-px w-8 bg-border-strong"></span></p>
${menu.pricesIncludeTaxes ? '' : `<p class="mt-3 rounded-full bg-am-bg px-3.5 py-1 text-[14px] font-medium text-am">${EXCLUSIVE_NOTE}</p>`}
</header>`
  if (menu.categories.length === 0) {
    return `${header}<section class="rounded-lg border border-border bg-surface px-5 py-8 text-center">
<h2 class="serif text-[22px] leading-7">The menu is being updated</h2>
<p class="mt-1 text-text-2">Ask your waiter what's on today.</p>
</section>`
  }
  const anchor = (index: number) => `c${index + 1}`
  const nav =
    menu.categories.length > 1
      ? `<nav aria-label="Categories" class="sticky top-0 z-10 -mx-4 border-b border-border bg-bg/95 backdrop-blur">
<ul class="flex gap-1 overflow-x-auto px-1 [scrollbar-width:none]">${menu.categories
          .map(
            (c, index) =>
              `<li class="flex-none"><a href="#${anchor(index)}" class="flex h-11 items-center rounded-full px-3 text-[15px] font-medium text-text-2 hover:text-text aria-[current=location]:bg-surface-3 aria-[current=location]:text-text">${escapeHtml(c.name)}</a></li>`,
          )
          .join('')}</ul></nav>`
      : ''
  const sections = menu.categories
    .map(
      (
        c,
        index,
      ) => `<section id="${anchor(index)}" aria-labelledby="${anchor(index)}-h" class="scroll-mt-14 pt-8">
<h2 id="${anchor(index)}-h" class="serif text-[24px] leading-8 font-medium">${escapeHtml(c.name)}</h2>
<ul class="mt-1 divide-y divide-border">${c.items.map(item).join('')}</ul>
</section>`,
    )
    .join('')
  const footer = `<footer class="mt-10 border-t border-border pt-5 text-center text-[14px] text-text-3">
${menu.pricesIncludeTaxes ? `<p>${INCLUSIVE_NOTE}</p>` : ''}
<p>Ready to order? Ask your waiter.</p>
</footer>`
  return `${header}${nav}${sections}${footer}`
}

// A link that's unknown, replaced or switched off: the same words whatever the reason.
export function renderMissing(): string {
  return `<section class="flex grow flex-col items-center justify-center gap-2 py-16 text-center">
<h1 class="serif text-[28px] leading-9 font-medium">This menu isn't available</h1>
<p class="max-w-[32ch] text-text-2">The link may be old. Ask your waiter for the menu, or scan the card on your table again.</p>
</section>`
}

export function renderFailed(): string {
  return `<section class="flex grow flex-col items-center justify-center gap-2 py-16 text-center">
<h1 class="serif text-[28px] leading-9 font-medium">Couldn't load the menu</h1>
<p class="max-w-[32ch] text-text-2">Check your connection, then try again.</p>
<button type="button" data-retry class="mt-3 inline-flex h-11 items-center rounded-full border border-border-strong bg-surface px-5 font-medium hover:bg-surface-2">Try again</button>
</section>`
}
