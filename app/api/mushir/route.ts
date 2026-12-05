import { resolveTodayViewer, type TodayViewer } from "@/lib/today/viewer";
import { isAllowedRequestOrigin } from "@/lib/request-origin";
import { checkRateLimit } from "@/lib/rate-limit";
import { NO_STORE } from "@/lib/majlis/http";
import { KNOWLEDGE } from "@/lib/mushir/knowledge";
import { mushirConfig } from "@/lib/mushir/config";
import { openAICompatibleProvider } from "@/lib/mushir/provider";
import { prismaUsageStore } from "@/lib/mushir/usage";
import { visibleDocs } from "@/lib/mushir/audience";
import { askMushir, topicsFor } from "@/lib/mushir/answer";
import { MUSHIR_LIMITS, type MushirConfigResponse, type MushirTurn } from "@/lib/mushir/types";

/* Mushir's API. Signed-in only. The viewer's roles come from the server
 * (resolveTodayViewer); nothing the client sends can widen what help it gets.
 *   GET  -> { llm, firstName, topics }  (topics: this viewer's quick-reply chips)
 *   POST { question?, history?, topicId? } -> MushirReply
 *        (with Accept: application/x-ndjson, streamed: see below) */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const principalKey = (viewer: TodayViewer) => viewer.userId ?? "env-admin";

export async function GET() {
  const viewer = await resolveTodayViewer();
  if (!viewer) return Response.json({ error: "Please sign in." }, { status: 401, headers: NO_STORE });
  const body: MushirConfigResponse = {
    llm: mushirConfig().llm,
    firstName: viewer.firstName,
    topics: topicsFor(visibleDocs(KNOWLEDGE, viewer.views)),
  };
  return Response.json(body, { headers: NO_STORE });
}

export async function POST(request: Request) {
  if (!isAllowedRequestOrigin(request)) return Response.json({ error: "Not allowed." }, { status: 403, headers: NO_STORE });
  const viewer = await resolveTodayViewer();
  if (!viewer) return Response.json({ error: "Please sign in." }, { status: 401, headers: NO_STORE });

  const key = principalKey(viewer);
  // A generous ceiling on all requests (guided ones included), against scripted abuse.
  const flood = checkRateLimit([{ key: `mushir:${key}:all`, limit: 40, windowMs: 60_000 }]);
  if (!flood.ok) return Response.json({ error: "Please slow down a little and try again shortly." }, { status: 429, headers: { ...NO_STORE, "Retry-After": String(flood.retryAfterSeconds) } });

  const raw = (await request.json().catch(() => null)) as { question?: unknown; history?: unknown; topicId?: unknown } | null;
  if (!raw || typeof raw !== "object") return Response.json({ error: "Invalid request." }, { status: 400, headers: NO_STORE });
  const question = typeof raw.question === "string" ? raw.question : undefined;
  const topicId = typeof raw.topicId === "string" ? raw.topicId.slice(0, 64) : undefined;
  if (question && question.length > MUSHIR_LIMITS.questionChars) return Response.json({ error: `Please keep questions under ${MUSHIR_LIMITS.questionChars} characters.` }, { status: 400, headers: NO_STORE });
  const history = Array.isArray(raw.history) ? (raw.history.slice(-MUSHIR_LIMITS.turns) as MushirTurn[]) : [];

  const config = mushirConfig();
  const ask = (onText?: (text: string) => void) =>
    askMushir(
      { question, topicId, history },
      { principalKey: key, views: viewer.views },
      {
        docs: KNOWLEDGE,
        llm: { enabled: config.llm, model: config.model, perUserDaily: config.perUserDaily, globalDaily: config.globalDaily, maxOutputTokens: config.maxOutputTokens, temperature: config.temperature },
        provider: config.llm ? openAICompatibleProvider(config) : null,
        store: prismaUsageStore,
        burst: () => checkRateLimit([{ key: `mushir:${key}:llm`, limit: config.perUserPerMinute, windowMs: 60_000 }]).ok,
        // Counts and timings only: never message content, user ids or the key.
        log: (event) => console.info(JSON.stringify(event)),
      },
      { onText },
    );
  const failed = (error: unknown) => console.error(JSON.stringify({ event: "mushir.error", name: error instanceof Error ? error.name : "unknown" }));
  const FAILED = "Mushir couldn't answer just now. Please try again.";

  /* Streamed (the panel asks for application/x-ndjson): one JSON object a line.
   *   {"type":"delta","text":"…"}  more of the answer, appended
   *   {"type":"text","text":"…"}   the whole answer so far (when it isn't a pure append)
   *   {"type":"done","reply":{…}}  the final MushirReply, which always wins
   *   {"type":"error","error":"…"}
   * The caps, the usage record and the logs are exactly those of the plain
   * call: askMushir records usage once the stream has finished. */
  if ((request.headers.get("accept") ?? "").includes("application/x-ndjson")) {
    const encoder = new TextEncoder();
    // The reader may go (panel closed, tab gone): the answer still finishes, so its usage is recorded.
    let open = true;
    const body = new ReadableStream<Uint8Array>({
      async start(controller) {
        const send = (event: object) => {
          if (!open) return;
          try {
            controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
          } catch {
            open = false;
          }
        };
        let sent = "";
        try {
          const reply = await ask((text) => {
            send(text.startsWith(sent) ? { type: "delta", text: text.slice(sent.length) } : { type: "text", text });
            sent = text;
          });
          send({ type: "done", reply });
        } catch (error) {
          failed(error);
          send({ type: "error", error: FAILED });
        }
        if (open) controller.close();
      },
      cancel() {
        open = false;
      },
    });
    return new Response(body, { headers: { ...NO_STORE, "Content-Type": "application/x-ndjson; charset=utf-8", "X-Accel-Buffering": "no" } });
  }

  try {
    return Response.json(await ask(), { headers: NO_STORE });
  } catch (error) {
    failed(error);
    return Response.json({ error: FAILED }, { status: 500, headers: NO_STORE });
  }
}
