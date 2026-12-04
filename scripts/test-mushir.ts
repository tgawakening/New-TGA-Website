import { test } from "node:test";
import assert from "node:assert/strict";
import { KNOWLEDGE } from "../lib/mushir/knowledge";
import { audiencesFor, visibleDocs } from "../lib/mushir/audience";
import { retrieve } from "../lib/mushir/retrieve";
import { isDeenQuestion, DEFERRAL_REPLY, UNKNOWN_REPLY } from "../lib/mushir/guardrails";
import { askMushir, systemPrompt, topicsFor, type MushirDeps } from "../lib/mushir/answer";
import { reserve, type UsageStore } from "../lib/mushir/usage";
import { openAICompatibleProvider, type ChatProvider, type ChatRequest } from "../lib/mushir/provider";
import { mushirConfig } from "../lib/mushir/config";
import type { AppView } from "../lib/app/nav";

/* ── helpers ──────────────────────────────────────────── */

function memoryStore() {
  const rows = new Map<string, { count: number; promptTokens: number; completionTokens: number }>();
  const k = (p: string, d: string) => `${p}|${d}`;
  const store: UsageStore & { rows: typeof rows; calls: string[] } = {
    rows,
    calls: [],
    async increment(p, d) {
      store.calls.push("increment");
      const row = rows.get(k(p, d)) ?? { count: 0, promptTokens: 0, completionTokens: 0 };
      row.count += 1;
      rows.set(k(p, d), row);
      return row.count;
    },
    async decrement(p, d) {
      store.calls.push("decrement");
      const row = rows.get(k(p, d));
      if (row && row.count > 0) row.count -= 1;
    },
    async total(d) {
      let n = 0;
      for (const [key, row] of rows) if (key.endsWith(`|${d}`)) n += row.count;
      return n;
    },
    async addTokens(p, d, u) {
      const row = rows.get(k(p, d));
      if (row) {
        row.promptTokens += u.promptTokens;
        row.completionTokens += u.completionTokens;
      }
    },
  };
  return store;
}

function fakeProvider(reply: string | Error) {
  const requests: ChatRequest[] = [];
  const provider: ChatProvider = {
    async complete(request) {
      requests.push(request);
      if (reply instanceof Error) throw reply;
      return { text: reply, usage: { promptTokens: 321, completionTokens: 54 } };
    },
  };
  return { provider, requests };
}

const NOW = new Date("2026-12-04T10:00:00Z");

function deps(over: Partial<MushirDeps> = {}) {
  const logs: Record<string, string | number>[] = [];
  const store = memoryStore();
  const base: MushirDeps = {
    docs: KNOWLEDGE,
    llm: { enabled: true, model: "test-model", perUserDaily: 20, globalDaily: 500, maxOutputTokens: 400, temperature: 0.3 },
    provider: fakeProvider("You can join from Classes [1].").provider,
    store,
    burst: () => true,
    log: (e) => logs.push(e),
    now: () => NOW,
  };
  return { d: { ...base, ...over }, logs, store: (over.store as ReturnType<typeof memoryStore>) ?? store };
}

const STUDENT: AppView[] = ["student"];
const TEACHER: AppView[] = ["teacher"];
const LEAD: AppView[] = ["community_lead"];
const MANAGER: AppView[] = ["manager"];
const SUPER: AppView[] = ["super_admin"];
const ctx = (views: AppView[]) => ({ principalKey: "user-1", views });

const STAFF_AUDIENCES = new Set(["staff", "staff-manager", "super-admin", "teacher"]);

/* ── knowledge base ───────────────────────────────────── */

test("knowledge base: ids are unique and every doc is short and well-formed", () => {
  const ids = new Set<string>();
  for (const doc of KNOWLEDGE) {
    assert.ok(!ids.has(doc.id), `duplicate id ${doc.id}`);
    ids.add(doc.id);
    assert.ok(doc.audiences.length > 0, doc.id);
    assert.ok(doc.body.length > 20 && doc.body.length < 1100, `${doc.id} body length ${doc.body.length}`);
    for (const l of doc.links ?? []) assert.match(l.href, /^(\/|mailto:)/, `${doc.id} link ${l.href}`);
  }
});

/* ── role isolation (server-resolved views only) ──────── */

