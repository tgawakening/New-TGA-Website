# Student session notes

Each student can keep their own notes for any class (an `LmsSession`): typed text, uploaded files, or both. They can edit them later and open the files in the shared viewer. Staff and the class's teacher can read the notes in Review. The feature is not behind Coming-soon.

## Step 0: plan

1. **Data (additive only).** Two new tables, `ClassNote` and `ClassNoteFile`. Ids are scalar columns with `@@index` / `@@unique`. There is no `@relation`, no foreign key, and `relationMode` is untouched. Status values are strings. The earlier attempt (reverted in `66d82b5`) added foreign keys to `User`, `SirahLesson` and `LmsSession`. This design does not.
2. **One access module.** `lib/notes/policy.ts` is the only place that decides who may read or write notes. Every page, server action and API route calls it before reading data or signing a URL.
3. **Uploads.** These reuse the task hand-in flow: `DirectUpload` with a new `note` purpose, where scope is the session id. The token is issued only to a student of that class and verified again on save. Files go in the private direct-upload bucket, like task files.
4. **Previews.** A new `note-file` target in the Phase 2 preview pipeline. It has the same preview columns and the same sweep as task and Majlis files, and is served by `/api/classwork/notes/files/{id}/…`.
5. **Student UI.** A "Your notes" section on the class page (`/classes/[sessionId]`), plus a "Your notes" row in the class content list.
6. **Review UI.** `/review/notes` lists classes with notes, filtered by class and by student. `/review/notes/[sessionId]` shows every student's notes for one class, or one student's via `?student=`. Both are read-only and linked from the Review header.

## Migration: `prisma/migrations/202612070001_class_notes/migration.sql`

The migration is additive: two `CREATE TABLE` statements. It adds no `ALTER` to any existing table, no foreign keys and no `relationMode` change. It is identical to `prisma migrate diff` from `origin/main`'s schema to this branch's.

