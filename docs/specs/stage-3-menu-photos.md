# Menu photos (dish photos on the guests' menu)

- **Status:** built (Stage 3 brick 2c)
- **Stage:** 3
- **Module:** Restaurant & Bar POS
- **Walkthroughs:** `waiter-dinner-service.md` (step 0: guests at table 4 scan the card and see the dishes)
- **Screens:** none in the designs. The photo block in the item panel follows the booking site's photo picker; the guest's page shows a small square beside the dish. Recorded in `docs/design/CHANGES.md`; ui-designer to check. Screen inventory: "Menu" (item panel), "Guest menu".
- **Decisions:** owner, 8 Dec 2026 ("Yes both": a photo per item, shown on the QR menu). Storage as the booking site's photos (Stage 4 brick 1, decision 0016 for the bucket).

## Problem
A guest reading the QR menu (brick 2b) on their phone sees names and prices only. Most dishes are Nigerian favourites the guest knows, but a visitor deciding between Asun and Suya platter, or a guest wondering how big the grilled tilapia is, orders faster with a photo. The tablets don't need photos: waiters know the menu, and pictures would slow the screen and the offline download.

## Persona and job
Femi Adeyemi, F&B manager at Kora Victoria Island: adds a phone photo to the dishes worth showing, on Restaurant & bar › Menu. Then a guest at a table on weak 3G: sees the photo beside the dish without waiting for it.

## Success looks like
- Femi adds a photo to a dish in under 30 seconds: open the item, Add photo, pick, done.
- A guest's menu with ten photos stays quick on weak 3G: photos are at most 800px and usually under 150 KB, loaded only as the guest scrolls to them, and the text never waits for them.
- A dish without a photo looks as it did before.

## User flow
1. Femi opens **Restaurant & bar › Menu** and taps **Suya platter**. The item panel has **Photo (optional)** under the name: an empty square and **Add photo**.
2. He picks a photo from his phone or computer. It's resized on the device (at most 800px on its long side, JPEG, no location data) and uploaded at once: "Photo saved. Guests see it on the menu."
3. The square shows the photo, with **Change** and **Remove**.
4. A guest scanning Calabash's card sees the photo to the right of Suya platter within a minute (the menu's cache).

## Acceptance criteria

### Main path
- Given an existing, live item, then the panel shows its photo (or an empty square) with **Add photo**, or **Change** and **Remove** when it has one. A new item says "Save the item first, then add its photo." An archived item shows its photo with no buttons.
- Given a picked file, then the browser refuses anything it can't read as an image ("Pick a photo (JPEG, PNG or WebP)."), draws it at most 800px on its long side as JPEG and uploads it at once; the item's form isn't touched (unsaved changes stay unsaved).
- Given an upload, then the server checks the file by its own bytes (JPEG, PNG or WebP only, never its name or declared type), at most 1 MB and at most 800 pixels on its long side (a file whose size can't be read, such as some WebP files, is refused too); anything else, or data that isn't base64, is refused: "Use a JPEG, PNG or WebP photo, at most 800 pixels across and 1 MB." Nothing is stored for a refused file.
- Given an accepted photo, then it's stored under a random public name (12 random bytes, base64url, and the extension; never an id) and becomes the item's photo. **Change** stores a new one and points the item at it. **Change** and **Remove** delete the old photo's row in the same transaction and its file straight after (best effort: a file that can't be deleted is logged and is only a stray file, as its address already answers 404).
- Given the guests' menu (`/m/<slug>`), then each item carries `photo` (its address, or nothing). The page draws an 80px square to the right of the dish, `loading="lazy"`, with its width and height set so nothing moves when it arrives; the photo is decorative (the dish's name is beside it). A dish without a photo is drawn exactly as before.
- Given the POS tablet's menu (`pos.menu`, kept offline), then it never carries the photo: the order screen, kitchen display and bills show no photos.

### Organization isolation
- The item is found by the organization from the session and the hotel in access; another group gets "not found" with Kora's ids and no file is written (tested). The photo's address holds no ids.

### Property scoping
- Add, Change and Remove hold the hotel and lock the item like every item change; an F&B manager limited to another hotel can't (tested).

