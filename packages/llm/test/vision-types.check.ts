/**
 * Not a vitest test (no .test.ts suffix, so it is not collected). This is a
 * compile-time fixture: `pnpm typecheck` fails if either `@ts-expect-error`
 * below stops being an error, which is how "passing images to a text-only
 * surface is a compile error" stays true instead of just documented.
 */
import { complete } from "../src/client.js";
import { z } from "zod";

async function neverCalled() {
  const budget = { monthToDateSpendUsd: 0, capUsd: 5 };

  // @ts-expect-error deepseek-v4-flash is registered with vision: false
  await complete("hi", { apiKey: "x", model: "deepseek/deepseek-v4-flash", images: ["data:..."], budget });

  // @ts-expect-error not a registered model at all
  await complete("hi", { apiKey: "x", model: "gpt-5-nonexistent", budget });

  // This is the shape that must keep compiling: text-only call, no images.
  await complete("hi", { apiKey: "x", model: "deepseek/deepseek-v4-flash", budget, schema: z.object({}) });
}

void neverCalled;
