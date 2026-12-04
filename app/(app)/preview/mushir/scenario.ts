import "server-only";
import { KNOWLEDGE } from "@/lib/mushir/knowledge";
import { askMushir, type MushirDeps } from "@/lib/mushir/answer";
import type { ChatProvider } from "@/lib/mushir/provider";
import type { UsageStore } from "@/lib/mushir/usage";
import type { AppView } from "@/lib/app/nav";

/* Design preview only. Runs Mushir's REAL pipeline (knowledge base, role
 * filter, retrieval, deen guardrail, caps) with a stand-in for the model, so
 * no network call is made and no key is needed. The stand-in "model" answers
 * from the first source it is given, the way a grounded model would. */

const standIn: ChatProvider = {
  async complete({ messages }) {
    const system = messages[0]?.content ?? "";
    const first = system.split("SOURCES:\n")[1]?.split("\n\n")[0] ?? "";
    const body = first.split("\n").slice(1).filter((l) => !l.startsWith("Links:")).join(" ");
    const sentences = body.match(/[^.!?]+[.!?]+/g) ?? [body];
    return { text: `${sentences.slice(0, 3).join("").trim()} [1]`, usage: { promptTokens: 0, completionTokens: 0 } };
  },
};

const noStore = (used: number): UsageStore => {
  let n = used;
  return { increment: async () => ++n, decrement: async () => void n--, total: async () => n, addTokens: async () => {} };
};

export function previewDeps({ llm, capped }: { llm: boolean; capped: boolean }): MushirDeps {
  return {
    docs: KNOWLEDGE,
    llm: { enabled: llm, model: "preview", perUserDaily: capped ? 20 : 1000, globalDaily: 100_000, maxOutputTokens: 400, temperature: 0.3 },
    provider: llm ? standIn : null,
    store: noStore(capped ? 20 : 0),
    burst: () => true,
    log: () => {},
  };
}

export function previewAsk(views: AppView[], body: { question?: string; topicId?: string }, opts: { llm: boolean; capped: boolean }) {
  return askMushir(body, { principalKey: "preview", views }, previewDeps(opts));
}
