import "server-only";
import { prisma } from "@/lib/prisma";
import { getSessionIdentity } from "@/lib/auth/session";
import { getSirahWorkspaceAccess } from "@/lib/auth/sirah-workspace";
import { hostMaySessionResources, resolveResourceFile } from "@/lib/lms/content";
import { resourceFile, RESOURCE_FILE_SELECT } from "./resource-file";

/* canViewFile for resource files. Composes the EXISTING server-side rules,
 * unchanged, in the same order as today's three file routes:
 *   staff   Super Admin / Manager, any visibility (admin content files route)
 *   host    the session's assigned host, any visibility (teacher files route)
 *   student paid + active, the resource's cohort, PUBLISHED (resolveResourceFile,
 *           called with a signer that signs nothing, so its checks run verbatim)
 * Runs before anything is signed. A hidden, foreign or missing resource all
 * look the same ("missing") to a caller who may not see it. */

export type FileViewerRole = "staff" | "host" | "student";
export type ResourceFileRecord = NonNullable<Awaited<ReturnType<typeof loadRow>>>;

export type FileAccess =
  | { ok: true; role: FileViewerRole; row: ResourceFileRecord }
  | { ok: false; reason: "login" | "missing" };

const loadRow = (id: string) => prisma.lmsResource.findUnique({ where: { id }, select: RESOURCE_FILE_SELECT });

const ID = /^[A-Za-z0-9_-]{1,191}$/;

export async function canViewFile(id: string, request?: Request): Promise<FileAccess> {
  if (!ID.test(id)) return { ok: false, reason: "missing" };
  const [workspace, identity] = await Promise.all([getSirahWorkspaceAccess(request), getSessionIdentity(request)]);
  if (!workspace && !identity) return { ok: false, reason: "login" };

  const row = await loadRow(id);
  if (!row || !resourceFile(row)) return { ok: false, reason: "missing" };

  if (workspace && (workspace.role === "SUPER_ADMIN" || workspace.role === "MANAGER")) return { ok: true, role: "staff", row };
  if (identity && row.sessionId && (await hostMaySessionResources(identity, row.sessionId))) return { ok: true, role: "host", row };
  if (identity) {
    const student = await resolveResourceFile(id, identity.id, async () => "about:blank");
    if (student.kind === "redirect") return { ok: true, role: "student", row };
  }
  return { ok: false, reason: "missing" };
}

/** Staff and the session host may always download and may retry a failed preview. */
export const isManager = (role: FileViewerRole) => role === "staff" || role === "host";
