/* Which registrations My account treats as legacy. Pure: no database is touched.
 *   npm run test:sirah-legacy-registrations */
import test from "node:test";
import assert from "node:assert/strict";
import { legacyRegistrationsOf, orderRegistrationIds } from "../lib/sirah/legacy-registrations";

const none = new Set<string>();

test("order registration ids skip orders without a registration", () => {
  assert.deepEqual([...orderRegistrationIds([{ registrationId: "r1" }, { registrationId: null }])], ["r1"]);
});

test("a custom-link order's registration is not legacy", () => {
  const ids = orderRegistrationIds([{ registrationId: "custom" }]);
  assert.deepEqual(legacyRegistrationsOf([{ id: "custom" }], none, ids), []);
});

test("a current-pricing registration is not legacy, with or without an order", () => {
  assert.deepEqual(legacyRegistrationsOf([{ id: "current" }], new Set(["current"]), none), []);
});

test("a registration no Sīrah order references stays legacy", () => {
  const rows = [{ id: "old" }, { id: "custom" }, { id: "current" }];
  assert.deepEqual(legacyRegistrationsOf(rows, new Set(["current"]), new Set(["custom"])), [{ id: "old" }]);
  assert.deepEqual(legacyRegistrationsOf([{ id: "old" }], none, orderRegistrationIds([{ registrationId: null }])), [{ id: "old" }]);
});
