import { DEFAULT_PROVIDERS_ORDER, PROVIDER_NAMES } from "../../src/constants.js";
import { isProviderName, normalizeProvidersOrder } from "../../src/helpers/provider-settings.js";

describe("isProviderName", () => {
  it("accepts every known provider", () => {
    for (const name of PROVIDER_NAMES) {
      expect(isProviderName(name)).toBe(true);
    }
  });

  it("rejects unknown names", () => {
    expect(isProviderName("gemini")).toBe(false);
    expect(isProviderName("")).toBe(false);
    expect(isProviderName("codex ")).toBe(false);
  });
});

describe("normalizeProvidersOrder", () => {
  it("preserves the configured order", () => {
    expect(normalizeProvidersOrder(["opencode", "codex", "claude"])).toEqual([
      "opencode",
      "codex",
      "claude",
      "grok",
      "cursor",
      "google",
    ]);
  });

  it("drops duplicate values", () => {
    expect(normalizeProvidersOrder(["codex", "codex", "claude"])).toEqual([
      "codex",
      "claude",
      "opencode",
      "grok",
      "cursor",
      "google",
    ]);
  });

  it("drops unknown values", () => {
    expect(normalizeProvidersOrder(["gemini", "claude"])).toEqual([
      "claude",
      "codex",
      "opencode",
      "grok",
      "cursor",
      "google",
    ]);
  });

  it("appends missing defaults after the configured values", () => {
    expect(normalizeProvidersOrder(["claude"])).toEqual([
      "claude",
      "codex",
      "opencode",
      "grok",
      "cursor",
      "google",
    ]);
  });

  it("returns the default order for empty input", () => {
    expect(normalizeProvidersOrder([])).toEqual([...DEFAULT_PROVIDERS_ORDER]);
  });
});
