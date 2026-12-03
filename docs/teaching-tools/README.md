# Teaching tools: custom rubrics and marked-copy export

Branch `feat/teaching-tools`, based on `main` at `111eca4` (design revamp included).
These are the two teaching and review tools that Phase 3 deferred.

## Migration

**None.** No schema change and no `migration.sql`. Everything uses columns that Phase 3 already shipped:

- `RubricTemplate` (scope `GLOBAL` = the shared library) and `RubricScore.rubricTemplateId`.
- `LmsTask.rubricTemplateId`: nullable, indexed, no foreign key. Null means the built-in default.

## Part A: custom rubric editor

- **Library and editor** at `/review/rubrics`, inside the AppShell (staff and class teachers). It is linked from the Review queue header.
  - Each level has a short name and a professional descriptor. Emoji are optional and the editor offers none.
  - A rubric has 2 to 5 levels, lowest first, with a live preview of the scoring control.
  - Edit, Duplicate and Remove (archive) are available.
- **Permissions** (server side, `lib/classwork/rubrics.ts`):
  - Any reviewer can create a rubric.
  - Only the author or staff can edit or archive it.
  - Staff can choose a rubric for any task.
  - A teacher can choose a rubric only for a class they host. A standalone recording task is shared across cohorts, so only staff can set its rubric.
- **Choosing a rubric for a task:** use the review workspace's "Rubric for this task" control, or the admin task form (create and edit).
- **Fallback:** chosen template → TASK-scoped template → built-in default. A library template is never used implicitly. Before this branch, `rubricFor` fell back to the newest GLOBAL template, so saving one would have changed every unassigned task.
- **Score integrity:**
  - Every score records its template.
  - If a task's rubric changes, earlier scores stop counting as current: the reviewer sees "scored on a different rubric" and the roster score clears.
  - Students and sponsors see the scale the score was actually given on.
  - Once a template has scores, its number of levels is locked. The wording can still change.

## Part B: Download marked copy

- `GET /api/classwork/files/{id}/marked`. `canViewSubmission` runs before any file is read.
- The marks come from `loadSubmission` for that viewer, so a student's copy contains only released marks.
- **Sources:**
  - A PDF is used as it is.
  - An Office file uses its converted preview PDF.
  - An image becomes a one-page PDF, with EXIF orientation applied the way the browser shows it.
  - Anything else gets a clear 422 response, and files over 50 MB get 413.
- **Rendering** (`lib/files/annotated-pdf.ts`, using pdf-lib): it draws the pins (numbered as on screen), highlight boxes and pen strokes, then appends a "Marked copy" page listing every pin's comment. It maps the page's CropBox and /Rotate, and a test checks this against pdf.js, the viewer's own engine.
- **Original file:** it is only read and never modified. The copy is built in memory on every request and nothing is stored.
- **Buttons:**
  - Review workspace: "Download marked copy". It fetches the copy first, so an error shows as a toast instead of saving an error file.
  - Student task panel: a link on any file that has released marks.
- **New dependency:** `@pdf-lib/fontkit` (MIT). It embeds the app's local Montserrat so transliteration such as "Mā shāʾ Allāh" renders correctly. Helvetica is the fallback, with accents reduced to plain letters.

## Tests

`npm run test:teaching-tools` (15 tests). Existing suites still pass: `test:classwork`, `test:majlis` and `test:file-preview`.

## Screenshots

`screenshots/`: light and dark, desktop and mobile, taken from `/preview/classwork` with fixture data.

- `rubric-library-*`, `rubric-editor-*` (also `rubric-editor-locked-*` and `rubric-new-*`)
- `review-choose-rubric-*`: a teacher switches the task to "Maps and diagrams"
- `review-scoring-custom-rubric-*`: scoring against "Written reflection"
- `marked-doc-*` and `marked-photo-*`: the exported PDFs (also included as `.pdf`)

To preview: run `npm run dev`, then open `/preview/classwork?screen=rubrics` or `?screen=review&rubric=written`.