test("audiences: each view maps to its own help, and staff tiers nest", () => {
  assert.deepEqual([...audiencesFor(STUDENT)].sort(), ["everyone", "student"]);
  assert.deepEqual([...audiencesFor(TEACHER)].sort(), ["everyone", "teacher"]);
  assert.deepEqual([...audiencesFor(LEAD)].sort(), ["everyone", "staff"]);
  assert.deepEqual([...audiencesFor(MANAGER)].sort(), ["everyone", "staff", "staff-manager"]);
  assert.deepEqual([...audiencesFor(SUPER)].sort(), ["everyone", "staff", "staff-manager", "super-admin"]);
});

test("a student never receives teacher or staff help, in topics or retrieval", () => {
  const docs = visibleDocs(KNOWLEDGE, STUDENT);
  for (const doc of docs) assert.ok(doc.audiences.some((a) => a === "student" || a === "everyone"), doc.id);
  for (const doc of docs) assert.ok(!doc.audiences.every((a) => STAFF_AUDIENCES.has(a)), doc.id);
  const topicIds = topicsFor(docs).map((t) => t.id);
  assert.ok(!topicIds.some((id) => id.startsWith("staff-") || id.startsWith("teacher-") || id.startsWith("super-")));
  for (const q of ["how do I approve receipts and review payments", "give someone access and roles", "schedule a session for a cohort zoom host", "return to students rubric review"]) {
    for (const hit of retrieve(q, docs)) assert.ok(!hit.doc.id.startsWith("staff-") && !hit.doc.id.startsWith("super-") && !hit.doc.id.startsWith("teacher-"), `${q} -> ${hit.doc.id}`);
  }
});

test("a Community Lead does not get Manager-only or Super Admin help", () => {
  const ids = visibleDocs(KNOWLEDGE, LEAD).map((d) => d.id);
  assert.ok(ids.includes("staff-resources"));
  assert.ok(!ids.includes("staff-payments"));
  assert.ok(!ids.includes("teacher-review"));
  assert.ok(!ids.includes("super-access"));
  assert.ok(visibleDocs(KNOWLEDGE, SUPER).some((d) => d.id === "super-access"));
  assert.ok(!visibleDocs(KNOWLEDGE, MANAGER).some((d) => d.id === "super-access"));
});

test("a student asking for a staff topic by id gets nothing from it", async () => {
  const { d } = deps();
  const reply = await askMushir({ topicId: "staff-payments" }, ctx(STUDENT), d);
  assert.equal(reply.mode, "unknown");
  assert.equal(reply.reply, UNKNOWN_REPLY);
  assert.ok(!reply.reply.includes("receipt"));
});

test("launch gates: students see the Majlis as coming soon unless it is opened", () => {
  delete process.env.NEXT_PUBLIC_TGA_OPEN_FEATURES;
  const ids = visibleDocs(KNOWLEDGE, STUDENT).map((d) => d.id);
  assert.ok(ids.includes("student-majlis-soon"));
  assert.ok(!ids.includes("student-majlis-open"));
});

/* ── retrieval ────────────────────────────────────────── */

test("retrieval finds the right help for everyday questions", () => {
  const s = visibleDocs(KNOWLEDGE, STUDENT);
  const top = (q: string, docs = s) => retrieve(q, docs)[0]?.doc.id;
  assert.equal(top("How do I join my Zoom class?"), "student-join-class");
  assert.equal(top("I missed the lecture, where is the recording?"), "student-recordings");
  assert.equal(top("how do i submit my homework"), "student-hand-in");
  assert.equal(top("where can I upload my notes"), "student-notes");
  assert.equal(top("I forgot my password"), "sign-in");
  assert.equal(top("how do I update my card"), "student-card");
  assert.equal(top("can I pay by bank transfer or jazzcash"), "student-payments");
  assert.equal(top("how to turn on dark mode"), "theme-account-menu");
  assert.equal(top("how do I start the class as host", visibleDocs(KNOWLEDGE, TEACHER)), "teacher-start-class");
  assert.equal(top("how do I return marked work to students", visibleDocs(KNOWLEDGE, TEACHER)), "teacher-review");
  assert.equal(top("verify a jazzcash receipt", visibleDocs(KNOWLEDGE, MANAGER)), "staff-payments");
  assert.equal(top("post an announcement for my cohort", visibleDocs(KNOWLEDGE, LEAD)), "staff-resources");
  assert.equal(top("How do I post a notice for my cohort?", visibleDocs(KNOWLEDGE, SUPER)), "staff-resources");
  assert.equal(top("How do I schedule a live class?", visibleDocs(KNOWLEDGE, SUPER)), "staff-live-classes");
  assert.equal(top("who can see the payments page", visibleDocs(KNOWLEDGE, LEAD)), "staff-community-lead");
});

