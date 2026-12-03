"use client";

import { rubricArchive, rubricSave } from "@/app/(app)/review/rubrics/actions";
import type { RubricSummary } from "@/lib/classwork/rubrics";
import { RubricLibrary } from "./rubric-library";

const ACTIONS = { save: rubricSave, archive: rubricArchive };

/** The rubric library wired to the real server actions. */
export function RubricLibraryLive({ rubrics, initialEdit }: { rubrics: RubricSummary[]; initialEdit: string | null }) {
  return <RubricLibrary rubrics={rubrics} actions={ACTIONS} backHref="/review" initialEdit={initialEdit} />;
}
