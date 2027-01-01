/* Manual-payment settings: what staff may save, how it is stored and audited,
 * what students are shown, and that no account detail is left in the code.
 *   npm run test:sirah-manual-payment */
import assert from "node:assert/strict";
import { before, beforeEach, mock, test } from "node:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import sharp from "sharp";
import { DEFAULT_MANUAL_NOTICE, parseManualPaymentInput, validIban } from "../lib/sirah/manual-payment";
import { manualMethodVerified, offeredMethods } from "../lib/sirah/config";

const file = (relative: string) => pathToFileURL(path.resolve(__dirname, relative)).href;
class TestError extends Error { constructor(message: string, public status = 400) { super(message); } }
let row: Record<string, unknown> | null = null;
let broken = false;
const log: Array<Record<string, unknown>> = [];
const table = {
  findUnique: async () => { if (broken) throw new Error("no such table"); return row; },
  updateMany: async ({ where, data }: { where: { revision: number }; data: Record<string, unknown> }) => {
    if (row?.revision !== where.revision) return { count: 0 };
    row = { ...row, ...data }; return { count: 1 };
  },
  createMany: async ({ data }: { data: Record<string, unknown>[] }) => { if (row) return { count: 0 }; row = { updatedAt: new Date(), qrData: null, qrSha256: null, ...data[0] }; return { count: 1 }; },
};
const db = { sirahManualPaymentSettings: table, $transaction: async (work: (tx: unknown) => unknown) => work(db) };
mock.module("server-only", { namedExports: {} });
mock.module(file("../lib/prisma.ts"), { namedExports: { prisma: db } });
mock.module(file("../lib/audit/admin-log.ts"), { namedExports: { recordAdminAction: async (_actor: unknown, entry: Record<string, unknown>) => { log.push(entry); } } });
mock.module(file("../services/sirah-registration.service.ts"), { namedExports: { SirahError: TestError } });
let service: typeof import("../services/sirah-manual-payment.service");
before(async () => { service = await import("../services/sirah-manual-payment.service"); });
beforeEach(() => { row = null; broken = false; log.length = 0; });

// Synthetic: the published example IBAN for Pakistan, not a real account.
const details = { revision: 0, bankName: "Example Bank", accountTitle: "Example Title", accountNumber: "1123 4567 0201", iban: "PK36 SCBL 0000 0011 2345 6702", noticeText: DEFAULT_MANUAL_NOTICE, bannerEnabled: false };
const actor = { role: "SUPER_ADMIN", id: "admin", email: null, userId: null, label: "admin:test" } as never;
const picture = async (format: "png" | "jpeg") => new File([new Uint8Array(await sharp({ create: { width: 40, height: 40, channels: 3, background: "#123" } })[format]().toBuffer())], "qr");

test("input: required fields, and an IBAN that fails its own check digits is refused", () => {
  assert.equal(parseManualPaymentInput(details).iban, "PK36SCBL0000001123456702");
  assert.equal(parseManualPaymentInput({ ...details, iban: "" }).iban, "");
  assert.equal(validIban("PK36SCBL0000001123456703"), false, "one wrong digit");
  assert.equal(validIban("GB82WEST12345698765432"), true);
  for (const bad of [{ bankName: " " }, { accountTitle: "" }, { accountNumber: "" }, { accountNumber: "12<b>" }, { noticeText: "" }, { noticeText: "x".repeat(1001) }, { iban: "PK36SCBL0000001123456703" }])
    assert.throws(() => parseManualPaymentInput({ ...details, ...bad }), JSON.stringify(bad));
});

test("nothing saved: students get no account at all, and no banner", async () => {
  assert.deepEqual(await service.manualPaymentDetails(), { accounts: [], notice: DEFAULT_MANUAL_NOTICE });
  assert.equal(await service.manualPaymentBanner(), null);
  assert.equal(await service.manualPaymentQr(), null);
  broken = true;
  assert.deepEqual((await service.manualPaymentDetails()).accounts, [], "an unreadable table never breaks a page");
  assert.equal(await service.manualPaymentBanner(), null);
});

