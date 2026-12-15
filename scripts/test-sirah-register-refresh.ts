/* Register sheet refresh after a payment change: fire-and-forget only.
 * The payment code calls refreshRegisterSheet() after its write commits; it
 * must return at once and never throw, whatever the sync does.
 *   npm run test:sirah-register-refresh */
import assert from "node:assert/strict";
import { before, mock, test } from "node:test";
import path from "node:path";
import { pathToFileURL } from "node:url";

const file = (relative: string) => pathToFileURL(path.resolve(__dirname, relative)).href;

let behaviour: "ok" | "throw" | "reject" = "ok";
let calls = 0;
mock.module(file("../services/sirah-register-sync.service.ts"), {
  namedExports: {
    queueRegisterSheetSync: () => {
      calls++;
      if (behaviour === "throw") throw new Error("sheet down");
      if (behaviour === "reject") return Promise.reject(new Error("sheet down"));
    },
  },
});

let refresh: typeof import("../lib/sirah/register-sheet-refresh").refreshRegisterSheet;
before(async () => {
  ({ refreshRegisterSheet: refresh } = await import("../lib/sirah/register-sheet-refresh"));
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

test("queues one sync and returns at once, without waiting for it", async () => {
  behaviour = "ok";
  calls = 0;
  assert.equal(refresh(), undefined);
  await settle();
  assert.equal(calls, 1);
});

test("a throwing sync is logged, never thrown to the payment code", async () => {
  behaviour = "throw";
  const errors = mock.method(console, "error", () => {});
  assert.doesNotThrow(() => refresh());
  await settle();
  assert.equal(errors.mock.callCount(), 1);
  assert.match(String(errors.mock.calls[0].arguments[1]), /sheet down/);
  errors.mock.restore();
});

test("a rejected sync never surfaces as an unhandled rejection", async () => {
  behaviour = "reject";
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => unhandled.push(reason);
  process.on("unhandledRejection", onUnhandled);
  const errors = mock.method(console, "error", () => {});
  refresh();
  await settle();
  process.off("unhandledRejection", onUnhandled);
  errors.mock.restore();
  assert.deepEqual(unhandled, []);
});
