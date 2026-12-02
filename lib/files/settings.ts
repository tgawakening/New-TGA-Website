import "server-only";
import { prisma } from "@/lib/prisma";

/** Set whether students get a download button. Callers check who may change it. */
export async function setDownloadsAllowed(id: string, allow: boolean) {
  const { count } = await prisma.lmsResource.updateMany({ where: { id }, data: { downloadsAllowed: allow } });
  return count > 0;
}
