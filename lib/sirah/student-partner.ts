import "server-only";
import { prisma } from "@/lib/prisma";
import { SIRAH_SLUG } from "@/lib/sirah/catalog";
import { partnerByCode } from "@/lib/sirah/partners";
import { sirahSchemaAvailable } from "@/lib/sirah/readiness";

/** The referral partner's display name for a student: the partnerCode of
 * their newest non-archived Sīrah order (the order Today reads). Null for a
 * direct TGA student, an unknown code, or when it can't be read. Display only:
 * it never affects access or payment. */
export async function studentPartnerName(userId: string): Promise<string | null> {
  if (!(await sirahSchemaAvailable().catch(() => false))) return null;
  const order = await prisma.sirahOrder
    .findFirst({
      where: { userId, course: { slug: SIRAH_SLUG }, archivedAt: null },
      orderBy: { createdAt: "desc" },
      select: { partnerCode: true },
    })
    .catch(() => null);
  return partnerByCode(order?.partnerCode)?.name ?? null;
}
