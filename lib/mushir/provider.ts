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

export function openAICompatibleProvider(config: Pick<MushirConfig, "baseUrl" | "model" | "timeoutMs">, fetchImpl: typeof fetch = fetch): ChatProvider {
  return {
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
