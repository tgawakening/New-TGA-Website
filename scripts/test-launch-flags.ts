import { test } from "node:test";
import assert from "node:assert/strict";
import { navFor } from "../lib/app/nav";
import { applyLaunchGates, featureOpen, isLearnerOnly } from "../lib/app/launch-flags";

/* The launch gate is presentation only: with NEXT_PUBLIC_TGA_OPEN_FEATURES
 * unset, students and sponsors see Coming soon for The Majlis, Members,
 * Messages and the sponsor area. The Majlis, Members and Messages are not
 * launched yet, so teachers see Coming soon for them too; only the team (Super
 * Admin, Manager, Community Lead) gets them. Teachers keep Sponsorship. */

test("learners (students and sponsors) are gated by default", () => {
  delete process.env.NEXT_PUBLIC_TGA_OPEN_FEATURES;
  assert.equal(isLearnerOnly(["student"]), true);
  assert.equal(isLearnerOnly(["student", "sponsor"]), true);
  for (const feature of ["majlis", "members", "sponsor", "messages"] as const) {
    assert.equal(featureOpen(feature, ["student"]), false);
    assert.equal(featureOpen(feature, ["sponsor"]), false);
  }
});

test("the team keeps every feature, even when viewing as a student", () => {
  for (const views of [["super_admin", "student"], ["manager"], ["community_lead", "student", "sponsor"], ["manager", "teacher"]] as const) {
    assert.equal(isLearnerOnly(views), false);
    assert.equal(featureOpen("majlis", views), true);
    assert.equal(featureOpen("members", views), true);
    assert.equal(featureOpen("sponsor", views), true);
    assert.equal(featureOpen("messages", views), true);
  }
});

test("a teacher sees The Majlis, Members and Messages as Coming soon, like students", () => {
  for (const views of [["teacher"], ["teacher", "sponsor"]] as const) {
    assert.equal(featureOpen("majlis", views), false);
    assert.equal(featureOpen("members", views), false);
    assert.equal(featureOpen("messages", views), false);
    assert.equal(featureOpen("sponsor", views), true);
  }
});

test("a student's nav lists Majlis, Messages and Members last, as Coming soon, never as tabs or with badges", () => {
  const nav = applyLaunchGates(navFor("student", "student").map((item) => (item.id === "majlis" ? { ...item, badge: 3 } : item)), ["student"]);
  const soon = nav.filter((item) => item.soon).map((item) => item.id);
  assert.deepEqual(soon, ["majlis", "messages", "members"]);
  assert.deepEqual(nav.slice(-3).map((item) => item.id), ["majlis", "messages", "members"]);
  for (const item of nav.filter((i) => i.soon)) {
    assert.equal(item.primary, false);
    assert.equal(item.badge, undefined);
  }
  // Classes, recordings, tasks and live sessions stay first-class.
  assert.deepEqual(nav.filter((item) => item.primary).map((item) => item.id), ["today", "live", "classroom"]);
});

test("a staff member's nav is unchanged", () => {
  const nav = navFor("super_admin", "super_admin");
  assert.deepEqual(applyLaunchGates(nav, ["super_admin", "student"]), nav);
});

test("a teacher's nav: The Majlis, Messages and Members are Coming soon", () => {
  const nav = applyLaunchGates(navFor("teacher", "teacher"), ["teacher"]);
  assert.equal(nav.find((item) => item.id === "messages")?.soon, true);
  assert.equal(nav.find((item) => item.id === "messages")?.primary, false);
  assert.deepEqual(nav.filter((item) => item.soon).map((item) => item.id).sort(), ["majlis", "members", "messages"]);
  assert.equal(nav.find((item) => item.id === "majlis")?.primary, false);
  assert.equal(nav.find((item) => item.id === "account")?.href, "/account/profile");
});
