import "server-only";

/* Mushir's configuration, read from server env at request time (never at
 * build time, never sent to the browser). The API key is only ever read in
 * provider.ts at the moment of the call; this module reports only whether one
 * is present. See docs/mushir/README.md for the variables. */

export type MushirConfig = {
  /** MUSHIR_ENABLED=true and a base URL, model and key are all set. */
  llm: boolean;
  baseUrl: string;
  model: string;
  perUserDaily: number;
  globalDaily: number;
  perUserPerMinute: number;
  maxOutputTokens: number;
  temperature: number;
  timeoutMs: number;
};

function int(name: string, fallback: number, min: number, max: number) {
  const raw = process.env[name];
  const n = raw === undefined || raw.trim() === "" ? NaN : Number(raw);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.floor(n))) : fallback;
}

function num(name: string, fallback: number, min: number, max: number) {
  const raw = process.env[name];
  const n = raw === undefined || raw.trim() === "" ? NaN : Number(raw);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

export function mushirConfig(): MushirConfig {
  const enabled = (process.env.MUSHIR_ENABLED ?? "").trim().toLowerCase() === "true";
  const baseUrl = (process.env.MUSHIR_LLM_BASE_URL ?? "").trim().replace(/\/+$/, "");
  const model = (process.env.MUSHIR_LLM_MODEL ?? "").trim();
  const hasKey = Boolean((process.env.MUSHIR_LLM_API_KEY ?? "").trim());
  return {
    llm: enabled && Boolean(baseUrl) && Boolean(model) && hasKey && /^https:\/\//.test(baseUrl),
    baseUrl,
    model,
    perUserDaily: int("MUSHIR_USER_DAILY_LIMIT", 20, 0, 1000),
    globalDaily: int("MUSHIR_GLOBAL_DAILY_LIMIT", 500, 0, 100_000),
    perUserPerMinute: int("MUSHIR_USER_MINUTE_LIMIT", 6, 1, 60),
    maxOutputTokens: int("MUSHIR_MAX_OUTPUT_TOKENS", 400, 64, 1000),
    temperature: num("MUSHIR_TEMPERATURE", 0.3, 0, 1),
    timeoutMs: int("MUSHIR_TIMEOUT_MS", 20_000, 3_000, 60_000),
  };
}
