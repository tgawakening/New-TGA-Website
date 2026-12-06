import { test } from "node:test";
import assert from "node:assert/strict";
import { KNOWLEDGE } from "../lib/mushir/knowledge";
import { audiencesFor, guestDocs, visibleDocs } from "../lib/mushir/audience";
import { retrieve } from "../lib/mushir/retrieve";
import { isDeenQuestion, DEFERRAL_REPLY, GUEST_DEFERRAL_REPLY, GUEST_UNKNOWN_REPLY, UNKNOWN_REPLY } from "../lib/mushir/guardrails";
import { askMushir, askMushirGuest, systemPrompt, topicsFor, type MushirDeps } from "../lib/mushir/answer";
import { reserve, type UsageStore } from "../lib/mushir/usage";
import { openAICompatibleProvider, type ChatProvider, type ChatRequest } from "../lib/mushir/provider";
import { mushirConfig } from "../lib/mushir/config";
import { interpretModelText, streamingView } from "../lib/mushir/model-text";
import { parseMarkdown, plainText, safeHref } from "../lib/mushir/markdown";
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
  assert.equal(top("how do I return marked work to students", visibleDocs(KNOWLEDGE, TEACHER)), "teacher-review-soon");
  assert.equal(top("how do I return marked work to students", visibleDocs(KNOWLEDGE, MANAGER)), "teacher-review");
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

/* ── NO_ANSWER never reaches the reader ────────────────── */

test("NO_ANSWER alone, or leading a reply, becomes the standard unknown reply", async () => {
  for (const text of ["NO_ANSWER", "NO_ANSWER.", " **NO_ANSWER**", "NO_ANSWER\n\nOpen Classes and press Join [1]."]) {
    const r = await askMushir({ question: "how do I join my class" }, ctx(STUDENT), deps({ provider: fakeProvider(text).provider }).d);
    assert.equal(r.mode, "unknown", text);
    assert.equal(r.reply, UNKNOWN_REPLY);
  }
});

test("NO_ANSWER inside a real answer is removed and the help is kept", async () => {
  for (const text of ["Open Classes and press Join [1]. NO_ANSWER", "Open Classes and press Join [1].\n\nNO_ANSWER", "Open Classes (NO_ANSWER) and press Join [1]."]) {
    const r = await askMushir({ question: "how do I join my class" }, ctx(STUDENT), deps({ provider: fakeProvider(text).provider }).d);
    assert.equal(r.mode, "llm", text);
    assert.ok(!r.reply.includes("NO_ANSWER"), r.reply);
    assert.match(r.reply, /Open Classes/);
  }
  assert.deepEqual(interpretModelText("[1] NO_ANSWER"), { kind: "unknown" });
  assert.deepEqual(interpretModelText("DEFER"), { kind: "defer" });
});

test("the system prompt asks for the sentinel alone, never with an answer", () => {
  const p = systemPrompt(["student"], [KNOWLEDGE[0]]);
  assert.match(p, /single word NO_ANSWER and nothing else/);
  assert.match(p, /Never write NO_ANSWER together with an answer/);
});

/* ── streaming ────────────────────────────────────────── */

function streamingProvider(chunks: string[], opts: { failAfter?: number } = {}) {
  const calls = { complete: 0, stream: 0 };
  const provider: ChatProvider = {
    async complete() {
      calls.complete++;
      return { text: chunks.join(""), usage: { promptTokens: 1, completionTokens: 1 } };
    },
    async stream(_request, onDelta) {
      calls.stream++;
      chunks.forEach((c, i) => {
        if (opts.failAfter !== undefined && i >= opts.failAfter) throw new Error("connection reset");
        onDelta(c);
      });
      return { text: chunks.join(""), usage: { promptTokens: 300, completionTokens: 40 } };
    },
  };
  return { provider, calls };
}