```sql
CREATE TABLE `ClassNote` (
    `id` VARCHAR(191) NOT NULL,
    `sessionId` VARCHAR(191) NOT NULL,
    `studentUserId` VARCHAR(191) NOT NULL,
    `body` TEXT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    INDEX `ClassNote_studentUserId_updatedAt_idx`(`studentUserId`, `updatedAt`),
    INDEX `ClassNote_sessionId_updatedAt_idx`(`sessionId`, `updatedAt`),
    UNIQUE INDEX `ClassNote_sessionId_studentUserId_key`(`sessionId`, `studentUserId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `ClassNoteFile` (
    `id` VARCHAR(191) NOT NULL,
    `noteId` VARCHAR(191) NOT NULL,
    `fileKey` VARCHAR(191) NOT NULL,
    `fileName` VARCHAR(191) NOT NULL,
    `contentType` VARCHAR(191) NOT NULL,
    `sizeBytes` INTEGER NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `previewKey` VARCHAR(191) NULL,
    `previewStatus` VARCHAR(16) NULL,
    `thumbnailKey` VARCHAR(191) NULL,
    `pageCount` INTEGER NULL,
    `previewError` VARCHAR(64) NULL,
    `previewUpdatedAt` DATETIME(3) NULL,
    UNIQUE INDEX `ClassNoteFile_fileKey_key`(`fileKey`),
    INDEX `ClassNoteFile_noteId_idx`(`noteId`),
    INDEX `ClassNoteFile_previewStatus_previewUpdatedAt_idx`(`previewStatus`, `previewUpdatedAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
```

The unique key on `(sessionId, studentUserId)` makes "one note per student per class" a database rule, and saving is an upsert on it. `ClassNoteFile` also has `sizeBytes`, which the file tiles show. Rollback is `DROP TABLE ClassNoteFile; DROP TABLE ClassNote;` and touches nothing else.

## Access rules (`lib/notes/policy.ts`)

| Who | May | Rule |
|---|---|---|
| Student | write and read their **own** note only | The class belongs to their paid and active cohort and is not cancelled. These are the same sessions the class page shows them. |
| Teacher | read, never write | They are the class's assigned, active Zoom host, **and** the class's cohort is one they teach. This is the Review queue's rule for a session task. Another teacher of the same cohort sees nothing. |
| Staff (Super Admin, Manager) | read every class | `taskAdminRole()` |

- A student's identity only ever matches rows where `studentUserId` is their own id. No path exists from one student to another student's note. A file id from another student returns 404 and nothing is signed.
- On save, files to remove are looked up within the student's own note, so other notes' file ids are ignored.
- Upload tokens are bound to the purpose (`note`), the scope (the session id) and the owner (the student id). A task token cannot be used here.
- Notes that end with no text and no files are deleted. Removed files' objects and previews are deleted after the write commits.
- Limits: 20,000 characters, 10 files per note, 25 MB per file. File types are the same as task hand-ins: images, PDF, Word.

## Files

New:
- `prisma/migrations/202612070001_class_notes/migration.sql`
- `lib/notes/policy.ts`: access rules
- `lib/notes/notes.ts`: student read and save, review queries, viewer payloads
- `lib/notes/fixtures.ts`: design-preview sample data
- `app/(app)/classes/notes-actions.ts`: the student's save action
- `app/(app)/review/notes/page.tsx`, `app/(app)/review/notes/[sessionId]/page.tsx`
- `app/api/classwork/notes/files/[id]/{preview-url,thumbnail,retry-preview}/route.ts`
- `components/classwork/class-notes.tsx`, `components/classwork/class-notes-live.tsx`, `components/classwork/notes-review.tsx`
- `scripts/test-class-notes.ts` (`npm run test:class-notes`)
- `docs/session-notes/` (this file and screenshots)

Changed:
- `prisma/schema.prisma`: two models appended, nothing else touched
- `app/(app)/classes/[sessionId]/page.tsx`: loads the student's own note
- `components/classwork/session-view.tsx`: `notes` slot and the "Your notes" content row
- `components/classwork/review-queue.tsx`: "Student notes" button
- `lib/files/preview-targets.ts`: `note-file` target
- `components/files/preview-source.tsx`: `NOTE_SOURCE`
- `lib/sirah/direct-upload-policy.ts`, `lib/sirah/direct-upload-auth.ts`, `app/api/sirah/direct-upload/route.ts`, `app/api/sirah/direct-upload/complete/route.ts`, `components/sirah/uploads/direct-upload.tsx`: the `note` upload purpose
- `app/(app)/preview/classwork/page.tsx`, `preview-clients.tsx`: design previews
- `package.json`: `test:class-notes`

## Unsaved drafts (`lib/notes/draft.ts`)

- Typed text is kept in the browser's `localStorage` on every change, keyed by student id and session (or recording) id. Files are not part of the draft.
- On load, a draft is restored into the editor. If the note was saved again after the draft was started, the student chooses between the two.
- The draft is removed only by a confirmed save, by Cancel, or when the student keeps the saved notes instead.
- Each save sends the version it was started from (`base`). The server refuses to overwrite a newer note.

## "Notes" tasks

Tasks of type `notes` are hidden from a student who has handed nothing in for them (`hiddenFromStudent` in `lib/classwork/status.ts`). Staff views are unchanged.

## Screenshots

All are in `screenshots/`, named `{screen}-{desktop|mobile}-{light|dark}.png`. Desktop shots are full page. Mobile shots are the 390 px phone viewport.

- `student-notes-*`: "Your notes" with a typed note and two uploaded files (a PDF and a photo)
- `student-notes-edit-*`: editing, with the remove and keep controls and the upload area
- `student-notes-viewer-*`: a note file open in the FileViewerSheet
- `review-notes-teacher-*`, `review-notes-staff-*`: the Student notes index for a teacher and for staff
- `review-notes-class-*`: every student's notes for one class

Design previews in development:

- `/preview/classwork?screen=session&kind=past&notes=saved|edit|empty`
- `/preview/classwork?screen=notes[&role=teacher]`
- `/preview/classwork?screen=notes-session[&role=teacher][&student=st1]`

## Verification

- `npm run test:class-notes`: 6 tests covering the access rules, the upsert, removal, limits, no cross-student access, teacher and staff scope, and that nothing is signed for a refused caller.
- Existing suites still pass: `test:classwork`, `test:file-preview`, `test:majlis`, `test:launch-flags`, and the direct-upload tests.
- `tsc --noEmit`, `eslint` on the changed files, and `npm run build` all pass.
