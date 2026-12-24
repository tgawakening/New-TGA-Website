import { NextResponse } from "next/server";
import { z } from "zod";
import {
  checkSirahOrigin,
  sirahFullAdmin,
  sirahResponseError,
  sirahSuperAdmin,
  privateJson,
} from "@/lib/sirah/http";
import {
  addSirahCommunityLead,
  demoteSirahManager,
  grantReviewLead,
  listSirahAccessAudit,
  listSirahTeam,
  promoteSirahTeamMember,
  revokeReviewLead,
  revokeSirahTeamAccess,
} from "@/services/sirah-team.service";
import {
  adminTeamTargetRefusal,
  grantAdminRole,
  listAdminGrants,
  revokeAdminRole,
} from "@/services/admin-grants.service";
import { prisma } from "@/lib/prisma";
import { SirahError } from "@/services/sirah-registration.service";

// Access & roles. Review Leads, Managers and Community Leads: the env Super Admin or a
// delegated Admin (sirahFullAdmin). The Admin role itself: the env Super
// Admin only (sirahSuperAdmin). Managers, Community Leads, students and
// anonymous callers are refused. An Admin cannot change their own account,
// an account holding Admin, or the Super Admin (adminTeamTargetRefusal).
const actionSchema = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("ADD_LEAD"),
      email: z.string().trim().toLowerCase().email().max(254),
      fullName: z.string().trim().min(2).max(190),
    })
    .strict(),
  z.object({ action: z.literal("PROMOTE"), userId: z.string().min(1).max(64) }).strict(),
  z.object({ action: z.literal("DEMOTE"), userId: z.string().min(1).max(64) }).strict(),
  z.object({ action: z.literal("REVOKE"), userId: z.string().min(1).max(64) }).strict(),
  z.object({ action: z.literal("GRANT_REVIEW_LEAD"), userId: z.string().min(1).max(64) }).strict(),
  z.object({ action: z.literal("REVOKE_REVIEW_LEAD"), userId: z.string().min(1).max(64) }).strict(),
  z.object({ action: z.literal("GRANT_ADMIN"), email: z.string().trim().toLowerCase().email().max(254) }).strict(),
  z.object({ action: z.literal("REVOKE_ADMIN"), userId: z.string().min(1).max(64) }).strict(),
]);

export async function GET(request: Request) {
  try {
    const actor = await sirahFullAdmin(request);
    const [rows, changes, admins] = await Promise.all([listSirahTeam(), listSirahAccessAudit(), listAdminGrants()]);
    const adminIds = new Set(admins.map((a) => a.userId));
    return privateJson({
      rows: rows.map((row) => ({ ...row, isAdmin: adminIds.has(row.id), isSelf: row.id === actor.userId })),
      changes,
      admins,
      canManageAdmins: actor.role === "SUPER_ADMIN",
    });
  } catch (error) {
    return sirahResponseError(error);
  }
}

export async function POST(request: Request) {
  try {
    checkSirahOrigin(request);
    const parsed = actionSchema.safeParse(await request.json());
    if (!parsed.success)
      return NextResponse.json({ error: "Check the access change request." }, { status: 400 });
    const input = parsed.data;
    try {
      // The Admin role: env Super Admin only.
      if (input.action === "GRANT_ADMIN" || input.action === "REVOKE_ADMIN") {
        const superAdmin = await sirahSuperAdmin(request, "Only the Super Admin can grant or remove the Admin role.");
        return privateJson(
          input.action === "GRANT_ADMIN"
            ? await grantAdminRole(input.email, superAdmin)
            : await revokeAdminRole(input.userId, superAdmin),
        );
      }
      // Managers and Community Leads: Super Admin or Admin.
      const actor = await sirahFullAdmin(request);
      const target =
        input.action === "ADD_LEAD"
          ? { email: input.email }
          : await prisma.user.findUnique({ where: { id: input.userId }, select: { id: true, email: true } });
      if (!target) throw new SirahError("Team account not found.", 404);
      const refusal = await adminTeamTargetRefusal(actor, target);
      if (refusal) throw new SirahError(refusal, 403);
      if (input.action === "ADD_LEAD") {
        const login = await addSirahCommunityLead(input.email, input.fullName, actor.label, actor);
        // The generated password is returned once, to the caller only.
        return privateJson({ added: true, email: login.email, password: login.password, role: login.role });
      }
      if (input.action === "PROMOTE")
        return privateJson(await promoteSirahTeamMember(input.userId, actor.label, actor));
      if (input.action === "GRANT_REVIEW_LEAD")
        return privateJson(await grantReviewLead(input.userId, actor.label, actor));
      if (input.action === "REVOKE_REVIEW_LEAD")
        return privateJson(await revokeReviewLead(input.userId, actor.label, actor));
      if (input.action === "DEMOTE")
        return privateJson(await demoteSirahManager(input.userId, actor.label, actor));
      return privateJson(await revokeSirahTeamAccess(input.userId, actor.label, actor));
    } catch (cause) {
      if (cause instanceof SirahError) throw cause;
      throw new SirahError(
        cause instanceof Error ? cause.message : "The access change was refused.",
        409,
      );
    }
  } catch (error) {
    return sirahResponseError(error);
  }
}
