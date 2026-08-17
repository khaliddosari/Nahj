// The budget cap and schema validation are the two guarantees this module
// exists for, and both were untested. P8 and P5.
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { BudgetExceededError, complete, LLMError } from "../src/client.js";

const MODEL = "deepseek/deepseek-v4-flash" as const;
const budget = { monthToDateSpendUsd: 0, capUsd: 5 };

function reply(content: string, usage?: Record<string, number>) {
  return vi.fn(
    async () =>
      new Response(JSON.stringify({ choices: [{ message: { content } }], usage: usage ?? {} })),
  );
}

interface SentJsonSchema {
  strict: boolean;
  schema: { $schema?: unknown; additionalProperties?: unknown; required?: string[] };
}

function sentJsonSchema(mock: ReturnType<typeof vi.fn>): SentJsonSchema {
  const body = JSON.parse((mock.mock.calls[0]![1] as RequestInit).body as string) as {
    response_format: { json_schema: SentJsonSchema };
  };
  return body.response_format.json_schema;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("budget", () => {
  it("refuses at the cap without calling OpenRouter", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      complete("hi", { apiKey: "k", model: MODEL, budget: { monthToDateSpendUsd: 5, capUsd: 5 } }),
    ).rejects.toBeInstanceOf(BudgetExceededError);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("allows a call below the cap", async () => {
    vi.stubGlobal("fetch", reply("ok"));
    const { result } = await complete("hi", {
      apiKey: "k",
      model: MODEL,
      budget: { monthToDateSpendUsd: 4.99, capUsd: 5 },
    });
    expect(result).toBe("ok");
  });
});

describe("structured output", () => {
  it("emits a schema strict mode will accept", async () => {
    const fetchMock = reply('{"a":"x"}');
    vi.stubGlobal("fetch", fetchMock);

    const schema = z.object({ a: z.string(), b: z.string().nullable().optional() });
    await complete("hi", { apiKey: "k", model: MODEL, budget, schema });

    const json = sentJsonSchema(fetchMock);
    expect(json.strict).toBe(true);
    // Both rules strict mode enforces: no $schema key, every property
    // required. The default zod-to-json-schema output breaks the second and
    // the request is rejected before the model sees the prompt.
    expect(json.schema.$schema).toBeUndefined();
    expect(json.schema.additionalProperties).toBe(false);
    expect(new Set(json.schema.required)).toEqual(new Set(["a", "b"]));
  });

  it("rejects a payload that does not match the schema", async () => {
    vi.stubGlobal("fetch", reply('{"a":123}'));
    await expect(
      complete("hi", { apiKey: "k", model: MODEL, budget, schema: z.object({ a: z.string() }) }),
    ).rejects.toBeInstanceOf(LLMError);
  });

  it("strips markdown fences some models add regardless of instructions", async () => {
    vi.stubGlobal("fetch", reply('```json\n{"a":"x"}\n```'));
    const { result } = await complete("hi", {
      apiKey: "k",
      model: MODEL,
      budget,
      schema: z.object({ a: z.string() }),
    });
    expect(result).toEqual({ a: "x" });
  });

  it("reports non-JSON as an LLMError rather than throwing a parse error", async () => {
    vi.stubGlobal("fetch", reply("I am afraid I cannot do that"));
    await expect(
      complete("hi", { apiKey: "k", model: MODEL, budget, schema: z.object({ a: z.string() }) }),
    ).rejects.toBeInstanceOf(LLMError);
  });
});

describe("usage", () => {
  it("estimates cost when the provider reports none", async () => {
    vi.stubGlobal("fetch", reply("ok", { prompt_tokens: 1000, completion_tokens: 500 }));
    const { usage } = await complete("hi", { apiKey: "k", model: MODEL, budget });
    // flash is 0.0826 in / 0.1652 out per million tokens, so
    // (1000 * 0.0826 + 500 * 0.1652) / 1e6. Update this alongside the
    // registry: a stale price understates the cap instead of failing loudly.
    expect(usage.costUsd).toBeCloseTo(0.0001652, 10);
  });

  it("prefers the cost the provider reports", async () => {
    vi.stubGlobal("fetch", reply("ok", { prompt_tokens: 10, completion_tokens: 10, cost: 0.5 }));
    const { usage } = await complete("hi", { apiKey: "k", model: MODEL, budget });
    expect(usage.costUsd).toBe(0.5);
  });
});

describe("transport", () => {
  it("surfaces a non-200 as an LLMError", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("rate limited", { status: 429 })));
    await expect(complete("hi", { apiKey: "k", model: MODEL, budget })).rejects.toBeInstanceOf(
      LLMError,
    );
  });

  it("surfaces a network failure as an LLMError", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("socket hang up");
      }),
    );
    await expect(complete("hi", { apiKey: "k", model: MODEL, budget })).rejects.toBeInstanceOf(
      LLMError,
    );
  });
});
