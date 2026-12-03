# Majlis messaging polish

Branch `feat/majlis-messaging-polish`, based on `origin/main` at `111eca4` (includes the design revamp).

Design and client interaction only. The backend, data, the 4-second polling and every server-side access check are unchanged. There is no schema change and no migration. No realtime, SSE, websockets or Redis.

## What changed

**Sending feels instant (within the existing polling)**
- Your message appears the moment you press Enter (clock icon), is delivered in order in the background (tick once the server has it), then is swapped for the server's copy under the same React key, so nothing flickers or re-animates.
- A failed send stays in the timeline, ringed, with the reason and **Retry · Edit · Discard**. Retry reuses the same client id, which the server already de-duplicates (`Message_sender_client_key`), so a retry can never post twice. After 20 s with no answer a send shows as failed. A late success still lands and turns it into a tick.
- The composer clears at once, so you can keep typing while earlier messages deliver.
- The tick means "the server has it". There are no read receipts, because the backend doesn't track them, so there is no double tick.

**Timeline**
- Bubbles show the time and delivery state in their corner. Consecutive messages are grouped. DMs drop names and avatars, as in any messenger. Each person gets a steady avatar colour, built from theme tokens.
- Only new arrivals animate in: messages present on first load, or loaded from "Earlier messages", don't.
- Smooth auto-scroll when you're at the bottom. A floating jump-to-latest button appears when you scroll up, with a count of new messages.
- Desktop: hover a bubble for quick react, reply and more. Touch: tap a bubble to show its actions, long-press for the menu.
- Day pills, a "New messages" divider, the pinned bar (tap it to open details) and a subtle tinted background.

**Conversation list**
- Search (title, last message, description) and filter chips: All, Unread (with a count), Spaces, Groups, Direct. These filter only what the server already listed for the member.
- Chat-style times (14:21, Yesterday, Tue, 3 Dec), an active-row accent bar and an unread pill.

**Composer**
- A rounded field whose send button wakes up when there's something to send. Uploads show the file name while in progress. A character counter appears near the 4,000 limit.
- Unsent drafts are kept per conversation and per thread (sessionStorage, this tab only).
- An empty DM or group offers one-tap openers ("As-salāmu ‘alaykum 👋").

**Threads**: the panel slides in, keeps the newest reply in view and uses the same outbox. On phones it has a back arrow.

**Times**: rendered in the reader's own timezone. The server renders UTC and the client switches after hydration, so there's no hydration mismatch.

## Not taken from the mockup

- The quick actions ("Send reminder", "Review submission"), the task system messages and "View progress" belong to the task and review area, which is out of scope.
- The online dot: there is no presence data.
- The double ticks: there are no read receipts.

## Preview

`/preview/majlis` (development only): `?screen=space|dm|list|empty|empty-group`, `&thread=1`, `&loading=1`, `&theme=light|dark`, and `&send=ok|hang|fail|demo` to show each delivery state (`demo`: first send succeeds, second fails, third stays sending).

Screenshots are in `screenshots/`, named `majlis-{screen}-{desktop|mobile}-{light|dark}.png`.

## Possible follow-up (not in this branch)

The conversation list is rendered on the server and refreshes when you navigate. Updating its previews and unread counts live would need either an extra poll or a shared client store.