test("a streamed answer is shown clean as it arrives; usage is recorded once it completes", async () => {
  const fake = streamingProvider(["Open ", "**Classes** and ", "press Join [", "1]. It opens ", "10 minutes before [1]."]);
  const { d, store, logs } = deps({ provider: fake.provider });
  const seen: string[] = [];
  const r = await askMushir({ question: "how do I join my zoom class?" }, ctx(STUDENT), d, { onText: (t) => seen.push(t) });
  assert.equal(fake.calls.stream, 1);
  assert.equal(fake.calls.complete, 0);
  assert.ok(seen.length >= 3);
  assert.ok(seen.every((t) => !/\[|NO_ANSWER/.test(t)), JSON.stringify(seen));
  assert.equal(seen.at(-1), "Open **Classes** and press Join. It opens 10 minutes before.");
  assert.equal(r.mode, "llm");
  assert.equal(r.reply, "Open **Classes** and press Join. It opens 10 minutes before.");
  const row = store.rows.get("user-1|2026-12-04");
  assert.equal(row?.count, 1);
  assert.equal(row?.promptTokens, 300);
  assert.equal(row?.completionTokens, 40);
  assert.equal(logs.at(-1)?.outcome, "ok");
  assert.equal(logs.at(-1)?.completionTokens, 40);
});

test("a streamed NO_ANSWER is never shown, even in pieces", async () => {
  const seen: string[] = [];
  const r = await askMushir({ question: "how do I join my class" }, ctx(STUDENT), deps({ provider: streamingProvider(["N", "O_", "ANS", "WER", "."]).provider }).d, { onText: (t) => seen.push(t) });
  assert.deepEqual(seen, []);
  assert.equal(r.mode, "unknown");
  assert.equal(streamingView("Here is how. NO_ANSWER"), "Here is how.");
  assert.equal(streamingView("Here is how. NO_ANS"), "Here is how.");
});

test("streaming keeps the caps: guided answers, deferrals and caps never stream", async () => {
  const fake = streamingProvider(["x [1]"]);
  const seen: string[] = [];
  const onText = (t: string) => seen.push(t);
  await askMushir({ question: "Is it permissible to combine prayers?" }, ctx(STUDENT), deps({ provider: fake.provider }).d, { onText });
  await askMushir({ topicId: "student-join-class" }, ctx(STUDENT), deps({ provider: fake.provider }).d, { onText });
  const capped = deps({ provider: fake.provider, llm: { enabled: true, model: "m", perUserDaily: 0, globalDaily: 500, maxOutputTokens: 400, temperature: 0.3 } });
  const r = await askMushir({ question: "how do I join my class" }, ctx(STUDENT), capped.d, { onText });
  assert.equal(r.mode, "limit");
  assert.equal(fake.calls.stream, 0);
  assert.deepEqual(seen, []);
});

test("a stream that fails part-way falls back to guided help and refunds the day's count", async () => {
  const { d, store, logs } = deps({ provider: streamingProvider(["Open Classes ", "and press", " Join [1]."], { failAfter: 2 }).provider });
  const r = await askMushir({ question: "how do I join my class" }, ctx(STUDENT), d, { onText: () => {} });
  assert.equal(r.mode, "guided");
  assert.equal(store.rows.get("user-1|2026-12-04")?.count, 0);
  assert.equal(logs.at(-1)?.outcome, "error");
});

function sse(events: unknown[]) {
  const text = events.map((e) => `data: ${typeof e === "string" ? e : JSON.stringify(e)}\n\n`).join("");
  // Split mid-line to prove the reader buffers across chunks.
  const bytes = new TextEncoder().encode(text);
  return new ReadableStream<Uint8Array>({
    start(c) {
      for (let i = 0; i < bytes.length; i += 7) c.enqueue(bytes.slice(i, i + 7));
      c.close();
    },
  });
}

test("OpenAI-compatible provider streams: deltas in order, usage from the final chunk", async () => {
  process.env.MUSHIR_LLM_API_KEY = "test-key-not-real-456";
  const bodies: Record<string, unknown>[] = [];
  const f = (async (_url: string, init: RequestInit) => {
    bodies.push(JSON.parse(String(init.body)));
    return new Response(sse([{ choices: [{ delta: { content: "Hel" } }] }, { choices: [{ delta: { content: "lo" } }] }, { choices: [], usage: { prompt_tokens: 12, completion_tokens: 2 } }, "[DONE]"]), { status: 200 });
  }) as unknown as typeof fetch;
  const p = openAICompatibleProvider({ baseUrl: "https://llm.example.com/v1", model: "m-1", timeoutMs: 5000 }, f);
  const pieces: string[] = [];
  const out = await p.stream!({ messages: [{ role: "user", content: "hi" }], maxOutputTokens: 400, temperature: 0.3 }, (c) => pieces.push(c));
  assert.deepEqual(pieces, ["Hel", "lo"]);
  assert.deepEqual(out, { text: "Hello", usage: { promptTokens: 12, completionTokens: 2 } });
  assert.equal(bodies[0].stream, true);
  assert.equal(bodies[0].max_tokens, 400);
  assert.deepEqual(bodies[0].stream_options, { include_usage: true });
});

test("provider stream: retries once without stream_options on a 400, and estimates usage it isn't given", async () => {
  process.env.MUSHIR_LLM_API_KEY = "test-key-not-real-789";
  const bodies: Record<string, unknown>[] = [];
  const f = (async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    bodies.push(body);
    if (body.stream_options) return new Response("{}", { status: 400 });
    return new Response(sse([{ choices: [{ delta: { content: "Open Classes." } }] }, "[DONE]"]), { status: 200 });
  }) as unknown as typeof fetch;
  const p = openAICompatibleProvider({ baseUrl: "https://llm.example.com/v1", model: "m-1", timeoutMs: 5000 }, f);
  const out = await p.stream!({ messages: [{ role: "user", content: "x".repeat(400) }], maxOutputTokens: 400, temperature: 0.3 }, () => {});
  assert.equal(bodies.length, 2);
  assert.equal(out.text, "Open Classes.");
  assert.deepEqual(out.usage, { promptTokens: 100, completionTokens: 4 });

  const bad = openAICompatibleProvider({ baseUrl: "https://llm.example.com/v1", model: "m-1", timeoutMs: 5000 }, (async () => new Response("nope", { status: 500 })) as unknown as typeof fetch);
  await assert.rejects(() => bad.stream!({ messages: [], maxOutputTokens: 10, temperature: 0 }, () => {}), /HTTP 500/);
});