test("saving shows students the account and QR, turns the banner on and off, and is audited before and after", async () => {
  await service.saveManualPaymentSettings(actor, details, { file: await picture("jpeg") });
  const { accounts } = await service.manualPaymentDetails();
  assert.deepEqual({ ...accounts[0], qrUrl: null }, { method: "BANK_TRANSFER", service: "Example Bank", holder: "Example Title", account: "1123 4567 0201", iban: "PK36SCBL0000001123456702", qrUrl: null });
  const qr = await service.manualPaymentQr();
  assert.equal((await sharp(qr!.data).metadata()).format, "png", "re-encoded");
  assert.ok(accounts[0].qrUrl?.endsWith(qr!.sha.slice(0, 32)));
  assert.equal(await service.manualPaymentBanner(), null, "off until switched on");

  await service.saveManualPaymentSettings(actor, { ...details, revision: 1, noticeText: "Edited notice", bannerEnabled: true });
  assert.equal(await service.manualPaymentBanner(), "Edited notice");
  assert.ok(await service.manualPaymentQr(), "the QR stays when no new one is chosen");
  assert.equal(log.length, 2);
  const change = log[1].details as { before: { bannerEnabled: boolean }; after: { bannerEnabled: boolean; notice: string } };
  assert.deepEqual([change.before.bannerEnabled, change.after.bannerEnabled, change.after.notice], [false, true, "Edited notice"]);

  await service.saveManualPaymentSettings(actor, { ...details, revision: 2 }, { remove: true });
  assert.equal(await service.manualPaymentQr(), null);
  assert.equal(await service.manualPaymentBanner(), null);
});

test("a stale form cannot overwrite a newer account, and a file that is not a picture is refused", async () => {
  await service.saveManualPaymentSettings(actor, details);
  await assert.rejects(service.saveManualPaymentSettings(actor, details), /changed by someone else/);
  await assert.rejects(service.saveManualPaymentSettings(actor, { ...details, revision: 1 }, { file: new File(["<svg/>"], "qr.png", { type: "image/png" }) }), /PNG, JPG or WebP/);
  await assert.rejects(service.saveManualPaymentSettings(actor, { ...details, revision: 1 }, { file: new File([new Uint8Array(1024 * 1024 + 1)], "qr.png") }), /1 MB/);
  assert.equal(log.length, 1, "refused saves change and record nothing");
});

test("JazzCash is not offered beside bank transfer, but an order already on it keeps it", () => {
  const both = ["STRIPE", "BANK_TRANSFER", "JAZZCASH"];
  assert.deepEqual(offeredMethods(both), ["STRIPE", "BANK_TRANSFER"]);
  assert.deepEqual(offeredMethods(both, "JAZZCASH"), both);
  assert.deepEqual(offeredMethods(["JAZZCASH"]), ["JAZZCASH"]);
});

test("each manual method keeps its own operator switch over the shared one", (t) => {
  const keys = ["SIRAH_MANUAL_ACCOUNTS_VERIFIED", "SIRAH_EASYPAISA_VERIFIED", "SIRAH_BANK_TRANSFER_VERIFIED"];
  const saved = keys.map((key) => process.env[key]);
  t.after(() => keys.forEach((key, i) => { if (saved[i] === undefined) delete process.env[key]; else process.env[key] = saved[i]; }));
  for (const key of keys) delete process.env[key];
  assert.equal(manualMethodVerified("BANK_TRANSFER"), false);
  process.env.SIRAH_MANUAL_ACCOUNTS_VERIFIED = "true";
  process.env.SIRAH_EASYPAISA_VERIFIED = "false";
  assert.deepEqual([manualMethodVerified("BANK_TRANSFER"), manualMethodVerified("EASYPAISA")], [true, false]);
});

test("the course payment pages and settings code hold no account number or IBAN of their own", () => {
  for (const source of ["lib/sirah/config.ts", "lib/sirah/manual-payment.ts", "components/indigo/scholarship/scholarship-page.tsx", "components/sirah/legacy-registration.tsx", "components/sirah/registration-form.tsx", "components/sirah/manual-account.tsx", "components/dashboard/pay-this-month.tsx", "prisma/migrations/202701010002_sirah_manual_payment_settings/migration.sql"]) {
    // The support WhatsApp number is not an account.
    const text = readFileSync(path.resolve(__dirname, "..", source), "utf8").replace(/^const supportWhatsapp.*$/gm, "");
    assert.ok(!/\bPK\d{2}[A-Z]{4}\d{10,}\b/.test(text), `${source}: IBAN`);
    assert.ok(!/["'>\s]\d{11,16}["'<\s]/.test(text), `${source}: account number`);
  }
});
