/**
 * READ ONLY. Checks the Sīrah Overview (Active / Pending / Left, direct
 * students, current billing month) against an independent pass over every
 * student, and says "All agree." only if every check passes.
 *
 *   npm run sirah:overview-debug
 *
 * It only reads, and there is no option that writes. It prints counts and
 * registration references, with no names or emails. Run inside the production
 * service console. The checks are in services/sirah-integrity.service.ts;
 * they also run once a day (.github/workflows/sirah-integrity.yml).
 */
import "server-only";
import { prisma } from "../lib/prisma";
import { checkSirahOverview } from "../services/sirah-integrity.service";

async function main() {
  if (process.argv.length > 2) throw Error("This report takes no options.");
  if (!process.env.DATABASE_URL) throw Error("DATABASE_URL is not set.");
  const { ok, report } = await checkSirahOverview();
  console.log(report);
  if (!ok) process.exitCode = 1;
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