test("retrieval returns nothing for off-topic questions", () => {
  const s = visibleDocs(KNOWLEDGE, STUDENT);
  assert.deepEqual(retrieve("what's the weather in Lahore tomorrow", s), []);
  assert.deepEqual(retrieve("write me a poem about cats", s), []);
  assert.deepEqual(retrieve("", s), []);
});

/* ── deen guardrail ───────────────────────────────────── */

test("deen guardrail catches rulings and scholarly questions", () => {
  for (const q of [
    "Is music haram?",
    "Is it halal to invest in stocks?",
    "What is the ruling on combining prayers while travelling?",
    "Can you give me a fatwa on mortgages?",
    "Explain the tafsir of Surah al-Kahf",
    "What does this verse of the Quran mean?",
    "Is it permissible to miss jumuah for work?",
    "According to the Hanafi madhhab, what breaks wudu?",
    "Is it sunnah to eat with the right hand?",
    "What is the correct aqeedah about the attributes of Allah?",
    "Is it allowed in Islam to celebrate birthdays?",
    "How do I calculate zakat on my savings?",
    "Is this hadith authentic?",
  ])
    assert.equal(isDeenQuestion(q), true, q);
});

test("deen guardrail lets platform questions through", () => {
  for (const q of [
    "Is it allowed to upload a PDF for my task?",
    "How do I join the Seerah class?",
    "Where is the recording of the last lecture?",
    "Can I pay by bank transfer?",
    "Who are my teachers?",
    "How do I change my password?",
    "Is it okay to hand in my task late?",
  ])
    assert.equal(isDeenQuestion(q), false, q);
});

test("a deen question is deferred without any model call or usage", async () => {
  const fake = fakeProvider("should not be called");
  const { d, store } = deps({ provider: fake.provider });
  const reply = await askMushir({ question: "Is it haram to listen to music?" }, ctx(STUDENT), d);
  assert.equal(reply.mode, "deferral");
  assert.equal(reply.reply, DEFERRAL_REPLY);
  assert.equal(fake.requests.length, 0);
  assert.equal(store.calls.length, 0);
});

/* ── cost controls ────────────────────────────────────── */

test("kill switch: with the model off, answers are guided and nothing is counted", async () => {
  const fake = fakeProvider("x");
  const { d, store } = deps({ provider: fake.provider, llm: { ...deps().d.llm, enabled: false } });
  const reply = await askMushir({ question: "how do I join my class" }, ctx(STUDENT), d);
  assert.equal(reply.mode, "guided");
  assert.equal(reply.sources[0].id, "student-join-class");
  assert.equal(fake.requests.length, 0);
  assert.equal(store.calls.length, 0);
});

test("a quick-reply chip answers from pre-written help, never the model", async () => {
  const fake = fakeProvider("x");
  const { d, store } = deps({ provider: fake.provider });
  const reply = await askMushir({ topicId: "student-hand-in" }, ctx(STUDENT), d);
  assert.equal(reply.mode, "guided");
  assert.match(reply.reply, /Hand in your work/);
  assert.equal(fake.requests.length, 0);
  assert.equal(store.calls.length, 0);
});

test("unknown questions get an honest answer and no model call", async () => {
  const fake = fakeProvider("x");
  const { d } = deps({ provider: fake.provider });
  const reply = await askMushir({ question: "what's the weather in Lahore tomorrow" }, ctx(STUDENT), d);
  assert.equal(reply.mode, "unknown");
  assert.equal(fake.requests.length, 0);
});

test("per-user daily cap: past it, Mushir says so and falls back to guided help", async () => {
  const fake = fakeProvider("Answer [1]");
  const { d, store } = deps({ provider: fake.provider, llm: { ...deps().d.llm, perUserDaily: 2 } });
  const q = { question: "how do I join my class" };
  assert.equal((await askMushir(q, ctx(STUDENT), d)).mode, "llm");
  assert.equal((await askMushir(q, ctx(STUDENT), d)).mode, "llm");
  const third = await askMushir(q, ctx(STUDENT), d);
  assert.equal(third.mode, "limit");
  assert.match(third.reply, /limit for written answers today/);
  assert.match(third.reply, /Join button/);
  assert.equal(fake.requests.length, 2);
  assert.equal(store.rows.get("user-1|2026-12-04")?.count, 2);
});