### Permissions, limits and approvals
- `pos.setup` (F&B manager, GM, owner, group admin), a personal sign-in and a connection (the buttons are disabled offline with "Needs a connection"), behind `restaurant_pos`. No limits or approvals. Refusal as for every menu change: "Only the F&B manager or the GM sets up outlets and the menu. Ask your GM."
- Reading a photo needs nothing: its random name is the key, as for the guest's menu itself.

### Audit events
- `pos_item.photo_changed` with the item's name and the photo's public name before and after (`{ name, photo }`; `photo` is null when there was none or it was removed), the hotel, its business date, the person and the device. Remove on an item with no photo records nothing.

### Leakage exceptions
- None.

### Offline behaviour
- Add, Change and Remove need a connection. The guest's page loads photos only online, like the menu. The tablets never download photos.

### Business date
- Not relevant; audit events carry the hotel's business date.

### Tax lines, foreign currency, availability locking
- Not relevant.

### Empty, error and edge cases
- Storage not configured: "Uploads aren't set up on this server yet." (the existing `STORAGE_OFF` words).
- A photo's address answers only while a live (unarchived) item uses it and that item is sold at an outlet whose guest menu is on, in a group with `restaurant_pos`. A removed or replaced photo, an archived dish's photo (until it's restored), a photo of a dish sold only where the guest menu is off, a file missing in storage, or an unknown or malformed name: 404, cached five minutes.
- Too many photo reads from one network address: 1,200 a minute (a full restaurant on one Wi-Fi address loads a dozen photos each), then 429 "Too many tries. Wait a minute, then try again."
- An item archived and restored keeps its photo.

## Behind the scenes
- **Tables:** migration 0055 adds `pos_items.photo` (a public name, or null) and `pos_item_photos` (organization, hotel, public name unique, storage key, content type), as `booking_site_photos`.
- **Upload:** `pos.setItemPhoto` (base64 checked as base64, at most 1 MB decoded; its type is read from its bytes, so the request carries none; its own body limit in `app.ts`, about 1.5 MB, refused with 413 "Photos can be up to 1 MB.") and `pos.removeItemPhoto`, in `apps/api/src/pos/menu-photos.ts`. The file is written to `pos-menu/<organization>/<hotel>/<name>` before the transaction and taken away again if the save fails (another group's or hotel's item, an archived item).
- **Read:** `GET /api/guest-menu/photos/:name` (`apps/api/src/pos/guest-menu-http.ts`), no session: the bytes with their stored type, `Cache-Control: public, max-age=3600` (a removed photo leaves caches within the hour), `X-Content-Type-Options: nosniff`, `X-Robots-Tag: noindex`. The guest page's Content-Security-Policy already allows images from its own origin.
- **The guest's page** stays within its budgets (`guestMenuJsKb`, `guestMenuCssKb`): one more string and a few utility classes.
- **Folio postings, ledger, night audit, jobs, notifications:** none.

## UI copy
"Photo (optional)"; "Shown on the menu on guests' phones only, not on the tablets."; "Save the item first, then add its photo."; "Add photo", "Change", "Remove"; toasts "Photo saved. Guests see it on the menu.", "Photo removed"; "Pick a photo (JPEG, PNG or WebP)."; "Use a JPEG, PNG or WebP photo, at most 800 pixels across and 1 MB."

## Demo seed
With storage (as the booking site's photos), Grilled tilapia, Jollof rice with chicken and Goat meat pepper soup at Kora Victoria Island get a drawn stand-in photo (a dish on a plate), audited as Femi. Suya platter has none, for the try-it step. A database seeded before this brick gets no photos (the seed runs once).

## Tests
`apps/api/src/pos/menu-photos.test.ts` (add, audited, on the guest's menu and served with its headers, not in the tablet's menu; replace and remove delete the old photo, whose address answers 404; remove audited once; an archived dish's photo and one sold only where the guest menu is off answer 404; not an image, an unreadable WebP, not base64, too many pixels, too big or over the body limit refused with nothing stored; a waiter, an F&B manager at another hotel and another group refused, for remove too; unknown or malformed names 404 cached five minutes); `render.test.ts` (a dish's photo is lazy and sized, nothing for a dish without one); e2e `menu-photos.spec.ts` (add a photo on the menu page, see it on the guest's page, remove it; phone); the accessibility scan's menu and guest menu lines cover the panel and the photo.

## Out of scope
More than one photo per item, cropping on the device, descriptions and allergens, photos on the tablets, the kitchen display or bills, and photo libraries shared between items.

## Open questions
None.
