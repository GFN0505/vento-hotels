# 0057: The booking site has its own look, and prices every night

- **Date:** 2026-12-25
- **Status:** accepted (owner approved the clickable design)

## Context
The booking site shared the app's tokens and system fonts and asked for dates before showing a price. It is the one page a hotel's guests judge the hotel by, on phones and often on weak networks.

## Decision
1. **Its own palette and type.** `book.css` is written by hand with the site's own colours (light and dark, AA contrast), Bricolage Grotesque for headings and Instrument Sans for text. Both are self-hosted (`font-src 'self'`), Latin only, and never hold back the words: the phone's font shows first.
2. **Still plain TypeScript, no framework.** The JavaScript budget goes from 12 to 15 KB (gzip) for the calendar. The CSS budget stays at 8 KB and the page now uses about 4.
3. **A price on every night.** `GET /api/book/:slug/calendar` answers a month: each night's lowest all-in price among rooms still free, for the shortest stay that can start that night, through the same quote, taxes and rooms-left code as See rooms, so the two can't disagree. It is a read with no locks; Confirm still checks everything again.
4. **Several photos per room type.** `booking_site_room_types.photos` holds up to six names in order. The single `photo` column is copied into it, no longer used, and dropped in a later migration so a rollback keeps working (after one, a site shows the single photo it had before this change).

## Consequences
- The site no longer follows changes to the app's design tokens; its colours live in one place, at the top of `book.css`.
- Guests are counted per room, as before: the page says "2 rooms · 2 adults in each".
- Demo photos are public domain. Photos needing credit, or belonging to a person, don't go in the repo.
