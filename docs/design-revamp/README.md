# Design revamp: one product, end to end

Branch `feat/design-revamp`, based on `main` at `033a79e`.

## Step 0: route and layout audit

**Layouts found before this branch**

| Layout | What it is |
| --- | --- |
| **AppShell** | `components/app/app-shell.tsx`: sidebar on desktop, top bar and bottom tabs on mobile, app tokens, light and dark |
| **Student top bar** | `components/student/student-topnav.tsx`, rendered through `ClassroomHeader` (student mode), on the dark Indigo classroom ground |
| **Classroom header** | `ClassroomHeader` (teacher mode): its own logo bar on the dark Indigo ground |
| **Ivory classroom** | `data-theme="sirah-classroom"` standalone page |
| **Legacy site** | `ga-page` / `ga-dashboard-*` marketing-site styles |
| **Admin workspace** | `SirahAdminShell` / `admin-indigo.css` |
| **Public site** | Marketing and auth pages |

**Signed-in routes: before → after**

| Route | Before | After |
| --- | --- | --- |
| `/today` | AppShell | AppShell (new opening) |
| `/classes`, `/classes/[sessionId]`, `/classes/tasks/[taskId]` | AppShell | AppShell |
| `/majlis`, `/majlis/[id]`, `/majlis/new-group` | AppShell | AppShell |
| `/members`, `/members/[userId]`, `/moderation` | AppShell | AppShell |
| `/review`, `/review/tasks/[taskId]` | AppShell | AppShell |
| `/sponsor`, `/sponsor/students/[id]`, `/sponsors` | AppShell | AppShell |
| `/account/profile` | AppShell | AppShell |
| `/dashboard` (account, course, payments and subscription) | **Student top bar** | AppShell |
| `/seerah/classroom` (classroom home, resources and notices, chronicle) | **Student top bar** | AppShell |
| `/seerah/classroom/[lessonId]` | **Student top bar** | AppShell |
| `/seerah/classroom/schedule` (live classes and recordings) | **Student top bar** | AppShell |
| `/seerah/classroom/notifications` (updates) | **Student top bar** | AppShell |
| `/seerah/classroom/messages` | **Student top bar** | AppShell |
| `/seerah/classroom/recordings/[id]` | **Student top bar** | AppShell |
| `/seerah/classroom/tasks/[id]` | **Student top bar** | AppShell |
| `/seerah/classroom/teaching` | **Classroom header** | AppShell |
| `/seerah/classroom/teaching/messages` | **Classroom header** | AppShell |
| `/seerah/classroom/teaching/progress` | **Classroom header** | AppShell |
| `/seerah/classroom/teaching/revenue` | **Classroom header** | AppShell |
| `/seerah/classroom/teaching/resources/[sessionId]` | **Ivory classroom** | AppShell |
| `/seerah/lms` | **Legacy site** | AppShell |
| `/preview/today`, `/preview/majlis`, `/preview/classwork`, `/preview/files` | AppShell | AppShell |
| `/preview/classroom` (new design preview) | none | AppShell |

**Result:** every student, teacher and sponsor page now renders in the AppShell. Nothing uses the old top bar or the classroom header, and both are removed.

**Still outside the AppShell (not in this pass)**

- **Admin workspace.** Routes: `/admin`, `/admin/payments`, `/admin/fee-waiver`, `/admin/free-warrior`, `/admin/sirah/login`, and `/admin/sirah/*` (overview, students, payments, payments by course, discount codes, custom link, scholarships, access, progress, messages, and classroom content, live and tasks). About 15k lines of admin UI on its own shell and theme. The staff nav in the AppShell links into several of these pages, so staff still cross into the admin look there. This needs its own pass; it was not rushed into this one.
- **Public site and auth.** Routes: `/`, `/about`, `/projects/gen-mumin`, `/policies/[slug]`, `/support-our-mission`, `/seerah` (and its register, scholarship, fee and settlement pages), `/login`, `/forgot-password`, `/reset-password`. These are the marketing site, not the app, and are intentionally unchanged.
- **Route handlers with no UI.** `/seerah/classroom/files/[materialId]`, `/seerah/classroom/teaching/files/[id]` and `/seerah/classroom/teaching/recordings/[id]`.

