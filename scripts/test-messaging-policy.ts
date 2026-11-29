import assert from "node:assert/strict";
import { test } from "node:test";
import { mayAccessDirectConversation, type PolicyMember } from "../lib/messaging/policy";

const student: PolicyMember = { principalId: "student", role: "STUDENT", active: true, cohorts: ["A"] };
const teacher: PolicyMember = { principalId: "teacher", role: "TEACHER", active: true, cohorts: ["A"] };
test("eligible teacher and student may access their own direct thread", () => {
  assert.equal(mayAccessDirectConversation("teacher", "A", [student, teacher]), true);
  assert.equal(mayAccessDirectConversation("student", "A", [student, teacher]), true);
  assert.equal(mayAccessDirectConversation("stranger", "A", [student, teacher]), false);
});
test("eligibility and assignment are rechecked on every access", () => {
  assert.equal(mayAccessDirectConversation("teacher", "A", [{ ...student, cohorts: [] }, teacher]), false);
  assert.equal(mayAccessDirectConversation("student", "A", [student, { ...teacher, cohorts: ["B"] }]), false);
  assert.equal(mayAccessDirectConversation("student", "A", [student, { ...teacher, active: false }]), false);
});
test("managers and super admins have all-cohort scope; invalid membership is denied", () => {
  for (const role of ["MANAGER", "SUPER_ADMIN"] as const) assert.equal(mayAccessDirectConversation("student", "A", [student, { ...teacher, role, cohorts: [] }]), true);
  assert.equal(mayAccessDirectConversation("student", "A", [student, student]), false);
  assert.equal(mayAccessDirectConversation("student", "A", [student, teacher, { ...teacher, principalId: "third" }]), false);
});
