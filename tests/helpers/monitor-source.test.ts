import { asMonitorId, type MonitorConfig } from "../../src/helpers/monitor-identity.js";
import {
  monitorDataDir,
  monitorEnv,
  monitorSource,
  resolveAuthFilePath,
  usesAuthPath,
} from "../../src/helpers/monitor-source.js";
import { defaultValuesFor } from "../../src/readers/fields.js";

const config = (overrides: Partial<MonitorConfig> = {}): MonitorConfig => ({
  id: asMonitorId("monitor-1"),
  ...defaultValuesFor("codex"),
  ...overrides,
});

describe("provider source metadata", () => {
  it("classifies auth-file and state-dir providers", () => {
    for (const provider of ["grok", "cursor"] as const) {
      expect(usesAuthPath(provider)).toBeTrue();
    }
    for (const provider of ["codex", "claude", "opencode", "google"] as const) {
      expect(usesAuthPath(provider)).toBeFalse();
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

  it("overrides CLAUDE_CONFIG_DIR for a claude monitor", () => {
    const env = monitorEnv(
      config({ provider: "claude", stateDir: "/claude-two" }),
      { CLAUDE_CONFIG_DIR: "/default" },
      "/home/user",
    );
    expect(env.CLAUDE_CONFIG_DIR).toBe("/claude-two");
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

  it("trims source paths before expanding the home directory", () => {
    for (const [input, expected] of [
      ["  ~  ", "/home/user"],
      ["  ~/work space  ", "/home/user/work space"],
      ["  ", null],
    ] as const) {
      const monitor = config({ authPath: input, stateDir: input });
      expect(monitorSource(monitor, "/home/user")).toEqual({
        stateDir: expected,
        authPath: expected,
      });
    }
  });

  it("reports no explicit source when both paths are empty", () => {
    expect(monitorSource(config(), "/home/user")).toEqual({ stateDir: null, authPath: null });
  });
});

describe("auth file resolution", () => {
  it("prefers the explicit monitor path", () => {
    expect(
      resolveAuthFilePath(
        config({ authPath: "~/creds.json" }),
        "/home/user",
        "~/env.json",
        "~/fallback.json",
      ),
    ).toBe("/home/user/creds.json");
  });

  it("expands the environment override, then falls back", () => {
    expect(resolveAuthFilePath(config(), "/home/user", "~/env.json", "~/fallback.json")).toBe(
      "/home/user/env.json",
    );
    expect(resolveAuthFilePath(config(), "/home/user", null, "~/fallback.json")).toBe(
      "/home/user/fallback.json",
    );
  });
});
