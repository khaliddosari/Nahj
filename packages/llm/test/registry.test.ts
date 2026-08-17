import { describe, expect, it } from "vitest";
import { assertKnownModel, assertVisionCapable, isKnownModel } from "../src/registry.js";

describe("registry", () => {
  it("recognises registered models", () => {
    expect(isKnownModel("deepseek/deepseek-v4-flash")).toBe(true);
    expect(isKnownModel("gpt-5-nonexistent")).toBe(false);
  });

  it("throws at boot for an unregistered model", () => {
    expect(() => assertKnownModel("gpt-5-nonexistent")).toThrow(/Unknown model/);
  });

  it("throws at boot rather than on the first scanned document", () => {
    // Both registered models are text-only today (v1's mistake was pointing
    // transcript parsing at one of these). Confirms that mistake fails
    // immediately, not on the first real request.
    expect(() => assertVisionCapable("deepseek/deepseek-v4-flash")).toThrow(/text-only/);
    expect(() => assertVisionCapable("deepseek/deepseek-v4-pro")).toThrow(/text-only/);
  });
});
