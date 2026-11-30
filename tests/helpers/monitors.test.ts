import {
  MONITOR_BASE_PATH,
  MONITOR_SCHEMA_ID,
  appearsInStatusBar,
  asMonitorId,
  cliPathFor,
  defaultValuesFor,
  hasExplicitSource,
  isValidMonitorId,
  legacyToMonitorValues,
  migrationSeeds,
  monitorAuthPath,
  monitorCliEnv,
  monitorDataDir,
  monitorEnv,
  monitorPath,
  normalizeMonitorOrder,
  type LegacyProviderValues,
  type MonitorConfig,
} from "../../src/helpers/monitors.js";

const legacy = (overrides: Partial<LegacyProviderValues> = {}): LegacyProviderValues => ({
  enabled: true,
  displayName: "Legacy",
  shortDisplayName: "lg",
  cliPath: "",
  statusFields: ["used_percent_primary"],
  panelFields: ["plan_type"],
  ...overrides,
});

const config = (overrides: Partial<MonitorConfig> = {}): MonitorConfig => ({
  id: asMonitorId("monitor-1"),
  ...defaultValuesFor("codex"),
  ...overrides,
});

describe("monitor visibility", () => {
  it("defaults new and migrated monitors to both zones", () => {
    expect(defaultValuesFor("google").visibility).toBe("both");
    expect(legacyToMonitorValues("google", legacy()).visibility).toBe("both");
  });

  it("only treats both-zone monitors as status-bar candidates", () => {
    expect(appearsInStatusBar(config().visibility)).toBeTrue();
    expect(appearsInStatusBar(config({ visibility: "panel-only" }).visibility)).toBeFalse();
  });
});

describe("monitor identity", () => {
  it("accepts safe ids and rejects path separators", () => {
    expect(isValidMonitorId("abc-123_XYZ")).toBeTrue();
    expect(isValidMonitorId("../etc")).toBeFalse();
    expect(isValidMonitorId("a/b")).toBeFalse();
    expect(isValidMonitorId("")).toBeFalse();
  });

  it("builds the relocatable schema path", () => {
    expect(monitorPath(asMonitorId("m1"))).toBe(`${MONITOR_BASE_PATH}m1/`);
    expect(() => monitorPath(asMonitorId("../m1"))).toThrowError(/Invalid monitor id/);
    expect(MONITOR_SCHEMA_ID).toBe("org.gnome.shell.extensions.gnome-provider-limits.monitor");
  });
});

describe("legacy migration planning", () => {
  it("maps cli-path to auth-path for auth-file providers", () => {
    const values = legacyToMonitorValues("google", legacy({ cliPath: "~/google/creds.json" }));
    expect(values.authPath).toBe("~/google/creds.json");
    expect(values.cliPath).toBe("");
    expect(values.stateDir).toBe("");
  });

  it("maps cli-path to the CLI binary for codex, claude and opencode", () => {
    const values = legacyToMonitorValues("claude", legacy({ cliPath: "/usr/bin/claude" }));
    expect(values.authPath).toBe("");
    expect(values.cliPath).toBe("/usr/bin/claude");
  });

  it("creates one monitor per enabled provider in legacy order", () => {
    const seeds = migrationSeeds(
      {
        codex: legacy(),
        claude: legacy({ enabled: false }),
        opencode: legacy(),
        grok: legacy({ enabled: false }),
        cursor: legacy({ enabled: false }),
        google: legacy(),
      },
      ["google", "codex", "claude"],
    );

    expect(seeds.map((seed) => seed.id)).toEqual([
      "legacy-google",
      "legacy-codex",
      "legacy-opencode",
    ]);
  });

  it("falls back to the provider name for empty display names", () => {
    const values = legacyToMonitorValues(
      "cursor",
      legacy({ displayName: "", shortDisplayName: "" }),
    );
    expect(values.displayName).toBe("cursor");
    expect(values.shortDisplayName).toBe("cursor");
  });
});

describe("monitor order", () => {
  it("drops unknown ids and duplicates, then appends missing monitors", () => {
    const a = asMonitorId("a");
    const b = asMonitorId("b");
    const c = asMonitorId("c");

    expect(normalizeMonitorOrder(["b", "b", "gone", "a"], [a, b, c])).toEqual([b, a, c]);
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

  it("expands an explicit auth file path", () => {
    expect(monitorAuthPath(config({ authPath: "~/creds.json" }), "/home/user")).toBe(
      "/home/user/creds.json",
    );
    expect(monitorAuthPath(config(), "/home/user")).toBeNull();
  });

  it("detects monitors with an explicit source", () => {
    expect(hasExplicitSource(config())).toBeFalse();
    expect(hasExplicitSource(config({ stateDir: "/state" }))).toBeTrue();
    expect(hasExplicitSource(config({ authPath: "/auth.json" }))).toBeTrue();
  });

  it("falls back to the claude binary and builds CLI env", () => {
    expect(cliPathFor(config())).toBe("claude");
    expect(cliPathFor(config({ cliPath: "/bin/claude" }))).toBe("/bin/claude");
    expect(monitorCliEnv(config(), "/home/user")).toEqual({ LC_ALL: "C" });
    expect(monitorCliEnv(config({ stateDir: "~/claude-two" }), "/home/user")).toEqual({
      LC_ALL: "C",
      CLAUDE_CONFIG_DIR: "/home/user/claude-two",
    });
  });
});
