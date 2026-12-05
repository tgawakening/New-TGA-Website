import "server-only";
import { getSirahWorkspaceAccess } from "@/lib/auth/sirah-workspace";
import { getCurrentAdmin } from "@/lib/auth/admin-session";
import { getSessionIdentity } from "@/lib/auth/session";
import { taskAdminRole } from "@/lib/lms/task-admin-access";
import { studentTaskDetail } from "@/lib/lms/tasks";
import { sirahExclusionActor, sirahUser } from "@/lib/sirah/http";
import { ownedSirahOrder, SirahError } from "@/services/sirah-registration.service";
import { prisma } from "@/lib/prisma";
import { studentNoteSession } from "@/lib/notes/policy";
import type { UploadPurpose } from "./direct-upload-policy";
export async function resourceUploadOwner(request?: Request) {
  const access = await getSirahWorkspaceAccess(request);
  if (!access) throw new SirahError("Workspace access is required.", 403);
  if (access.role === "SUPER_ADMIN") {
    const admin = await getCurrentAdmin();
    if (admin?.email) return `admin:${admin.email}`;
  }
  const user = await getSessionIdentity(request);
  if (!user?.email) throw new SirahError("Workspace access is required.", 403);
  return `workspace:${user.id}`;
}
export async function directUploadOwner(request: Request, purpose: UploadPurpose, scope: string) {
  let owner: string;
    if (purpose === "resource") {
      owner = await resourceUploadOwner(request);
      if (!await prisma.sirahCohort.findUnique({ where: { batchCode: scope }, select: { batchCode: true } })) throw new SirahError("Cohort not found.", 404);
    } else if (purpose === "registration") {
      if (!/^[0-9a-f-]{36}$/i.test(scope)) throw new SirahError("Invalid registration upload.");
      owner = scope;
    } else if (purpose === "evidence") {
      const user = await sirahUser(scope); await ownedSirahOrder(scope, user.id); owner = user.id;
    } else if (purpose === "legacy-evidence") {
      const user = await sirahUser();
      const registration = await prisma.registration.findFirst({ where: { id: scope, userId: user.id }, select: { id: true } });
      if (!registration) throw new SirahError("Registration not found.", 404);
      owner = user.id;
    } else if (purpose === "task") {
      const user = await getSessionIdentity(request); if (!user || !await studentTaskDetail(user.id, scope)) throw new SirahError("This task is not available.", 403); owner = user.id;
    } else if (purpose === "note") {
      // A student's own class notes: scope is the session id, which must be a
      // class of their paid + active cohort, or a standalone recording's id
      // that they may watch (lib/notes/policy re-checks both).
      const user = await getSessionIdentity(request); if (!user || !await studentNoteSession(user.id, scope)) throw new SirahError("This class is not available.", 403); owner = user.id;
    } else if (purpose === "admin-registration") {
      if (!/^[0-9a-f-]{36}$/i.test(scope) || !await taskAdminRole()) throw new SirahError("Admin access is required.", 403);
      owner = await sirahExclusionActor(request);
    } else {
      if (!await taskAdminRole()) throw new SirahError("Admin access is required.", 403);
      owner = await sirahExclusionActor(request);
      if (!await prisma.sirahOrder.findUnique({ where: { id: scope }, select: { id: true } })) throw new SirahError("Registration not found.", 404);
    }
  return owner;
}
