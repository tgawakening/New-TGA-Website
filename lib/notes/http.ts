import "server-only";
import { getSessionIdentity } from "@/lib/auth/session";
import { isId } from "@/lib/classwork/policy";
import { isAllowedRequestOrigin } from "@/lib/request-origin";
import { SirahError } from "@/services/sirah-registration.service";
import { NoteConflictError, NotesError, studentNote } from "./notes";

/* Shared by the student's own note routes (app/api/classwork/notes/[scopeId]).
 * Plain routes, not server actions: a page left open through a deploy keeps
 * saving, and a save never refreshes the page the video is playing on. */

const HEADERS = { "Cache-Control": "private, no-store" };
export const noteJson = (body: unknown, status = 200) => Response.json(body, { status, headers: HEADERS });

export async function noteRoute(request: Request, params: Promise<{ scopeId: string }>, work: (student: { id: string; fullName: string }, scopeId: string) => Promise<Response>) {
  if (!isAllowedRequestOrigin(request)) return noteJson({ error: "Forbidden." }, 403);
  const { scopeId } = await params;
  const student = await getSessionIdentity(request);
  if (!student) return noteJson({ error: "Please sign in again." }, 401);
  if (!isId(scopeId)) return noteJson({ error: "This class is not available." }, 404);
  try {
    return await work({ id: student.id, fullName: student.fullName }, scopeId);
  } catch (error) {
    if (error instanceof NoteConflictError) return noteJson({ note: (await studentNote(student.id, scopeId)) ?? null }, 409);
    if (error instanceof NotesError || error instanceof SirahError) return noteJson({ error: error.message }, 422);
    console.error("[notes] request failed", error instanceof Error ? error.name : "error");
    return noteJson({ error: "Something went wrong. Please try again." }, 500);
  }
}