/* ── markdown in answers ──────────────────────────────── */

test("markdown: bold, emphasis, lists and safe links become tokens; no raw markers remain", () => {
  const blocks = parseMarkdown("Open **Classes** and *press* Join.\n\n- See [My account](/account)\n- Email [us](mailto:team@example.com)");
  assert.deepEqual(blocks[0], {
    t: "p",
    c: [{ t: "text", v: "Open " }, { t: "strong", c: [{ t: "text", v: "Classes" }] }, { t: "text", v: " and " }, { t: "em", c: [{ t: "text", v: "press" }] }, { t: "text", v: " Join." }],
  });
  assert.equal(blocks[1].t, "ul");
  assert.equal(plainText("Open **Classes** and press Join. **unfinished"), "Open Classes and press Join. unfinished");
  assert.equal(plainText("## Joining\nUse `Classes`."), "Joining\n\nUse Classes.");
});

test("markdown: only app paths, https and mailto links render; anything else stays text", () => {
  assert.equal(safeHref("/classes"), "/classes");
  assert.equal(safeHref("https://example.com/x"), "https://example.com/x");
  assert.equal(safeHref("mailto:a@b.com"), "mailto:a@b.com");
  for (const bad of ["javascript:alert(1)", "//evil.example", "http://plain.example", "data:text/html,hi"]) assert.equal(safeHref(bad), null, bad);
  const [p] = parseMarkdown("Try [this](javascript:alert(1)) <b>now</b>");
  assert.deepEqual(p, { t: "p", c: [{ t: "text", v: "Try this <b>now</b>" }] });
  // Underscores in words and maths are not emphasis.
  assert.deepEqual(parseMarkdown("snake_case 2*3*4"), [{ t: "p", c: [{ t: "text", v: "snake_case 2*3*4" }] }]);
});

