/* Manual-payment settings: the receiving bank account, its QR image and the
 * student notice. Staff edit them in the admin; student pages read them. */
import "server-only";
import { createHash } from "node:crypto";
import sharp from "sharp";
import { prisma } from "@/lib/prisma";
import type { FullAdminActor } from "@/lib/auth/admin-actor";
import { recordAdminAction } from "@/lib/audit/admin-log";
import { DEFAULT_MANUAL_NOTICE, ManualPaymentInputError, parseManualPaymentInput, QR_MAX_BYTES, type ManualPaymentAccount } from "@/lib/sirah/manual-payment";
import { SirahError } from "./sirah-registration.service";

const ROW = "current";
const fields = { bankName: true, accountTitle: true, accountNumber: true, iban: true, noticeText: true, bannerEnabled: true, qrSha256: true, revision: true, updatedBy: true, updatedAt: true } as const;
const qrUrl = (sha: string | null) => (sha ? `/api/sirah/manual-payment/qr?v=${sha.slice(0, 32)}` : null);

const readRow = () => prisma.sirahManualPaymentSettings.findUnique({ where: { id: ROW }, select: fields });

/** For the admin form; null until staff save it the first time. */
export async function adminManualPaymentSettings() {
  const row = await readRow();
  return {
    revision: row?.revision ?? 0,
    bankName: row?.bankName ?? "",
    accountTitle: row?.accountTitle ?? "",
    accountNumber: row?.accountNumber ?? "",
    iban: row?.iban ?? "",
    noticeText: row?.noticeText ?? DEFAULT_MANUAL_NOTICE,
    bannerEnabled: row?.bannerEnabled ?? false,
    qrUrl: qrUrl(row?.qrSha256 ?? null),
    updatedBy: row?.updatedBy ?? null,
    updatedAt: row?.updatedAt.toISOString() ?? null,
  };
}

/** What a manual payer sees. Always read fresh: a changed account must never
 * be shown from a cache. Empty until staff have saved the details, and if they
 * cannot be read, so a page never fails or shows a wrong account. */
export async function manualPaymentDetails(): Promise<{ accounts: ManualPaymentAccount[]; notice: string }> {
  const row = await readRow().catch((error: unknown) => {
    console.error("[manual-payment] settings unavailable", error instanceof Error ? error.name : "error");
    return null;
  });
  return {
    accounts: row
      ? [{ method: "BANK_TRANSFER", service: row.bankName, holder: row.accountTitle, account: row.accountNumber, iban: row.iban || null, qrUrl: qrUrl(row.qrSha256) }]
      : [],
    notice: row?.noticeText ?? DEFAULT_MANUAL_NOTICE,
  };
}

/** The scrolling banner's text, or null when it is switched off. */
export async function manualPaymentBanner() {
  const row = await prisma.sirahManualPaymentSettings
    .findUnique({ where: { id: ROW }, select: { noticeText: true, bannerEnabled: true } })
    .catch(() => null);
  return row?.bannerEnabled ? row.noticeText : null;
}

export async function manualPaymentQr() {
  const row = await prisma.sirahManualPaymentSettings.findUnique({ where: { id: ROW }, select: { qrData: true, qrSha256: true } }).catch(() => null);
  return row?.qrData && row.qrSha256 ? { data: Buffer.from(row.qrData), sha: row.qrSha256 } : null;
}

/** The QR as a clean PNG: decoding and re-encoding drops metadata and
 * anything that is not an image. */
async function preparedQr(file: File) {
  if (file.size > QR_MAX_BYTES) throw new SirahError("The QR image must be 1 MB or smaller.");
  try {
    const image = sharp(Buffer.from(await file.arrayBuffer()), { limitInputPixels: 25_000_000 });
    const { format } = await image.metadata();
    if (!format || !["png", "jpeg", "webp"].includes(format)) throw new Error("format");
    const data = await image.rotate().resize({ width: 1000, height: 1000, fit: "inside", withoutEnlargement: true }).png().toBuffer();
    return { qrData: new Uint8Array(data), qrSha256: createHash("sha256").update(data).digest("hex") };
  } catch {
    throw new SirahError("The QR image must be a PNG, JPG or WebP picture.");
  }
}

export async function saveManualPaymentSettings(
  actor: FullAdminActor,
  body: Record<string, unknown>,
  qr: { file?: File | null; remove?: boolean } = {},
) {
  let input: ReturnType<typeof parseManualPaymentInput>;
  try {
    input = parseManualPaymentInput(body);
  } catch (error) {
    if (error instanceof ManualPaymentInputError) throw new SirahError(error.message);
    throw error;
  }
  const image = qr.file ? await preparedQr(qr.file) : qr.remove ? { qrData: null, qrSha256: null } : {};
  const revision = Number(body.revision);
  const stale = () => new SirahError("These settings were changed by someone else. Reload the page and try again.", 409);
  await prisma.$transaction(async (tx) => {
    const before = await tx.sirahManualPaymentSettings.findUnique({ where: { id: ROW }, select: fields });
    if ((before?.revision ?? 0) !== revision) throw stale();
    const data = { ...input, ...image, updatedBy: actor.label.slice(0, 320), revision: revision + 1 };
    if (before) {
      const changed = await tx.sirahManualPaymentSettings.updateMany({ where: { id: ROW, revision }, data });
      if (!changed.count) throw stale();
    } else {
      const created = await tx.sirahManualPaymentSettings.createMany({ data: [{ id: ROW, ...data }], skipDuplicates: true });
      if (!created.count) throw stale();
    }
    const summary = (row: typeof input & { qrSha256?: string | null }) => ({
      bankName: row.bankName, accountTitle: row.accountTitle, accountNumber: row.accountNumber, iban: row.iban,
      bannerEnabled: row.bannerEnabled, qr: row.qrSha256?.slice(0, 12) ?? null, notice: row.noticeText.slice(0, 1000),
    });
    await recordAdminAction(actor, {
      action: "MANUAL_PAYMENT_SETTINGS_SAVED",
      targetType: "sirah_settings",
      targetId: "manual-payment",
      details: { before: before ? summary(before) : null, after: summary({ qrSha256: before?.qrSha256, ...data }) },
    }, tx);
  });
  return adminManualPaymentSettings();
}
