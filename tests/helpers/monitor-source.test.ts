import { asMonitorId, type MonitorConfig } from "../../src/helpers/monitor-identity.js";
import {
  monitorDataDir,
  monitorEnv,
  monitorStateDir,
  PROVIDER_META,
} from "../../src/helpers/monitor-source.js";
import { defaultValuesFor } from "../../src/readers/fields.js";

const config = (overrides: Partial<MonitorConfig> = {}): MonitorConfig => ({
  id: asMonitorId("monitor-1"),
  ...defaultValuesFor("codex"),
  ...overrides,
});

describe("provider source metadata", () => {
  it("offers only supported commands and local directories", () => {
    expect(
      Object.entries(PROVIDER_META)
        .filter(([, meta]) => meta.cliPath)
        .map(([name]) => name),
    ).toEqual(["codex", "google"]);
    for (const provider of ["claude", "grok", "cursor", "opencode"] as const) {
      expect(PROVIDER_META[provider].stateDir).toBeTrue();
      expect(PROVIDER_META[provider].envKey).toBeNull();
    }
  });
});

describe("per-monitor environment", () => {
  it("overrides CODEX_HOME for a codex monitor", () => {
    const env = monitorEnv(
      config({ provider: "codex", stateDir: "~/codex-work" }),
      { CODEX_HOME: "/default" },
      "/home/user",
    );
    expect(env.CODEX_HOME).toBe("/home/user/codex-work");
  });

  it("keeps the default when no state directory is set", () => {
    const env = monitorEnv(config({ provider: "codex" }), { CODEX_HOME: "/default" }, "/home/user");
    expect(env.CODEX_HOME).toBe("/default");
  });

  it("does not override unrelated providers", () => {
    const env = monitorEnv(config({ provider: "google" }), { HOME: "/default" }, "/home/user");
    expect(env).toEqual({ HOME: "/default" });
  });

  it("uses an exact state dir for OpenCode data", () => {
    expect(
      monitorDataDir(
        config({ provider: "opencode", stateDir: "~/opencode-two" }),
        {},
        "/home/user",
      ),
    ).toBe("/home/user/opencode-two");
    expect(monitorDataDir(config({ provider: "opencode" }), {}, "/home/user")).toBe(
      "/home/user/.local/share/opencode",
    );
  });

  it("ignores legacy credential paths", () => {
    expect(monitorStateDir(config({ authPath: "~/creds.json" }), "/home/user")).toBeNull();
    expect(monitorStateDir(config({ stateDir: "~/manual" }), "/home/user")).toBe(
      "/home/user/manual",
    );
  });
});