## What changed

**A. Unify**
- `ShellPage` and `loadShell()` (`components/app/shell-page.tsx`) put any route outside the `(app)` group into the AppShell. Each page runs its own gate and redirect first, then loads the shell.
- `AppProviders` (theme and faces) is shared by `(app)`, the classroom, `/dashboard` and `/seerah/lms`.
- The account menu in the shell covers profile, account and payments, theme, and sign out (the same `/api/logout` call). It replaces the old top bar's menu.
- Messages joins the student and teacher nav. The unread count the old bell showed now badges Updates.
- The dashboard's Overview, My course and Payments and subscription switch is now a set of section tabs in the page, with the same hash behaviour. My sessions and Admin Panel stay as links on the page.
- The classroom, dashboard, recording, teaching, task, progress and messages styles moved onto the app tokens. Shared modules get rules scoped to `[data-ui="app"]` only, so the admin workspace looks exactly as before.
- File tiles and the file viewer follow the app theme inside the shell. The admin content page opts into its previous island style explicitly.

**B. Elevate**
- Source Serif 4 (display, optical sizes) is paired with Source Sans 3 (UI and body). Noto Naskh Arabic stays for Arabic.
- Page titles use one editorial scale (about 52px on desktop). Section titles are serif, card titles are sans.
- The opening moment on Today, the classroom home, the classroom Live classes page (`/seerah/classroom/schedule`) and the account page is the same deep brand-hue hero panel.
- Gold is reserved for "live / join now". The brand teal is used for actions, and nothing else carries colour.
- One radius system: 12px cards and rows, 20px heroes and media, pill controls. One elevation, plus a lifted shadow for heroes.
- Recording cards: consistent 16:9 framing, a subtle bottom overlay, and a brand-ground fallback when there is no thumbnail.
- Removed the cues that read as childish: the patterned course banner with a moon, chunky illustrations, trophy and sparkle icons, and per-item nav subtitles. The nav subtitles are kept as tooltips and in the command menu.

**C. Motion**
- Content fades in on every navigation. Sections marked `data-stagger` rise in sequence. Skeletons match the final layout box for box, including the hero ground.
- Optimistic UI:
  - **Majlis send.** The message appears at once, marked as sending, and is reconciled by the existing poll. On failure it is withdrawn and the text goes back into the composer.
  - **Reactions.** A tap toggles at once with `useOptimistic`.
  - **Feedback threads.** Student replies and teacher feedback appear at once.
  - **Review states.** "Reviewed" and "Needs another try" show at once and roll back on error.
- Chat: smooth auto-scroll for arrivals (an instant jump when a conversation opens), and a quiet message-in animation in Majlis and classroom Messages.
- Micro-interactions: press states on buttons and tiles, hover lifts, a pending dot on the nav link you just clicked (`useLinkStatus`), and a soft open for the recording dialog.
- Everything non-essential respects `prefers-reduced-motion`.

## Schema, behaviour and permissions

- **No schema change.** No Prisma, migration or API route changes.
- **No permission change.** Every page keeps its gate, redirects and server actions exactly as they were. The shell is resolved after the gate and is presentation only. Nav entries are links, and each destination still checks access.
- **Extra reads, all read-only, on the moved pages:** the viewer lookup the AppShell pages already do (`resolveTodayViewer`), and the student's unread-updates count.
- **Heading levels.** On the classroom home and Live classes, the next session's title is now an `h2` under the page's `h1`.
- **Copy.** The dashboard greeting now matches Today ("As-salāmu ʿalaykum").
- **Tests.** One test changed: `scripts/test-teacher-revenue-access.ts` stubs the shell module, because it tests earnings access, not the frame.

## Review

- Design preview, with sample data, in development (or as Super Admin in production):
  - `/preview/classroom?page=home|updates|messages|account&theme=light|dark`
  - `/preview/today?as=student|teacher|super_admin`
  - `/preview/majlis`
  - `/preview/classwork`
- Screenshots are in `docs/design-revamp/screenshots/`, named `{page}-{desktop|mobile}-{light|dark}.png`. The `before-*` files show the same sample data on `main`.
