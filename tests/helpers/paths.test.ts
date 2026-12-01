import {
  expandHomePath,
  resolveClaudeConfigDir,
  resolveCodexHome,
  resolveCursorAuthPaths,
  resolveGoogleAuthPaths,
  resolveGrokAuthPath,
  resolveOpenCodeDataDir,
} from "../../src/helpers/paths.js";

const HOME = "/home/tester";

describe("resolveCodexHome", () => {
  it("prefers CODEX_HOME", () => {
    expect(resolveCodexHome({ CODEX_HOME: "/custom/codex" }, HOME)).toBe("/custom/codex");
  });

  it("falls back to ~/.codex", () => {
    expect(resolveCodexHome({}, HOME)).toBe("/home/tester/.codex");
  });

  it("ignores blank and non-string values", () => {
    expect(resolveCodexHome({ CODEX_HOME: "   " }, HOME)).toBe("/home/tester/.codex");
    expect(resolveCodexHome({ CODEX_HOME: null }, HOME)).toBe("/home/tester/.codex");
    expect(resolveCodexHome({ CODEX_HOME: undefined }, HOME)).toBe("/home/tester/.codex");
  });

  it("trims surrounding whitespace", () => {
    expect(resolveCodexHome({ CODEX_HOME: "  /custom/codex  " }, HOME)).toBe("/custom/codex");
  });
});

describe("resolveClaudeConfigDir", () => {
  it("prefers CLAUDE_CONFIG_DIR", () => {
    expect(resolveClaudeConfigDir({ CLAUDE_CONFIG_DIR: "/custom/claude" }, HOME)).toBe(
      "/custom/claude",
    );
  });

  it("falls back to ~/.claude", () => {
    expect(resolveClaudeConfigDir({}, HOME)).toBe("/home/tester/.claude");
  });

  it("ignores blank values", () => {
    expect(resolveClaudeConfigDir({ CLAUDE_CONFIG_DIR: "" }, HOME)).toBe("/home/tester/.claude");
  });
});

describe("resolveOpenCodeDataDir", () => {
  it("prefers XDG_DATA_HOME", () => {
    expect(resolveOpenCodeDataDir({ XDG_DATA_HOME: "/data" }, HOME)).toBe("/data/opencode");
  });

  it("falls back to ~/.local/share", () => {
    expect(resolveOpenCodeDataDir({}, HOME)).toBe("/home/tester/.local/share/opencode");
  });

  it("ignores blank values", () => {
    expect(resolveOpenCodeDataDir({ XDG_DATA_HOME: "  " }, HOME)).toBe(
      "/home/tester/.local/share/opencode",
    );
  });
});

describe("expandHomePath", () => {
  it("expands ~ and ~/ prefixes while preserving absolute paths", () => {
    expect(expandHomePath("~", HOME)).toBe("/home/tester");
    expect(expandHomePath("~/custom/auth.json", HOME)).toBe("/home/tester/custom/auth.json");
    expect(expandHomePath("/etc/auth.json", HOME)).toBe("/etc/auth.json");
  });
});

describe("resolveCursorAuthPaths", () => {
  it("orders SDK credential store before CLI auth files and honors overrides", () => {
    expect(resolveCursorAuthPaths({}, HOME)).toEqual([
      "/home/tester/.cursor/sdk/auth.json",
      "/home/tester/.config/cursor/auth.json",
      "/home/tester/.cursor/auth.json",
    ]);

    expect(
      resolveCursorAuthPaths({ CURSOR_HOME: "/opt/cursor", XDG_CONFIG_HOME: "/opt/cfg" }, HOME),
    ).toEqual(["/opt/cursor/sdk/auth.json", "/opt/cfg/cursor/auth.json", "/opt/cursor/auth.json"]);
  });
});

describe("resolveGoogleAuthPaths", () => {
  it("orders Antigravity/Gemini paths before extra T3 paths and ADC fallbacks and honors overrides", () => {
    expect(resolveGoogleAuthPaths({}, HOME)).toEqual([
      "/home/tester/.gemini/oauth_creds.json",
      "/home/tester/.gemini/antigravity-acp/acp_token.json",
      "/home/tester/.gemini/antigravity/acp_token.json",
      "/home/tester/.config/antigravity/acp_token.json",
      "/home/tester/.config/gcloud/application_default_credentials.json",
    ]);

    expect(
      resolveGoogleAuthPaths(
        {
          GOOGLE_APPLICATION_CREDENTIALS: "~/adc.json",
          ANTIGRAVITY_ACP_TOKEN_PATH: "~/acp.json",
          GEMINI_CLI_HOME: "/opt/gemini-home",
          XDG_CONFIG_HOME: "/opt/cfg",
          CLOUDSDK_CONFIG: "/opt/gcloud",
        },
        HOME,
        ["/home/tester/.t3/userdata/providers/antigravity/abc/antigravity-acp/acp_token.json"],
      ),
    ).toEqual([
      "/home/tester/acp.json",
      "/opt/gemini-home/.gemini/oauth_creds.json",
      "/opt/gemini-home/.gemini/antigravity-acp/acp_token.json",
      "/opt/gemini-home/.gemini/antigravity/acp_token.json",
      "/opt/cfg/antigravity/acp_token.json",
      "/home/tester/.t3/userdata/providers/antigravity/abc/antigravity-acp/acp_token.json",
      "/home/tester/adc.json",
      "/opt/gcloud/application_default_credentials.json",
    ]);

    expect(resolveGoogleAuthPaths({ GEMINI_HOME: "/custom/gemini" }, HOME).slice(0, 3)).toEqual([
      "/custom/gemini/oauth_creds.json",
      "/custom/gemini/antigravity-acp/acp_token.json",
      "/custom/gemini/antigravity/acp_token.json",
    ]);
  });
});

describe("resolveGrokAuthPath", () => {
  it("resolves auth.json inside GROK_HOME", () => {
    expect(resolveGrokAuthPath({ GROK_HOME: "/custom/grok" }, HOME)).toBe("/custom/grok/auth.json");
  });

  it("expands a tilde GROK_HOME", () => {
    expect(resolveGrokAuthPath({ GROK_HOME: "~/grok-two" }, HOME)).toBe(
      "/home/tester/grok-two/auth.json",
    );
  });

  it("falls back to ~/.grok/auth.json", () => {
    expect(resolveGrokAuthPath({}, HOME)).toBe("/home/tester/.grok/auth.json");
  });
});