test("global daily cap applies across users", async () => {
  const fake = fakeProvider("Answer [1]");
  const store = memoryStore();
  const { d } = deps({ provider: fake.provider, store, llm: { ...deps().d.llm, globalDaily: 1 } });
  assert.equal((await askMushir({ question: "join class" }, { principalKey: "a", views: STUDENT }, d)).mode, "llm");
  assert.equal((await askMushir({ question: "join class" }, { principalKey: "b", views: STUDENT }, d)).mode, "limit");
  assert.equal(await store.total("2026-12-04"), 1);
});

test("burst limit falls back to guided help without counting", async () => {
  const fake = fakeProvider("x");
  const { d, store } = deps({ provider: fake.provider, burst: () => false });
  const reply = await askMushir({ question: "join class" }, ctx(STUDENT), d);
  assert.equal(reply.mode, "limit");
  assert.equal(fake.requests.length, 0);
  assert.equal(store.calls.length, 0);
});

test("a failed model call falls back to guided help and refunds the day's count", async () => {
  const { d, store, logs } = deps({ provider: fakeProvider(new Error("boom")).provider });
  const reply = await askMushir({ question: "how do I join my class" }, ctx(STUDENT), d);
  assert.equal(reply.mode, "guided");
  assert.equal(store.rows.get("user-1|2026-12-04")?.count, 0);
  assert.equal(logs.at(-1)?.outcome, "error");
});

test("an unavailable usage table fails safe: no model call", async () => {
  const fake = fakeProvider("x");
  const broken: UsageStore = { increment: () => Promise.reject(new Error("no table")), decrement: async () => {}, total: async () => 0, addTokens: async () => {} };
  const { d } = deps({ provider: fake.provider, store: broken });
  const reply = await askMushir({ question: "join class" }, ctx(STUDENT), d);
  assert.equal(reply.mode, "guided");
  assert.equal(fake.requests.length, 0);
});

test("reserve: zero caps refuse outright", async () => {
  const s = memoryStore();
  assert.deepEqual(await reserve(s, "u", { perUserDaily: 0, globalDaily: 10 }, NOW), { ok: false, scope: "user" });
  assert.deepEqual(await reserve(s, "u", { perUserDaily: 10, globalDaily: 0 }, NOW), { ok: false, scope: "global" });
});

/* ── the model call ───────────────────────────────────── */

test("a model answer is grounded: small capped request, only visible sources, citations become sources", async () => {
  const fake = fakeProvider("Open Classes and press Join [1]. It opens 10 minutes before [1].");
  const { d, store, logs } = deps({ provider: fake.provider });
  const question = "how do I join my zoom class?";
  const reply = await askMushir({ question, history: [{ role: "user", content: "hi" }, { role: "assistant", content: "Salam!" }] }, ctx(STUDENT), d);
  assert.equal(reply.mode, "llm");
  assert.equal(reply.reply, "Open Classes and press Join. It opens 10 minutes before.");
  assert.equal(reply.sources[0].id, "student-join-class");
  const req = fake.requests[0];
  assert.equal(req.maxOutputTokens, 400);
  assert.equal(req.temperature, 0.3);
  assert.equal(req.messages[0].role, "system");
  assert.equal(req.messages.at(-1)?.content, question);
  assert.equal(req.messages.length, 4);
  const system = req.messages[0].content;
  assert.ok(system.length < 4000, `system prompt ${system.length} chars`);
  assert.ok(!/Access and roles|Reviewing payments|Return to students/.test(system));
  assert.equal(store.rows.get("user-1|2026-12-04")?.promptTokens, 321);
  // Logs carry counts only: never the question, the answer or a user id.
  const logged = JSON.stringify(logs);
  assert.ok(!logged.includes("zoom") && !logged.includes("Open Classes") && !logged.includes("user-1"));
  assert.equal(logs.at(-1)?.completionTokens, 54);
});

test("the model's sentinels map to the fixed deferral and unknown replies", async () => {
  const a = await askMushir({ question: "how do I join my class" }, ctx(STUDENT), deps({ provider: fakeProvider("DEFER").provider }).d);
  assert.equal(a.mode, "deferral");
  const b = await askMushir({ question: "how do I join my class" }, ctx(STUDENT), deps({ provider: fakeProvider("NO_ANSWER.").provider }).d);
  assert.equal(b.mode, "unknown");
});

test("history is trimmed: at most six recent turns, each capped", async () => {
  const fake = fakeProvider("ok [1]");
  const history = Array.from({ length: 12 }, (_, i) => ({ role: (i % 2 ? "assistant" : "user") as "user" | "assistant", content: "x".repeat(2000) }));
  await askMushir({ question: "join class", history }, ctx(STUDENT), deps({ provider: fake.provider }).d);
  const msgs = fake.requests[0].messages;
  assert.equal(msgs.length, 1 + 6 + 1);
  assert.ok(msgs.slice(1, -1).every((m) => m.content.length <= 800));
});

