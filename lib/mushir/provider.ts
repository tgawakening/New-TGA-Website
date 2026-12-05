import "server-only";
import type { MushirConfig } from "./config";

/* All model access goes through ChatProvider. The one implementation speaks
 * the OpenAI-compatible chat-completions API, which OpenAI, Google Gemini
 * (its OpenAI-compatible endpoint), Groq, DeepSeek, OpenRouter and others all
 * accept, so switching provider is a change of three env vars, not code.
 *
 * The API key is read from process.env at the moment of the call, is sent only
 * in the Authorization header to the configured HTTPS base URL, and is never
 * logged, returned or included in an error message. */

export type ChatMessage = { role: "system" | "user" | "assistant"; content: string };

export type ChatUsage = { promptTokens: number; completionTokens: number };

export type ChatResult = { text: string; usage: ChatUsage };

export type ChatRequest = { messages: ChatMessage[]; maxOutputTokens: number; temperature: number };

export interface ChatProvider {
  complete(request: ChatRequest): Promise<ChatResult>;
  /** The same call, streamed: each piece of text is passed to onDelta as it
   * arrives, and the whole answer and its usage are returned at the end. */
  stream?(request: ChatRequest, onDelta: (chunk: string) => void): Promise<ChatResult>;
}

export class ProviderError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
  ) {
    super(message);
    this.name = "ProviderError";
  }
}

type CompletionBody = {
  choices?: { message?: { content?: string | null } }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number };
};

type StreamChunk = {
  choices?: { delta?: { content?: string | null } }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number } | null;
};

/** About four characters a token: used only when a provider streams without
 * reporting usage, so the day's token counts are never silently zero. */
const estimateTokens = (chars: number) => Math.ceil(chars / 4);

export function openAICompatibleProvider(config: Pick<MushirConfig, "baseUrl" | "model" | "timeoutMs">, fetchImpl: typeof fetch = fetch): ChatProvider {
  return {
    async stream({ messages, maxOutputTokens, temperature }, onDelta) {
      const key = (process.env.MUSHIR_LLM_API_KEY ?? "").trim();
      if (!key) throw new ProviderError("No API key configured.", null);
      // One timeout for the whole answer, not just the first byte.
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), config.timeoutMs);
      const post = (withUsage: boolean) =>
        fetchImpl(`${config.baseUrl}/chat/completions`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
          body: JSON.stringify({ model: config.model, messages, max_tokens: maxOutputTokens, temperature, stream: true, ...(withUsage ? { stream_options: { include_usage: true } } : {}) }),
          signal: controller.signal,
          cache: "no-store",
        });
      const aborted = (error: unknown) =>
        new ProviderError(error instanceof Error && error.name === "AbortError" ? "The model took too long to answer." : "Could not reach the model.", null);
      try {
        let response: Response;
        try {
          response = await post(true);
          // A provider that doesn't know stream_options rejects the request outright (unbilled): ask again without it.
          if (response.status === 400) response = await post(false);
        } catch (error) {
          throw aborted(error);
        }
        if (!response.ok || !response.body) throw new ProviderError(`The model returned HTTP ${response.status}.`, response.status);

        let text = "";
        let usage = null as ChatUsage | null;
        const decoder = new TextDecoder();
        const reader = response.body.getReader();
        let buffer = "";
        const line = (raw: string) => {
          const l = raw.trim();
          if (!l.startsWith("data:")) return;
          const data = l.slice(5).trim();
          if (!data || data === "[DONE]") return;
          let chunk: StreamChunk;
          try {
            chunk = JSON.parse(data) as StreamChunk;
          } catch {
            return;
          }
          const piece = chunk.choices?.[0]?.delta?.content;
          if (piece) {
            text += piece;
            onDelta(piece);
          }
          if (chunk.usage) usage = { promptTokens: chunk.usage.prompt_tokens ?? 0, completionTokens: chunk.usage.completion_tokens ?? 0 };
        };
        try {
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split("\n");
            buffer = lines.pop() ?? "";
            lines.forEach(line);
          }
          line(buffer + decoder.decode());
        } catch (error) {
          throw aborted(error);
        }
        text = text.trim();
        if (!text) throw new ProviderError("The model returned an empty answer.", response.status);
        const promptChars = messages.reduce((n, m) => n + m.content.length, 0);
        return { text, usage: usage ?? { promptTokens: estimateTokens(promptChars), completionTokens: estimateTokens(text.length) } };
      } finally {
        clearTimeout(timer);
      }
    },
    async complete({ messages, maxOutputTokens, temperature }) {
      const key = (process.env.MUSHIR_LLM_API_KEY ?? "").trim();
      if (!key) throw new ProviderError("No API key configured.", null);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), config.timeoutMs);
      let response: Response;
      try {
        response = await fetchImpl(`${config.baseUrl}/chat/completions`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
          body: JSON.stringify({ model: config.model, messages, max_tokens: maxOutputTokens, temperature, stream: false }),
          signal: controller.signal,
          cache: "no-store",
        });
      } catch (error) {
        throw new ProviderError(error instanceof Error && error.name === "AbortError" ? "The model took too long to answer." : "Could not reach the model.", null);
      } finally {
        clearTimeout(timer);
      }
      // Never echo the provider's error body: some include request details.
      if (!response.ok) throw new ProviderError(`The model returned HTTP ${response.status}.`, response.status);
      const body = (await response.json().catch(() => null)) as CompletionBody | null;
      const text = body?.choices?.[0]?.message?.content?.trim() ?? "";
      if (!text) throw new ProviderError("The model returned an empty answer.", response.status);
      return {
        text,
        usage: { promptTokens: body?.usage?.prompt_tokens ?? 0, completionTokens: body?.usage?.completion_tokens ?? 0 },
      };
    },
  };
}
