import "server-only";
import { getSessionIdentity } from "./session";
import { hasActiveReviewLeadGrant } from "./review-lead";
import { REVIEW_LEAD_LABEL } from "./review-lead-config";
import { delegatedAdminActor, envSuperAdminActor, type StaffActor } from "./admin-actor";

/** Display roles over the existing access model:
 * SUPER_ADMIN = full-admin tier, MANAGER = SIRAH_REVIEWER, COMMUNITY_LEAD = SIRAH_VIEWER.
 *
 * The SUPER_ADMIN tier is held by the env Super Admin AND by a delegated Admin
 * (active ADMIN_FULL RoleGrant), so every capability gated on this role is
 * the same for both. Who actually acted is `actor.role` (SUPER_ADMIN or
 * ADMIN); `superAdmin` is true only for the env Super Admin and gates the few
 * powers kept for it alone (granting/removing Admin, refunds, permanent
 * deletion).
 *
 * A Review Lead (Manager account with an active REVIEW_LEAD grant) keeps the
 * MANAGER tier, so every Manager ability carries over; `actor.role` is
 * REVIEW_LEAD and canAssignReviewers is what the role adds. */
export type SirahWorkspaceRole = "SUPER_ADMIN" | "MANAGER" | "COMMUNITY_LEAD";
export const SIRAH_ROLE_LABELS: Record<SirahWorkspaceRole, string> = {
  SUPER_ADMIN: "Super Admin",
  MANAGER: "Manager",
  COMMUNITY_LEAD: "Community Lead",
};
/** Label for the role that actually acted (Admin shows as "Admin"). */
export const STAFF_ACTOR_LABELS: Record<StaffActor["role"], string> = {
  SUPER_ADMIN: "Super Admin",
  ADMIN: "Admin",
  REVIEW_LEAD: REVIEW_LEAD_LABEL,
  MANAGER: "Manager",
  COMMUNITY_LEAD: "Community Lead",
};

const FULL_ADMIN = {
  role: "SUPER_ADMIN" as SirahWorkspaceRole,
  readOnly: false,
  canApproveScholarships: true,
  canCreateDiscountCodes: true,
  canManageEnrolments: true,
  // Super Admin and Admin manage Managers and Community Leads; only the env
  // Super Admin grants or removes the Admin role (canManageAdmins).
  canManageAccess: true,
  canMarkGroupAdded: true,
  // The whole student record (bulk selection, every View Details action,
  // ledger, receipts, agreement, archive, group status) and the Partners
  // reports. Managers and Community Leads get the grace-access section only.
  fullStudentAccess: true,
  // Send a student their payment link on WhatsApp.
  canSendPaymentLink: true,
  // Assign students to managers and see every manager's reviewing.
  canAssignReviewers: true,
};

export async function getSirahWorkspaceAccess(request?: Request) {
  const env = await envSuperAdminActor(request);
  if (env) return { ...FULL_ADMIN, actor: env as StaffActor, superAdmin: true, canManageAdmins: true };
  const user = await getSessionIdentity(request);
  const delegated = await delegatedAdminActor(user);
  if (delegated) return { ...FULL_ADMIN, actor: delegated as StaffActor, superAdmin: false, canManageAdmins: false };
  if (!user || !["SIRAH_VIEWER", "SIRAH_REVIEWER"].includes(user.role)) return null;
  const manager = user.role === "SIRAH_REVIEWER";
  const reviewLead = manager && (await hasActiveReviewLeadGrant(user.id));
  const actor: StaffActor = {
    role: reviewLead ? "REVIEW_LEAD" : manager ? "MANAGER" : "COMMUNITY_LEAD",
    id: user.id,
    email: user.email,
    userId: user.id,
    label: `${manager ? "reviewer" : "lead"}:${user.email}`,
  };
  return {
    role: (manager ? "MANAGER" : "COMMUNITY_LEAD") as SirahWorkspaceRole,
    actor,
    superAdmin: false,
    canManageAdmins: false,
    readOnly: true,
    canApproveScholarships: manager,
    // Reviewers may issue discount codes; pure viewers stay read-only.
    canCreateDiscountCodes: manager,
    // Reviewers may run enrolment actions (approve/complete/cancel/reject);
    // refunds remain env super-admin only, gated separately at the endpoint.
    canManageEnrolments: manager,
    canManageAccess: false,
    // The "added to course group" toggle is for Super Admin and Admin only.
    canMarkGroupAdded: false,
    // View Details shows only "Allow LMS access without payment" for these
    // roles; every other student-record action is refused server-side.
    fullStudentAccess: false,
    canSendPaymentLink: manager,
    canAssignReviewers: reviewLead,
  };
}
