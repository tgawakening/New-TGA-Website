import "server-only";
import { prisma } from "@/lib/prisma";
import { canReviewTask, isId, taskSessionId, type Reviewer } from "./policy";
import { ClassworkError, rubricFor, type TaskRubric } from "./review";
import { BUILT_IN_RUBRIC_ID, BUILT_IN_RUBRIC_NAME, DEFAULT_RUBRIC, levelsFromInput, RubricInput, RubricLevels } from "./status";

/* The rubric library (custom rubric editor) and the per-task choice.
 *
 * Templates live in the existing RubricTemplate table with scope GLOBAL: one
 * shared library every reviewer can pick from. LmsTask.rubricTemplateId (an
 * existing nullable scalar, no foreign key) points a task at its template;
 * null means the built-in default. No schema change.
 *
 * Who may do what (all checked here, on the server):
 *   read the library     any reviewer (staff, or a teacher of a class)
 *   create a template    any reviewer
 *   edit / archive       staff, or the teacher who created it
 *   choose for a task    staff for any task; a teacher only for a task on a
 *                        class they host (canReviewTask + the task has a
 *                        session). A standalone recording task is shared by
 *                        every cohort, so only staff set its rubric.
 * Once a template has scores, its number of levels is locked (wording can
 * still be improved) so a stored level keeps its meaning. */

export type RubricSummary = {
  id: string;
  name: string;
  levels: RubricLevels;
  builtIn: boolean;
  canEdit: boolean;
  /** Tasks currently pointing at it, and scores given under it. */
  taskCount: number;
  scoreCount: number;
  updatedAt: string | null;
};

export type RubricOption = { id: string; name: string; levels: RubricLevels };

const BUILT_IN_SUMMARY: RubricSummary = {
  id: BUILT_IN_RUBRIC_ID,
  name: BUILT_IN_RUBRIC_NAME,
  levels: DEFAULT_RUBRIC,
  builtIn: true,
  canEdit: false,
  taskCount: 0,
  scoreCount: 0,
  updatedAt: null,
};

const canEdit = (reviewer: Reviewer, row: { createdByUserId: string | null }) => reviewer.kind === "staff" || (row.createdByUserId !== null && row.createdByUserId === reviewer.actorId);

async function activeTemplates() {
  const rows = await prisma.rubricTemplate.findMany({ where: { scope: "GLOBAL", archivedAt: null }, orderBy: { name: "asc" } });
  return rows.flatMap((row) => {
    const levels = RubricLevels.safeParse(row.levels);
    return levels.success ? [{ ...row, levels: levels.data }] : [];
  });
}

/** The library, built-in first. Null for anyone who is not a reviewer. */
export async function listRubrics(reviewer: Reviewer | null): Promise<RubricSummary[] | null> {
  if (!reviewer) return null;
  const rows = await activeTemplates();
  const summaries = await Promise.all(
    rows.map(async (row) => ({
      id: row.id,
      name: row.name,
      levels: row.levels,
      builtIn: false,
      canEdit: canEdit(reviewer, row),
      taskCount: await prisma.lmsTask.count({ where: { rubricTemplateId: row.id } }),
      scoreCount: await prisma.rubricScore.count({ where: { rubricTemplateId: row.id } }),
      updatedAt: row.updatedAt.toISOString(),
    })),
  );
  return [BUILT_IN_SUMMARY, ...summaries];
}

/** What the task picker offers: built-in first, then the library. */
export async function rubricOptions(reviewer: Reviewer | null): Promise<RubricOption[]> {
  if (!reviewer) return [];
  const rows = await activeTemplates();
  return [{ id: BUILT_IN_RUBRIC_ID, name: BUILT_IN_RUBRIC_NAME, levels: DEFAULT_RUBRIC }, ...rows.map((row) => ({ id: row.id, name: row.name, levels: row.levels }))];
}

function parseInput(input: unknown) {
  const parsed = RubricInput.safeParse(input);
  if (!parsed.success) throw new ClassworkError(parsed.error.issues[0]?.message ?? "Check the rubric and try again.");
  return { name: parsed.data.name, levels: levelsFromInput(parsed.data) };
}

