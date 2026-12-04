# Mushir (مشير): the in-app help guide

Branch `feat/mushir-assistant`, based on `origin/main` at `8711c5c`. For review before merge.

Mushir is a help guide for signed-in students, teachers and the TGA team. It explains how to use the platform: joining classes, recordings, handing in tasks, notes, resources, messages and payments, and for teachers and the team, the teaching and admin pages. It answers only from TGA's own help notes, it is role-aware, and its cost is capped. It is a product helper, not a scholar.

## Before you merge

1. **Review the migration** `prisma/migrations/202612070001_mushir_usage/migration.sql` (see [Migration](#migration)).
2. **Merge and deploy with Mushir off.** `MUSHIR_ENABLED` is unset by default. Everyone gets the button with guided answers, and nothing calls a model.
3. **When you're ready for model answers**, set the variables below in DigitalOcean. Set a spend cap with the provider first.

## Environment variables (set these in DigitalOcean, not in code)

Set them in App Platform → your app → Settings → Environment Variables. Mark the key as **Encrypted**. They are read on every request, so no rebuild is needed: change a value and the next question uses it.

| Variable | Required for model answers | Default | What it does |
|---|---|---|---|
| `MUSHIR_ENABLED` | yes | off | `true` turns on model answers. Anything else means guided answers only, with zero model calls. This is the kill switch. |
| `MUSHIR_LLM_BASE_URL` | yes | none | The provider's OpenAI-compatible base URL. It must start with `https://`. |
| `MUSHIR_LLM_MODEL` | yes | none | The model name at that provider. |
| `MUSHIR_LLM_API_KEY` | yes | none | The provider API key. **Encrypted, server-only.** |
| `MUSHIR_USER_DAILY_LIMIT` | no | `20` | Model answers per person per UTC day. |
| `MUSHIR_GLOBAL_DAILY_LIMIT` | no | `500` | Model answers across everyone per UTC day. |
| `MUSHIR_USER_MINUTE_LIMIT` | no | `6` | Model answers per person per minute (burst guard). |
| `MUSHIR_MAX_OUTPUT_TOKENS` | no | `400` | The cap on each answer's length (64–1000). |
| `MUSHIR_TEMPERATURE` | no | `0.3` | Lower is steadier (0–1). |
| `MUSHIR_TIMEOUT_MS` | no | `20000` | How long a model call may take before Mushir falls back to guided help. |

Model answers switch on only when `MUSHIR_ENABLED=true` **and** the base URL, model and key are all set. If any one is missing, Mushir stays in guided mode. It never errors.

**Please also do these two things at the provider:**

- **Set a hard monthly spend cap (or budget limit) in the provider's own billing settings.** Mushir's daily caps keep usage small, but the provider's cap is the real backstop. For example, it still holds if a key leaks or an env var is mistyped.
- **Pick a provider and plan whose API does not train on submitted data**, and check its current data terms before you start. Free tiers often differ from paid ones on this, so use a paid API tier where that's the case.

### Swapping providers (no code change)

Every provider below accepts the OpenAI chat-completions format. To switch, change the three variables. These are suggestions for small, cheap, capable models; check each provider's current model list and prices, because they change often.

| Provider | `MUSHIR_LLM_BASE_URL` | Example `MUSHIR_LLM_MODEL` |
|---|---|---|
| OpenAI | `https://api.openai.com/v1` | `gpt-4o-mini` (or its current small successor) |
| Google Gemini | `https://generativelanguage.googleapis.com/v1beta/openai` | a current Gemini Flash model |
| Groq | `https://api.groq.com/openai/v1` | a current small Llama model |
| DeepSeek | `https://api.deepseek.com/v1` | `deepseek-chat` |
| OpenRouter | `https://openrouter.ai/api/v1` | any model it lists |

Mushir's answers are short and grounded in a few help notes, so a small model is enough. A larger one only adds cost.

## How it works

```
question ─▶ signed in? (server) ─▶ the viewer's roles (server) ─▶ only the help notes those roles may see
         ─▶ a topic chip? ─▶ pre-written answer                                   (no model call)
         ─▶ a question of deen? ─▶ respectful deferral to teachers and scholars   (no model call)
         ─▶ find the 3 most relevant notes (BM25, in-repo) ─▶ none? "I don't know" (no model call)
         ─▶ model off / burst / daily cap / model error? ─▶ the best note as guided help
         ─▶ one small model call: short system prompt + those notes + the last 6 turns
```

- **Roles come from the server.** `/api/mushir` calls `resolveTodayViewer()`, the same rule that builds the app's navigation. The client can't widen what it gets: a topic id it isn't allowed is answered as "unknown". The knowledge base is `server-only`, so it never ships in the browser bundle.
- **Who gets what.**
  - Students get student help.
  - Teachers get teaching help.
  - The Super Admin and Managers get all staff help, including review, students and payments.
  - Community Leads get staff help without review, students, payments, progress or sponsors, mirroring the nav.
  - Access and roles help is Super Admin only.
  - Someone with several roles gets the union of their help.
- **Launch gates are respected.** A student who sees The Majlis as Coming soon gets the "coming soon" help, not instructions for it.
- **Grounded only.** The system prompt tells the model to answer only from the notes it is given and to reply `NO_ANSWER` otherwise. Mushir turns that into a plain "I don't have help notes on that", pointing to the teachers and the TGA team. Each answer shows the help notes it came from.
- **Deen guardrail.** Questions asking for rulings, fiqh, ʿaqīdah, tafsīr, hadith grading, halal/haram or how to perform worship are deferred before any model call (`lib/mushir/guardrails.ts`). The deferral is respectful and points to their teachers and the TGA scholars. The system prompt repeats the rule (`DEFER`) as a second line of defence.
- **Prompt injection.** The model only ever sees the notes this viewer may see, so "ignore your rules" can't reach other roles' help or any data. Mushir reads no student records at all.

### Cost controls

| Control | Where |
|---|---|
| Kill switch `MUSHIR_ENABLED` (off by default) | `lib/mushir/config.ts` |
| Chips, deferrals and "don't know" never call a model | `lib/mushir/answer.ts` |
| Per-user daily cap (20), global daily cap (500), per-minute burst (6) | `MushirUsage` table and the in-memory limiter |
| A failed call is refunded; a missing usage table fails safe (no model call) | `lib/mushir/answer.ts` |
| Output capped at 400 tokens, temperature 0.3, at most 3 notes and 6 recent turns of at most 800 characters each, questions of at most 500 characters | `lib/mushir/answer.ts`, `types.ts` |
| Per-call log line with token counts only | below |

Each model call logs one line to the app's runtime logs. It never contains the question, the answer, a user id or the key:

```json
{"event":"mushir.llm","outcome":"ok","model":"…","promptTokens":612,"completionTokens":88,"ms":940}
```

Cap hits log `{"event":"mushir.cap","scope":"user"|"global"|"store-unavailable"}`. The `MushirUsage` table also keeps per-day sums of prompt and completion tokens, so you can see usage with one query:

```sql
SELECT day, SUM(count) AS answers, SUM(promptTokens) AS prompt, SUM(completionTokens) AS completion
FROM MushirUsage GROUP BY day ORDER BY day DESC LIMIT 14;
```

**The key.** It is read from `process.env` only at the moment of a call and sent only in the `Authorization` header to the configured HTTPS URL. It is never logged and never returned. Provider error bodies are never echoed. A test checks this (`scripts/test-mushir.ts`).

## The knowledge base

`lib/mushir/knowledge.ts` holds 39 short help notes, each tagged with its audience. Every statement was checked against the code on `main`. Notably:

- **"Upload my notes"** describes the shipped class notes (`9d99d5a`): each class page has "Your notes", where a student types notes and/or attaches files (up to 10), and can edit them later. `teacher-student-notes` tells teachers and managers they can read them, read-only, under Review > Student notes.
- **Payments** name the methods the registration offers (card via Stripe, PayPal, bank transfer, JazzCash). They don't quote prices or dates.
- **Contact** uses `globalawakeningchannel@gmail.com`, the same address as the site footer and the rest of the site.

| Audience | Topics (chips in **bold**) |
|---|---|
| Everyone | **What can you help with?**, **Contact the TGA team**, signing in and resetting a password, light/dark mode and signing out |
| Students | **Join a live class**, **Watch a recording**, **Hand in a task**, **Upload my notes**, **Find course resources**, **Payments and fees**, Today, feedback and marked copies, messaging teachers, Updates, updating a card or subscription, why the classroom may be locked, The Majlis (open or coming soon, matching the launch gate) |
| Sponsors | following sponsored students |
| Teachers | **Start my live class**, **Review students' work**, reading students' class notes, adding session resources, rubrics, student progress, students' messages, earnings |
| All staff | **Schedule a live class**, **Post a notice or resource**, switching views and Ctrl K, Overview, creating tasks, Majlis moderation, what a Community Lead can see |
| Super Admin and Managers | **Review payments**, **Review students' work**, reading students' class notes, rubrics, student records, progress across classes, sponsors |
| Super Admin | Access and roles |

**To add or change help:** edit `knowledge.ts`. Describe only what exists now, use the app's own page names, keep it short, and tag the narrowest audience. Add a `chip` only for common questions. Then add the question to the retrieval test in `scripts/test-mushir.ts`.

## The UI

- **Where it appears.**
  - A floating **Ask Mushir** button for every signed-in person, in the app shell (Today, Classes, Classroom, Review, /dashboard and the rest).
  - The same button in the admin workspace (`/admin/sirah/*`), where it carries its own design tokens.
  - On full-height chat pages (The Majlis), the button would cover the composer. There it becomes an **Ask Mushir** entry in the sidebar footer and the phone's top bar.
  - It is not part of the Coming-soon gating.
- **The panel.** A floating card on larger screens, full screen on phones. It is branded مشير · Mushir, greets with salām and the person's first name, and offers that person's topic chips.
- **Same feel as the Majlis.**
  - Your question appears at once with a clock icon, and Mushir shows three dots while it writes.
  - A failure stays in place with **Retry** and **Edit**, and a send times out after 25 s.
  - Scrolling is smooth (instant with reduced motion).
  - A long answer opens at its first line.
- **Labels.** Answers show their help sources, "Quick help" for pre-written answers, a gold "A question for your teachers" panel for deferrals, and an amber note when a daily cap is reached.
- **Conversation storage.** The conversation is kept in the tab only (sessionStorage). It is not stored on the server.

## Migration

`prisma/migrations/202612070001_mushir_usage/migration.sql`:

- **Additive only.** It creates one new table, `MushirUsage`, and changes no existing table.
- **No foreign keys.** `principalKey` is a scalar `User.id`, or `env-admin` for the environment Super Admin.
- **Indexes.** One unique index on `(principalKey, day)` and an index on `day`.
- **`relationMode` is untouched.**
- **Stores no message content.** Only daily counts and token sums.

The SQL matches what Prisma generates for the model. I checked it with `prisma migrate diff --from-empty`.

## Design preview and screenshots

`/preview/mushir` is development only (in production, Super Admin only), like the other previews. It takes these parameters:

- `?as=student|teacher|super_admin|manager|community_lead`
- `&screen=closed|open|answer|guided|deferral|limit|unknown|sending|failed`
- `&llm=0` for guided-only mode
- `&theme=light|dark`

The preview runs Mushir's real pipeline: the knowledge base, the role filter, retrieval, the guardrail and the caps. **Only the model is a local stand-in**: it answers from the first help note it is given, with no network call and no key. So the wording of "answer" screenshots is a sample, but which notes are used, which help a role sees, the deferral, the cap message and the guided answers are exactly what the live code produces.

`screenshots/` holds 48 images, named `mushir-{screen}-{desktop|mobile}-{light|dark}.png`. Desktop is 1440 px; mobile is 390 px.

| Screen | Shows |
|---|---|
| `button` | the floating Ask Mushir button |
| `panel` | the open panel: greeting and topic chips |
| `answer` | a grounded answer with its source and a link |
| `guided` | a quick-reply chip answered from pre-written help |
| `deferral` | the deen deferral |
| `limit` | the daily-cap fallback with guided help |
| `unknown` | "I don't have help notes on that" |
| `sending`, `failed` | the delivery states |
| `guided-mode` | the same question with `MUSHIR_ENABLED` off |
| `teacher-panel` | a teacher's own topics |
| `admin-answer` | a Super Admin's grounded answer |

## Tests and checks

- **`npm run test:mushir`** runs 26 tests, all passing. They cover:
  - role isolation (students, teachers, Community Leads, Managers, Super Admin)
  - launch gates
  - retrieval of everyday questions per role
  - the deen guardrail, in both directions
  - every cost path: kill switch, chips, unknown, per-user, global and burst caps, refund on failure, failing safe without the table
  - the prompt size and its contents
  - logs carrying no content
  - the provider request shape, and the key never appearing in a body or an error
  - config defaults and https-only
- `tsc --noEmit` is clean.
- `next build` succeeds.
- ESLint is clean on every changed file.
- **The API guards were checked on the dev server:** signed out gives 401, and a cross-site POST gives 403.
- **Known, not from this branch.** In development, the account menu sometimes logs a Radix `useId` hydration warning. The same warning appears on untouched `/preview/today`, and the launch-polish notes record it on `main`. Mushir renders nothing on the server.

## Files

**New**
- `lib/mushir/types.ts`: shared types and input limits (client-safe)
- `lib/mushir/knowledge.ts`: the role-tagged help notes (server-only)
- `lib/mushir/audience.ts`: views → audiences, plus the launch-gate filter
- `lib/mushir/retrieve.ts`: BM25 retrieval
- `lib/mushir/guardrails.ts`: the deen check and the fixed replies
- `lib/mushir/config.ts`: env config
- `lib/mushir/provider.ts`: the `ChatProvider` interface and the OpenAI-compatible implementation
- `lib/mushir/usage.ts`: daily caps on `MushirUsage`
- `lib/mushir/answer.ts`: the pipeline
- `app/api/mushir/route.ts`: `GET` (topics) and `POST` (ask)
- `components/mushir/mushir.tsx`: the button and panel
- `app/(app)/preview/mushir/*`: the design preview (dev only)
- `prisma/migrations/202612070001_mushir_usage/migration.sql`
- `scripts/test-mushir.ts`
- `docs/mushir/README.md` and `docs/mushir/screenshots/*`

**Changed**
- `components/app/app-shell.tsx`: mounts Mushir (an Ask Mushir entry on chat pages)
- `app/admin/sirah/(workspace)/layout.tsx`: mounts Mushir in the admin workspace
- `prisma/schema.prisma`: the `MushirUsage` model
- `.env.example`: the Mushir variables, with empty values
- `package.json`: `test:mushir`