/* ── guest mode (login and password pages) ─────────────── */

test("guests see only the public guest notes, and signed-in viewers never get them", () => {
  const guest = guestDocs(KNOWLEDGE);
  assert.deepEqual(guest.map((d) => d.id).sort(), ["guest-contact", "guest-forgot-password", "guest-register", "guest-sign-in", "guest-teacher-sign-in"]);
  for (const doc of guest) assert.deepEqual(doc.audiences, ["guest"]);
  const allViews: AppView[] = ["student", "teacher", "sponsor", "super_admin", "manager", "community_lead"];
  assert.equal(visibleDocs(KNOWLEDGE, allViews).some((d) => d.audiences.includes("guest")), false);
  const contact = guest.find((d) => d.id === "guest-contact");
  assert.ok(contact?.links?.some((l) => l.href === "mailto:globalawakeningchannel@gmail.com"));
});

test("a guest gets guided answers only: chips, retrieval, deferral and fallback", () => {
  assert.equal(askMushirGuest({ topicId: "guest-forgot-password" }, KNOWLEDGE).mode, "guided");
  const signIn = askMushirGuest({ question: "how do I log in?" }, KNOWLEDGE);
  assert.equal(signIn.mode, "guided");
  assert.equal(signIn.sources[0]?.id, "guest-sign-in");
  assert.equal(askMushirGuest({ question: "I forgot my password" }, KNOWLEDGE).sources[0]?.id, "guest-forgot-password");
  assert.equal(askMushirGuest({ question: "where do teachers sign in?" }, KNOWLEDGE).sources[0]?.id, "guest-teacher-sign-in");
  assert.equal(askMushirGuest({ question: "I don't have an account, how do I register?" }, KNOWLEDGE).sources[0]?.id, "guest-register");
  const deen = askMushirGuest({ question: "Is it haram to listen to music?" }, KNOWLEDGE);
  assert.equal(deen.reply, GUEST_DEFERRAL_REPLY);
  const unknown = askMushirGuest({ question: "write me a poem about the moon" }, KNOWLEDGE);
  assert.equal(unknown.reply, GUEST_UNKNOWN_REPLY);
  assert.equal(unknown.links?.[0]?.href, "mailto:globalawakeningchannel@gmail.com");
});

test("a guest can never reach a signed-in topic, even by id", () => {
  for (const id of ["student-payments", "teacher-earnings", "staff-payments", "super-access", "sign-in"]) {
    const reply = askMushirGuest({ topicId: id }, KNOWLEDGE);
    assert.equal(reply.mode, "unknown");
    assert.equal(reply.sources.length, 0);
  }
  const reply = askMushirGuest({ question: "how do I see my payments and receipts?" }, KNOWLEDGE);
  assert.ok(reply.sources.every((s) => s.id.startsWith("guest-")));
});

test("askMushirGuest takes no provider: it cannot call the model, even with MUSHIR_ENABLED", () => {
  // Its signature is (input, docs): there is no provider, store or viewer to pass.
  assert.equal(askMushirGuest.length, 2);
  process.env.MUSHIR_ENABLED = "true";
  try {
    const reply = askMushirGuest({ question: "how do I sign in?" }, KNOWLEDGE);
    assert.notEqual(reply.mode, "llm");
  } finally {
    delete process.env.MUSHIR_ENABLED;
  }
});
