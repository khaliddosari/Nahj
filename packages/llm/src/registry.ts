/**
 * The typed model registry. Nothing else in the codebase should know which
 * provider is in use or which models can see images; it all comes from
 * here.
 *
 * `MODEL_EXPLAIN` / `MODEL_DRAFT` / `MODEL_TRANSCRIPT` are plain env-var
 * strings, so this registry is what turns "a string someone typed into
 * .env" into something checked before it can cause a production failure:
 * an unregistered model, or a vision call routed at a text-only model,
 * fails at boot via assertVisionCapable/assertKnownModel rather than on the
 * first scanned document.
 */

export interface ModelInfo {
  vision: boolean;
  pricePerMTokUsd: { input: number; output: number };
}

// v1 shipped deepseek-v4-flash configured for transcript vision. Both
// models here are text-only: do not flip `vision` to true without
// confirming the model actually accepts image_url content, because that
// mistake fails silently until a real transcript is scanned in production.
// Both report text-only `input_modalities` upstream, which is the check.
//
// Prices verified against https://openrouter.ai/api/v1/models on 2026-08-17.
// They move, and stale numbers understate the budget cap rather than fail
// loudly: PRD R7 recorded flash at 0.0679/0.168, upstream now says
// 0.0826/0.1652. Re-read the endpoint rather than trusting either number.
export const KNOWN_MODELS = {
  "deepseek/deepseek-v4-flash": { vision: false, pricePerMTokUsd: { input: 0.0826, output: 0.1652 } },
  "deepseek/deepseek-v4-pro": { vision: false, pricePerMTokUsd: { input: 0.66, output: 1.98 } },
} as const satisfies Record<string, ModelInfo>;

export type ModelId = keyof typeof KNOWN_MODELS;

export type VisionModelId = {
  [K in ModelId]: (typeof KNOWN_MODELS)[K]["vision"] extends true ? K : never;
}[ModelId];

export function isKnownModel(model: string): model is ModelId {
  return Object.hasOwn(KNOWN_MODELS, model);
}

/** Validated at boot: an unregistered model must never reach OpenRouter. */
export function assertKnownModel(model: string): asserts model is ModelId {
  if (!isKnownModel(model)) {
    throw new Error(`Unknown model "${model}". Register it in packages/llm/src/registry.ts first.`);
  }
}

/**
 * Validated at boot, not on the first scanned document in production.
 * Throws if `model` cannot accept images.
 */
export function assertVisionCapable(model: string): asserts model is VisionModelId {
  assertKnownModel(model);
  if (!KNOWN_MODELS[model].vision) {
    throw new Error(`Model "${model}" is text-only and cannot accept images.`);
  }
}
