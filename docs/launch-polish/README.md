# Student launch polish

Branch `feat/student-launch-polish`, based on `origin/main` at `bccc8bc`. For review before merge.

## Stopped: personal notes per recorded class

**Not built, by design.** A per-class upload of a student's own notes, separate from the task hand-in, does not exist on `main`.
It was added in `ed99cad` ("Add private student lesson notes and review") and removed in `66d82b5` (the revert of the merge).
That version also added a `StudentLessonNote` table with foreign keys, which this pass does not allow.
The class page leaves it out rather than faking it. To bring it back you would need one of these:

- an additive migration (a new table, no FKs), plus the upload route and review screen, or
- a decision to treat a "notes" task type (`LmsTask.type = "notes"`, which already exists) as the notes upload for each class.

## A. Theme and readability

- **Palette ("Ivory and jade"), `styles/app-theme.css`.** Light theme: near-white surfaces, deep ink type and one jade brand hue (182). Gold now appears only as "live / join" and a thin top rule on the hero panels.
- **The hero panel** used to be a heavy deep-teal block. It is now a quiet ivory panel in light and a lifted charcoal panel in dark, with a gold top rule. In dark mode the background, cards and borders are neutral charcoal; the teal tint is gone.
- **New tokens.** `--hero-rule`, `--hero-tint` and `--gold-line`. White-overlay literals in the classroom and dashboard modules that assumed a dark hero now use these tokens. The play button on the classroom player used to vanish on a light hero; it is now on `--primary`.
- **Light is the default theme.** A saved choice still wins, and dark and System are still in the account menu.
- **Distinctive without heavy colour.** That comes from the existing Source Serif / Source Sans pairing, generous space, and a sparing eight-point-star motif. The motif is used three times: hero line art, the class-card fallback and the Coming-soon ornament.
- **Contrast.** Two checks:
  - Every token text/background pair was checked with a WCAG script, in both themes. All pairs are at least 4.5:1. The lowest is gold on gold-soft at 4.99:1. The one failure on `main` (brand text on the hero, 1.92:1) now measures 6.51:1.
  - The rendered pages were checked with axe `color-contrast`, in light and dark. There are 0 violations. Axe could not judge some items itself: text over the hero's decorative layer and over thumbnails. That text uses the hero tokens, which measure 7.2:1 or better.

## B. A focused student experience

- **The flag.** `lib/app/launch-flags.ts` holds it. `NEXT_PUBLIC_TGA_OPEN_FEATURES` is empty by default, which gates The Majlis, Members and the sponsor area for anyone whose only views are student and/or sponsor. To open features, set it to `majlis,members,sponsor` or `all`. It is read at build time, so redeploy after changing it.
- **Staff and teachers are not affected,** including when they view as a student. The design previews still render the real features.
- **Nav.** Gated items move into a separate "Coming soon" group with a "Soon" tag. They are never a mobile tab, never carry a badge, and the Majlis unread poll does not run for gated viewers.
- **Pages.** These routes render a Coming-soon panel instead: `/majlis`, `/majlis/[id]`, `/members`, `/members/[userId]`, `/sponsor`, `/sponsor/students/[id]`, `/account/profile` (the Majlis profile), and the sponsor view on `/today`. The Majlis profile link in the account menu and the Majlis profile and Members links on `/dashboard` are hidden.
- **The gate is presentation only.** It changes no permission, API route or server check, and deletes nothing.
- **Please confirm one thing.** People who hold only a sponsor role will see Coming soon on their sponsor dashboard. If any real sponsors use it today, set `NEXT_PUBLIC_TGA_OPEN_FEATURES=sponsor`.
- **Copy.**
  - "You're all caught up" on `/dashboard` is now "No class is scheduled right now", followed by "Your next class will appear here as soon as it is booked, with a link to join."
  - The other "caught up" variants now name the actual state, for example "No unread updates" and "Nothing is waiting to be reviewed".
  - "Nothing to hand in today. Enjoy the reading." is now "No task is due today. Your next task will appear here."
  - The classroom intro no longer promises "notes", because student notes do not exist yet.
  - The student nav entry "Live Classes" is now "Classes" and comes second, after Today.

## C. Class cards and the class detail page

- **`/classes`** ("Your classes").
  - Each past class is a single card that links to its class page.
  - The card shows a 16:9 thumbnail. Without a video thumbnail it shows an ivory panel with the star ornament and the week.
  - Under the thumbnail: the title, the date, and the recording, task and resources states.
- **`/classes/[sessionId]`** no longer uses a tab strip. The page has three parts:
  - **The class's main moment.** Before the class: the live-session panel with Join and Add to calendar. After it: the recording player.
  - **"Class content".** One list with an icon, a state and one action per row:
    - the live session
    - the recording (Watch / Watched)
    - each resource, opening in the in-app viewer
    - the task, with the student's hand-in state, linking to the existing task page where work is uploaded
    - the class discussion, only when the Majlis is open to that viewer
  - **"Your progress".** A short panel: joined, watched and handed in.
- **Old links still work.** `?tab=task` still shows the task panel inline and `?tab=discussion` the discussion. The other tab values fall back to the full page.

## Schema, behaviour and access

- **There is no migration.** No Prisma schema, migration or API route changes.
- **Access is unchanged.** Every page keeps its gate, redirect and server checks. The Coming-soon return happens after the existing sign-in check and before any feature data is read.
- **Tests.**
  - New: `npm run test:launch-flags` (4 tests).
  - Unchanged and passing: `test:lms-ui` (40), `test:dashboard-lms-card` (3), and `scripts/test-sirah-classroom.ts` (15).
  - `tsc` is clean and `next build` succeeds.
  - Lint is clean on every changed file. The repo-wide lint still has 5 errors, all in the vendored `public/pdf.worker.min.mjs`, which was already there.
- **Already on `main`, not caused by this branch.** In development the account menu has a Radix `useId` hydration warning on `/preview/classwork?screen=classes&view=recordings`. It reproduces with identical ids on untouched `main`.

## Screenshots

All are in `screenshots/`, named `{screen}-{desktop|mobile}-{light|dark}.png`. Desktop shots are full page; mobile shots are the phone viewport (390 px).

- **Before (on `main`):** `before-today-*`, `before-classroom-*`, `before-classes-*` and `before-session-*`.
- **After:**
  - `today-student-*`: the focused student home and nav, with the Coming-soon group
  - `classroom-home-*`
  - `classes-cards-*` and `classes-upcoming-*`
  - `class-detail-past-*`, `class-detail-past-list-mobile-*` and `class-detail-upcoming-*`
  - `coming-soon-majlis-*`

Design previews in development:

- `/preview/today?as=student&only=1`: a student-only viewer, so the gates apply
- `/preview/classwork?screen=classes&view=recordings`
- `/preview/classwork?screen=session&kind=past|upcoming[&community=1]`
- `/preview/classwork?screen=soon&feature=majlis|members|sponsor`
