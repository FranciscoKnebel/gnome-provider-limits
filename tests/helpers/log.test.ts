import { logError, logWarn, maskSecrets, redactForLog } from "../../src/helpers/log.js";

const JWT =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c";

class CustomError extends Error {
  stderr: string;
  exitCode: number;

  constructor(message: string, stderr: string, exitCode: number) {
    super(message);
    this.name = "CustomError";
    this.stderr = stderr;
    this.exitCode = exitCode;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asRecord(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) throw new Error("expected an object");
  return value;
}

function asRecordArray(value: unknown): Array<Record<string, unknown>> {
  if (!Array.isArray(value)) throw new Error("expected an array");
  return value.map((item) => {
    if (!isRecord(item)) throw new Error("expected an object");
    return item;
  });
}

describe("redactForLog", () => {
  it("passes null and undefined through", () => {
    expect(redactForLog(null)).toBeNull();
    expect(redactForLog(undefined)).toBeUndefined();
  });

  it("preserves ordinary strings", () => {
    expect(redactForLog("plain message")).toBe("plain message");
  });

  it("passes non-object primitives through unchanged", () => {
    expect(redactForLog(42)).toBe(42);
    expect(redactForLog(true)).toBe(true);
  });

  it("preserves ordinary string values in objects", () => {
    const input = { name: "user", count: 5, nested: { status: "ok" } };
    expect(redactForLog(input)).toEqual(input);
  });

  it("redacts values under sensitive keys but keeps other values", () => {
    const input = { token: "abc", name: "user", nested: { access_token: "def", count: 5 } };
    const output = asRecord(redactForLog(input));
    expect(output.token).toBe("<redacted>");
    expect(output.name).toBe("user");
    expect(asRecord(output.nested).access_token).toBe("<redacted>");
    expect(asRecord(output.nested).count).toBe(5);
  });

  it("redacts keys that partially match sensitive names", () => {
    const input = { my_token_value: "secret", api_key_primary: "key123", client_secret: "shh" };
    const output = asRecord(redactForLog(input));
    expect(output.my_token_value).toBe("<redacted>");
    expect(output.api_key_primary).toBe("<redacted>");
    expect(output.client_secret).toBe("<redacted>");
  });

  it("masks JWT-looking strings", () => {
    expect(redactForLog(`session ${JWT}`)).toBe("session <redacted>");
    expect(redactForLog({ value: JWT })).toEqual({ value: "<redacted>" });
  });

  it("masks Bearer credentials", () => {
    expect(redactForLog("Authorization: Bearer abc.def.ghi")).toBe("Authorization: <redacted>");
  });

  it("masks long hex and base64 blobs", () => {
    const hex = "a1b2c3d4".repeat(8);
    expect(redactForLog(`id=${hex}`)).toBe("id=<redacted>");

    const base64 = "QWxsIHlvdXIgYmFzZTY0IGFyZSBiZWxvbmcgdG8gdXM=";
    expect(redactForLog(`blob=${base64}`)).toBe("blob=<redacted>");
  });

  it("masks base64url blobs", () => {
    const withUnderscore = `${"G".repeat(45)}_${"H".repeat(45)}`;
    expect(redactForLog(`blob=${withUnderscore}`)).toBe("blob=<redacted>");

    const withHyphen = `${"J".repeat(45)}-${"K".repeat(45)}`;
    expect(redactForLog(`blob=${withHyphen}`)).toBe("blob=<redacted>");
  });

  it("renders Errors as name, message and stack", () => {
    const output = asRecord(redactForLog(new Error("boom")));
    expect(output.name).toBe("Error");
    expect(output.message).toBe("boom");
    expect(String(output.stack)).toContain("boom");
  });

  it("masks secrets inside Error messages and stacks", () => {
    const output = asRecord(redactForLog(new Error(`Bearer ${JWT}`)));
    expect(String(output.message)).not.toContain(JWT);
    expect(String(output.stack)).not.toContain(JWT);
  });

  it("renders nested Errors", () => {
    const output = asRecord(redactForLog({ cause: new Error("boom") }));
    const cause = asRecord(output.cause);
    expect(cause.name).toBe("Error");
    expect(cause.message).toBe("boom");
  });

  it("includes own enumerable properties on Errors", () => {
    const output = asRecord(redactForLog(new CustomError("subprocess failed", "cli stderr", 3)));
    expect(output.name).toBe("CustomError");
    expect(output.message).toBe("subprocess failed");
    expect(String(output.stack)).toContain("subprocess failed");
    expect(output.stderr).toBe("cli stderr");
    expect(output.exitCode).toBe(3);
  });

  it("masks secrets and sensitive keys in Error properties", () => {
    const withSecret = asRecord(redactForLog(new CustomError("failed", `Bearer ${JWT}`, 1)));
    expect(String(withSecret.stderr)).not.toContain(JWT);

    const error = Object.assign(new Error("boom"), {
      access_token: "secret",
      payload: { token: "abc", name: "user" },
    });
    const output = asRecord(redactForLog(error));
    expect(output.access_token).toBe("<redacted>");
    expect(asRecord(output.payload).token).toBe("<redacted>");
    expect(asRecord(output.payload).name).toBe("user");
  });

  it("handles circular references on Errors", () => {
    const error: CustomError & { self?: unknown } = new CustomError("boom", "stderr", 1);
    error.self = error;
    const output = asRecord(redactForLog(error));
    expect(output.self).toBe("[Circular]");
  });

  it("redacts items in arrays recursively", () => {
    const input = [{ token: "abc" }, { name: "kept" }];
    const output = asRecordArray(redactForLog(input));
    expect(output[0].token).toBe("<redacted>");
    expect(output[1].name).toBe("kept");
  });

  it("handles circular references", () => {
    const input: Record<string, unknown> = { name: "kept" };
    input.self = input;
    const output = asRecord(redactForLog(input));
    expect(output.name).toBe("kept");
    expect(output.self).toBe("[Circular]");
  });

  it("handles empty objects", () => {
    expect(redactForLog({})).toEqual({});
  });

  it("handles empty arrays", () => {
    expect(redactForLog([])).toEqual([]);
  });

  it("preserves non-string primitives in objects", () => {
    const input = { used_percent: 42, allowed: true };
    const output = asRecord(redactForLog(input));
    expect(output.used_percent).toBe(42);
    expect(output.allowed).toBe(true);
  });
});

describe("maskSecrets", () => {
  it("keeps ordinary text unchanged", () => {
    expect(maskSecrets("no such table: session")).toBe("no such table: session");
  });

  it("masks a JWT", () => {
    expect(maskSecrets(`token=${JWT}`)).toBe("token=<redacted>");
  });

  it("recognizes secrets separated by underscores", () => {
    expect(maskSecrets("CL_Bearer synthetic-not-a-real-token")).toBe("CL_<redacted>");
    expect(maskSecrets("CX_eyJ0.fake.example")).toBe("CX_<redacted>");
    expect(maskSecrets("CX_0123456789abcdef0123456789abcdef_work")).toBe("CX_<redacted>_work");
  });

  it("masks a Bearer header", () => {
    expect(maskSecrets("Authorization: Bearer sk-live-123456")).toBe("Authorization: <redacted>");
  });
});

describe("logging boundaries", () => {
  it("retains only normalized type/status and never provider prose or stacks", () => {
    const warn = spyOn(console, "warn");
    const error = spyOn(console, "error");
    const failure = Object.assign(new Error("No account found for reviewer@example.invalid"), {
      name: "TokenError",
      statusCode: 403,
      payload: { account: "private-account-123" },
    });
    logWarn("codex request failed", failure);
    logError("reader failed", failure);
    for (const calls of [warn.calls, error.calls]) {
      const args = calls.mostRecent().args;
      expect(args[1]).toEqual({ type: "TokenError", statusCode: 403 });
      expect(JSON.stringify(args)).not.toContain("reviewer@");
      expect(JSON.stringify(args)).not.toContain("private-account");
      expect(JSON.stringify(args)).not.toContain("stack");
    }
  });
  it("does not trust thrown objects or custom error names", () => {
    const warn = spyOn(console, "warn");
    logWarn(
      "reader failed",
      { message: "private account" },
      "private prose",
      Object.assign(new Error("private prose"), { name: "private name" }),
    );
    expect(warn.calls.mostRecent().args.slice(1)).toEqual([
      { type: "UnknownError" },
      { type: "UnknownError" },
      { type: "Error" },
    ]);
  });

  it("preserves SubprocessTimeoutError type in errorSummary", () => {
    const warn = spyOn(console, "warn");
    const timeout = Object.assign(new Error("Command timed out after 5s"), {
      name: "SubprocessTimeoutError",
    });
    logWarn("probe timed out", timeout);
    expect(warn.calls.mostRecent().args[1]).toEqual({ type: "SubprocessTimeoutError" });
  });
});