/** Create (no id) or edit a template in the library. */
export async function saveRubric(reviewer: Reviewer | null, id: string | null, input: unknown): Promise<{ id: string }> {
  if (!reviewer) throw new ClassworkError("Sign in to edit rubrics.");
  const { name, levels } = parseInput(input);
  if (!id) {
    const row = await prisma.rubricTemplate.create({ data: { scope: "GLOBAL", taskId: null, name, levels, createdByUserId: reviewer.actorId, archivedAt: null }, select: { id: true } });
    return row;
  }
  if (!isId(id)) throw new ClassworkError("That rubric is not available.");
  const row = await prisma.rubricTemplate.findUnique({ where: { id } });
  if (!row || row.scope !== "GLOBAL" || row.archivedAt) throw new ClassworkError("That rubric is not available.");
  if (!canEdit(reviewer, row)) throw new ClassworkError("Only the teacher who made this rubric, or a manager, can change it.");
  const before = RubricLevels.safeParse(row.levels);
  const scored = await prisma.rubricScore.count({ where: { rubricTemplateId: id } });
  if (scored && (!before.success || before.data.length !== levels.length))
    throw new ClassworkError("Work has already been scored with this rubric, so its number of levels is fixed. Duplicate it to make a version with a different number of levels.");
  await prisma.rubricTemplate.update({ where: { id }, data: { name, levels } });
  return { id };
}

/** Archive a template. Tasks that used it go back to the built-in default; old scores keep their meaning. */
export async function archiveRubric(reviewer: Reviewer | null, id: string) {
  if (!reviewer || !isId(id)) throw new ClassworkError("That rubric is not available.");
  const row = await prisma.rubricTemplate.findUnique({ where: { id } });
  if (!row || row.scope !== "GLOBAL" || row.archivedAt) throw new ClassworkError("That rubric is not available.");
  if (!canEdit(reviewer, row)) throw new ClassworkError("Only the teacher who made this rubric, or a manager, can remove it.");
  await prisma.rubricTemplate.updateMany({ where: { id, archivedAt: null }, data: { archivedAt: new Date() } });
}

/** May this reviewer change which rubric a task uses? */
export async function canChooseTaskRubric(reviewer: Reviewer | null, taskId: string) {
  if (!reviewer || !(await canReviewTask(reviewer, taskId))) return false;
  if (reviewer.kind === "staff") return true;
  // A teacher: only for a class they host (canReviewTask checked hosting for session tasks).
  return Boolean(await taskSessionId(taskId));
}

/** Point a task at a template, or back at the built-in default. Returns the rubric now in force. */
export async function setTaskRubric(reviewer: Reviewer | null, taskId: string, templateId: string): Promise<TaskRubric> {
  if (!isId(taskId) || !(await canChooseTaskRubric(reviewer, taskId))) throw new ClassworkError("You cannot change the rubric for this task.");
  let rubricTemplateId: string | null = null;
  if (templateId !== BUILT_IN_RUBRIC_ID) {
    if (!isId(templateId)) throw new ClassworkError("That rubric is not available.");
    const row = await prisma.rubricTemplate.findUnique({ where: { id: templateId }, select: { id: true, scope: true, archivedAt: true, levels: true } });
    if (!row || row.scope !== "GLOBAL" || row.archivedAt || !RubricLevels.safeParse(row.levels).success) throw new ClassworkError("That rubric is not available.");
    rubricTemplateId = row.id;
  }
  await prisma.lmsTask.update({ where: { id: taskId }, data: { rubricTemplateId } });
  return rubricFor(taskId);
}

/** For the admin task form: a chosen id must be a live library template (or empty = built-in). */
export async function parseTaskRubricChoice(value: string): Promise<string | null> {
  const id = value.trim();
  if (!id || id === BUILT_IN_RUBRIC_ID) return null;
  if (!isId(id)) throw new ClassworkError("Choose a rubric from the list.");
  const row = await prisma.rubricTemplate.findUnique({ where: { id }, select: { scope: true, archivedAt: true } });
  if (!row || row.scope !== "GLOBAL" || row.archivedAt) throw new ClassworkError("That rubric is no longer available.");
  return id;
}
