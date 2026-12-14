/* Run: node --import tsx --test scripts/test-handin-link.ts */
import assert from "node:assert/strict";
import test from "node:test";
import { checkHandinLink } from "../lib/classwork/handin-link";
import { navFor, STUDENT_ACCOUNT_HREF } from "../lib/app/nav";
import { FEES_HREF } from "../lib/today/fees";

// The form tests render components that import CSS modules: map each class to its own name.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const Module = require("node:module") as { _extensions: Record<string, (m: { exports: unknown }, filename: string) => void> };
Module._extensions[".css"] = (m, filename) => {
  m.exports = filename.endsWith(".module.css") ? new Proxy({}, { get: (_, key) => (key === "__esModule" ? false : String(key)) }) : {};
};

test("a Google Docs or Drive link is accepted and recognised; https:// is added when missing", () => {
  assert.deepEqual(checkHandinLink("  https://docs.google.com/document/d/abc/edit  "), { ok: true, link: "https://docs.google.com/document/d/abc/edit", google: true });
  assert.deepEqual(checkHandinLink("drive.google.com/file/d/abc/view"), { ok: true, link: "https://drive.google.com/file/d/abc/view", google: true });
});

test("an empty field is fine; another https link is accepted but not marked as Google", () => {
  assert.deepEqual(checkHandinLink(""), { ok: true, link: null, google: false });
  assert.deepEqual(checkHandinLink("https://example.com/my-work"), { ok: true, link: "https://example.com/my-work", google: false });
});

test("anything that is not a plain https link is refused", () => {
  for (const bad of ["not a link", "http://docs.google.com/document/d/abc", "javascript:alert(1)", "https://user:pw@docs.google.com/x", "localhost", `https://docs.google.com/${"a".repeat(1100)}`]) {
    assert.equal(checkHandinLink(bad).ok, false, bad);
  }
});

test("a student's My account opens the account page on Payments & subscription, not the Overview", () => {
  const account = navFor("student", "student").find((item) => item.id === "account");
  assert.equal(account?.href, STUDENT_ACCOUNT_HREF);
  assert.equal(STUDENT_ACCOUNT_HREF, "/dashboard#payments");
  assert.equal(FEES_HREF, STUDENT_ACCOUNT_HREF);
});

test("the hand-in form has no typed-notes box: files or a Google Docs link, with the sharing instruction", async () => {
  const { createElement } = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { TaskPanel } = await import("../components/classwork/task-panel");
  const { studentTaskFixture } = await import("../lib/classwork/fixtures");
  const actions = { submit: async () => ({}), reply: async () => ({ ok: false as const, error: "" }), audioHref: () => "" };
  const html = renderToStaticMarkup(createElement(TaskPanel, { data: studentTaskFixture(new Date(), "not_started"), actions }));
  assert.doesNotMatch(html, /<textarea/);
  assert.doesNotMatch(html, /name="answer"/);
  assert.match(html, /Upload documents/);
  assert.match(html, /Drag files here/);
  assert.match(html, /name="link"/);
  assert.match(html, /Anyone with the link/);
});

test("work handed in earlier with typed notes still shows them to the student, beside a shared link", async () => {
  const { createElement } = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { TaskPanel } = await import("../components/classwork/task-panel");
  const { studentTaskFixture } = await import("../lib/classwork/fixtures");
  const data = studentTaskFixture(new Date(), "revise");
  assert.ok(data.submission);
  data.submission.answer = "My earlier typed notes";
  data.submission.link = "https://docs.google.com/document/d/abc/edit";
  const actions = { submit: async () => ({}), reply: async () => ({ ok: false as const, error: "" }), audioHref: () => "" };
  const html = renderToStaticMarkup(createElement(TaskPanel, { data, actions }));
  assert.match(html, /My earlier typed notes/);
  assert.match(html, /href="https:\/\/docs.google.com\/document\/d\/abc\/edit"/);
});
