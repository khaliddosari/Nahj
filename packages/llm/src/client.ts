/**
 * OpenRouter client. A config string per call site and nothing else in the
 * codebase knows which provider is in use.
 *
 * Two things this does that matter more than abstraction:
 *
 * - Budget enforcement. The caller supplies month-to-date spend (it lives
 *   in the `recommendation` table, which is @nahj/db's job to read, not
 *   this package's, see CLAUDE.md's package layout) and this refuses to
 *   call OpenRouter once it has reached the cap, rather than silently
 *   draining the balance. A bug in a loop should cost cents.
 * - Structured output with validation. The model is asked for JSON
 *   matching a zod schema and the response is validated before it reaches
 *   the database. An LLM inventing a course code is a real failure mode,
 *   and validation is where it gets caught.
 *
 * `images` is only accepted by the overload whose `model` is a
 * VisionModelId, so pointing a vision call at a text-only model is a
 * compile error at any call site with a literal model string. Config-driven
 * call sites (an env var chosen at runtime) go through assertVisionCapable
 * instead, which is the same guarantee enforced at boot.
 */
import type { ZodType } from "zod";
import { zodToJsonSchema } from "zod-to-json-schema";
import { assertKnownModel, assertVisionCapable, KNOWN_MODELS, type ModelId, type VisionModelId } from "./registry.js";

export class BudgetExceededError extends Error {}
export class LLMError extends Error {}

export interface Budget {
  monthToDateSpendUsd: number;
  capUsd: number;
}

export interface Usage {
  model: string;
  promptTokens: number;
  completionTokens: number;
  costUsd: number;
  latencyMs: number;
}

interface OpenRouterResponse {
  choices?: { message?: { content?: string } }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number };
}

interface CompleteOptionsBase<T> {
  apiKey: string;
  budget: Budget;
  system?: string;
  schema?: ZodType<T>;
  maxTokens?: number;
  temperature?: number;
  baseUrl?: string;
  timeoutMs?: number;
}

export interface CompleteResult<T> {
  result: T;
  usage: Usage;
}

export function complete<T = string>(
  prompt: string,
  options: CompleteOptionsBase<T> & { model: VisionModelId; images: string[] },
): Promise<CompleteResult<T>>;
export function complete<T = string>(
  prompt: string,
  options: CompleteOptionsBase<T> & { model: ModelId; images?: undefined },
): Promise<CompleteResult<T>>;
export async function complete<T = string>(
  prompt: string,
  options: CompleteOptionsBase<T> & { model: ModelId; images?: string[] },
): Promise<CompleteResult<T>> {
  assertKnownModel(options.model);
  if (options.images && options.images.length > 0) {
    assertVisionCapable(options.model);
  }

  const { budget } = options;
  if (budget.monthToDateSpendUsd >= budget.capUsd) {
    throw new BudgetExceededError(
      `month-to-date spend $${budget.monthToDateSpendUsd.toFixed(4)} has reached the ` +
        `$${budget.capUsd.toFixed(2)} cap; raise it in .env to continue`,
    );
  }

  const content: unknown = options.images?.length
    ? [
        { type: "text", text: prompt },
        ...options.images.map((url) => ({ type: "image_url", image_url: { url } })),
      ]
    : prompt;

  const messages: { role: string; content: unknown }[] = [];
  if (options.system) messages.push({ role: "system", content: options.system });
  messages.push({ role: "user", content });

  const body: Record<string, unknown> = {
    model: options.model,
    messages,
    max_tokens: options.maxTokens ?? 2048,
    temperature: options.temperature ?? 0.2,
  };
  if (options.schema) {
    body["response_format"] = {
      type: "json_schema",
      json_schema: { name: "Response", strict: true, schema: strictJsonSchema(options.schema) },
    };
  }

  const started = performance.now();
  const response = await fetch(`${options.baseUrl ?? "https://openrouter.ai/api/v1"}/chat/completions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${options.apiKey}`,
      "HTTP-Referer": "https://github.com/nahj/nahj",
      "X-Title": "Nahj",
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(options.timeoutMs ?? 90_000),
  }).catch((err: unknown) => {
    throw new LLMError(`OpenRouter request failed: ${err instanceof Error ? err.message : String(err)}`);
  });

  if (!response.ok) {
    const text = await response.text();
    throw new LLMError(`OpenRouter returned ${response.status}: ${text.slice(0, 400)}`);
  }
  const data = (await response.json()) as OpenRouterResponse;

  const latencyMs = Math.round(performance.now() - started);
  const usageRaw = data.usage ?? {};
  const promptTokens = usageRaw.prompt_tokens ?? 0;
  const completionTokens = usageRaw.completion_tokens ?? 0;
  const usage: Usage = {
    model: options.model,
    promptTokens,
    completionTokens,
    costUsd: usageRaw.cost || estimateCost(options.model, promptTokens, completionTokens),
    latencyMs,
  };

  const text = data?.choices?.[0]?.message?.content;
  if (typeof text !== "string") {
    throw new LLMError(`unexpected response shape: ${JSON.stringify(data).slice(0, 400)}`);
  }

  if (!options.schema) {
    return { result: text as T, usage };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(stripFences(text));
  } catch {
    throw new LLMError(`model did not return JSON: ${text.slice(0, 400)}`);
  }

  const validated = options.schema.safeParse(parsed);
  if (!validated.success) {
    throw new LLMError(`model output failed schema validation: ${validated.error.message}`);
  }
  return { result: validated.data, usage };
}

/**
 * Strict structured output has two rules the default zod-to-json-schema
 * output breaks: every property must appear in `required`, and the schema
 * must not carry a `$schema` key. The openAi target fixes the first by making
 * optional fields nullable-and-required; the key is dropped here. Without
 * this, `strict: true` is rejected before the model ever sees the prompt.
 */
function strictJsonSchema<T>(schema: ZodType<T>): Record<string, unknown> {
  const json = zodToJsonSchema(schema, {
    target: "openAi",
    $refStrategy: "none",
  }) as Record<string, unknown>;
  delete json["$schema"];
  return json;
}

function estimateCost(model: ModelId, promptTokens: number, completionTokens: number): number {
  const { input, output } = KNOWN_MODELS[model].pricePerMTokUsd;
  return (promptTokens * input + completionTokens * output) / 1_000_000;
}

/** Some models wrap JSON in markdown fences regardless of instructions. */
function stripFences(text: string): string {
  const stripped = text.trim();
  if (!stripped.startsWith("```")) return stripped;
  const withoutFirstLine = stripped.split("\n").slice(1).join("\n").trim();
  return withoutFirstLine.endsWith("```") ? withoutFirstLine.slice(0, -3).trim() : withoutFirstLine;
}
