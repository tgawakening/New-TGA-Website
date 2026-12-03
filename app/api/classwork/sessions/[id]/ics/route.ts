import { prisma } from "@/lib/prisma";
import { getSessionIdentity } from "@/lib/auth/session";
import { isId, studentCohort } from "@/lib/classwork/policy";
import { renderCalendar } from "@/lib/lms/calendar";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/classwork/sessions/{id}/ics: "Add to calendar" for one class of the
 * signed-in student's own cohort. No join link is ever put in the file. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const headers = { "Cache-Control": "private, no-store" };
  const user = await getSessionIdentity(request);
  const { id } = await params;
  const cohort = user ? await studentCohort(user.id) : null;
  if (!user || !cohort || !isId(id)) return new Response("Not found.", { status: 404, headers });
  const session = await prisma.lmsSession.findFirst({ where: { id, cohortId: cohort }, select: { id: true, title: true, startsAt: true, durationMin: true, status: true, updatedAt: true } });
  if (!session || session.status === "CANCELLED") return new Response("Not found.", { status: 404, headers });
  return new Response(renderCalendar([session], { now: new Date() }), {
    headers: { ...headers, "Content-Type": "text/calendar; charset=utf-8", "Content-Disposition": `attachment; filename="class-${session.id}.ics"` },
  });
}