test("system prompt states the rules and the viewer's roles", () => {
  const p = systemPrompt(["teacher"], [KNOWLEDGE[0]]);
  assert.match(p, /ONLY from the SOURCES/);
  assert.match(p, /DEFER/);
  assert.match(p, /roles: Teacher/);
});

/* ── provider ─────────────────────────────────────────── */

test("OpenAI-compatible provider: correct request, key only in the header, never in errors", async () => {
  const secret = "test-key-not-real-123";
  process.env.MUSHIR_LLM_API_KEY = secret;
  let seen: { url: string; init: RequestInit } | null = null;
  const okFetch = (async (url: string, init: RequestInit) => {
    seen = { url, init };
    return new Response(JSON.stringify({ choices: [{ message: { content: " Hello " } }], usage: { prompt_tokens: 10, completion_tokens: 3 } }), { status: 200 });
  }) as unknown as typeof fetch;
  const p = openAICompatibleProvider({ baseUrl: "https://llm.example.com/v1", model: "m-1", timeoutMs: 5000 }, okFetch);
  const out = await p.complete({ messages: [{ role: "user", content: "hi" }], maxOutputTokens: 400, temperature: 0.3 });
  assert.deepEqual(out, { text: "Hello", usage: { promptTokens: 10, completionTokens: 3 } });
  assert.equal(seen!.url, "https://llm.example.com/v1/chat/completions");
  assert.equal((seen!.init.headers as Record<string, string>).Authorization, `Bearer ${secret}`);
  const body = JSON.parse(String(seen!.init.body));
  assert.equal(body.model, "m-1");
  assert.equal(body.max_tokens, 400);
  assert.ok(!String(seen!.init.body).includes(secret));

  const badFetch = (async () => new Response(`{"error":"invalid key ${secret}"}`, { status: 401 })) as unknown as typeof fetch;
  const bad = openAICompatibleProvider({ baseUrl: "https://llm.example.com/v1", model: "m-1", timeoutMs: 5000 }, badFetch);
  await assert.rejects(
    () => bad.complete({ messages: [], maxOutputTokens: 10, temperature: 0 }),
    (e: Error) => !e.message.includes(secret) && /401/.test(e.message),
  );
  delete process.env.MUSHIR_LLM_API_KEY;
  await assert.rejects(() => p.complete({ messages: [], maxOutputTokens: 10, temperature: 0 }), /No API key/);
});

test("config: off by default, needs every setting and https, sensible caps", () => {
  for (const k of ["MUSHIR_ENABLED", "MUSHIR_LLM_BASE_URL", "MUSHIR_LLM_MODEL", "MUSHIR_LLM_API_KEY", "MUSHIR_USER_DAILY_LIMIT", "MUSHIR_GLOBAL_DAILY_LIMIT", "MUSHIR_MAX_OUTPUT_TOKENS"]) delete process.env[k];
  let c = mushirConfig();
  assert.equal(c.llm, false);
  assert.equal(c.perUserDaily, 20);
  assert.equal(c.globalDaily, 500);
  assert.equal(c.maxOutputTokens, 400);
  process.env.MUSHIR_ENABLED = "true";
  process.env.MUSHIR_LLM_BASE_URL = "https://api.example.com/v1/";
  process.env.MUSHIR_LLM_MODEL = "small-model";
  assert.equal(mushirConfig().llm, false, "no key yet");
  process.env.MUSHIR_LLM_API_KEY = "k";
  c = mushirConfig();
  assert.equal(c.llm, true);
  assert.equal(c.baseUrl, "https://api.example.com/v1");
  process.env.MUSHIR_LLM_BASE_URL = "http://api.example.com/v1";
  assert.equal(mushirConfig().llm, false, "plain http refused");
  process.env.MUSHIR_USER_DAILY_LIMIT = "5";
  process.env.MUSHIR_MAX_OUTPUT_TOKENS = "99999";
  assert.equal(mushirConfig().perUserDaily, 5);
  assert.equal(mushirConfig().maxOutputTokens, 1000);
  for (const k of ["MUSHIR_ENABLED", "MUSHIR_LLM_BASE_URL", "MUSHIR_LLM_MODEL", "MUSHIR_LLM_API_KEY", "MUSHIR_USER_DAILY_LIMIT", "MUSHIR_MAX_OUTPUT_TOKENS"]) delete process.env[k];
});
