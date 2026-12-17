import { test } from "node:test";
import assert from "node:assert/strict";
import { navFor } from "../lib/app/nav";
import { applyLaunchGates, featureOpen, isLearnerOnly } from "../lib/app/launch-flags";

/* The launch gate is presentation only: with NEXT_PUBLIC_TGA_OPEN_FEATURES
 * unset, Messages is Coming soon for every role, Super Admin and Managers
 * included. Students and sponsors also see Coming soon for The Majlis, Members,
 * Review and the sponsor area. Teachers see Coming soon for The Majlis,
 * Members and Review; only the team (Super Admin, Manager, Community Lead) gets
 * The Majlis and Members, and only Super Admin and Managers keep Review.
 * Teachers keep Sponsorship. */

test("learners (students and sponsors) are gated by default", () => {
  delete process.env.NEXT_PUBLIC_TGA_OPEN_FEATURES;
  assert.equal(isLearnerOnly(["student"]), true);
  assert.equal(isLearnerOnly(["student", "sponsor"]), true);
  for (const feature of ["majlis", "members", "sponsor", "messages", "review"] as const) {
    assert.equal(featureOpen(feature, ["student"]), false);
    assert.equal(featureOpen(feature, ["sponsor"]), false);
  }
});

test("Messages is Coming soon for every role, Super Admin and Managers included", () => {
  delete process.env.NEXT_PUBLIC_TGA_OPEN_FEATURES;
  for (const views of [["student"], ["sponsor"], ["teacher"], ["super_admin"], ["super_admin", "student"], ["manager"], ["manager", "teacher"], ["community_lead"]] as const) {
    assert.equal(featureOpen("messages", views), false, views.join(","));
  }
});

test("the team keeps The Majlis, Members and Sponsorship, even when viewing as a student", () => {
  for (const views of [["super_admin", "student"], ["manager"], ["community_lead", "student", "sponsor"], ["manager", "teacher"]] as const) {
    assert.equal(isLearnerOnly(views), false);
    assert.equal(featureOpen("majlis", views), true);
    assert.equal(featureOpen("members", views), true);
    assert.equal(featureOpen("sponsor", views), true);
  }
});

test("Review stays live for Super Admin and Managers, and is Coming soon for teachers", () => {
  for (const views of [["super_admin"], ["super_admin", "student"], ["manager"], ["manager", "teacher"]] as const) {
    assert.equal(featureOpen("review", views), true, views.join(","));
  }
  for (const views of [["teacher"], ["teacher", "sponsor"], ["community_lead"]] as const) {
    assert.equal(featureOpen("review", views), false, views.join(","));
  }
});

test("a teacher sees The Majlis, Members, Messages and Review as Coming soon", () => {
  for (const views of [["teacher"], ["teacher", "sponsor"]] as const) {
    assert.equal(featureOpen("majlis", views), false);
    assert.equal(featureOpen("members", views), false);
    assert.equal(featureOpen("messages", views), false);
    assert.equal(featureOpen("review", views), false);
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

test("a Super Admin's and a Manager's nav is unchanged: Review stays live", () => {
  for (const view of ["super_admin", "manager"] as const) {
    const nav = navFor(view, view);
    assert.deepEqual(applyLaunchGates(nav, [view, "student"]), nav);
    assert.equal(nav.find((item) => item.id === "review")?.soon, undefined);
  }
});

test("a teacher's nav: The Majlis, Messages, Members and Review are Coming soon", () => {
  const nav = applyLaunchGates(navFor("teacher", "teacher"), ["teacher"]);
  assert.equal(nav.find((item) => item.id === "messages")?.soon, true);
  assert.equal(nav.find((item) => item.id === "messages")?.primary, false);
  assert.equal(nav.find((item) => item.id === "review")?.soon, true);
  assert.equal(nav.find((item) => item.id === "review")?.primary, false);
  assert.deepEqual(nav.filter((item) => item.soon).map((item) => item.id).sort(), ["majlis", "members", "messages", "review"]);
  assert.equal(nav.find((item) => item.id === "majlis")?.primary, false);
  assert.equal(nav.find((item) => item.id === "account")?.href, "/account/profile");
});

test("Earnings is live for a revenue-partner teacher and a Super Admin, and absent for other teachers", () => {
  const earnings = (views: Parameters<typeof applyLaunchGates>[1], allowed = true) =>
    applyLaunchGates(navFor("teacher", views[0], { earnings: allowed }), views).find((item) => item.id === "earnings");
  assert.equal(earnings(["teacher"])?.soon, undefined);
  assert.equal(earnings(["manager", "teacher"])?.soon, undefined);
  assert.equal(earnings(["super_admin", "teacher"])?.soon, undefined);
  // A teacher who is not a revenue partner gets no Earnings door at all.
  assert.equal(earnings(["teacher"], false), undefined);
});
