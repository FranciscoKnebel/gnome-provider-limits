import Gio from "gi://Gio";

import { assertEqual } from "../helpers/assert.js";
import { monitorFor } from "../mocks/monitor-config.js";
import { jsonFixture } from "./gjs-fixtures.js";
import { authFileTests } from "./gjs-reader-tests.js";

const { ClaudeReader } = await import("../../dist/readers/claude.js");

function mockCredentials(raw) {
  Gio.File.prototype.load_contents_async = async () => [
    new TextEncoder().encode(JSON.stringify(raw)),
  ];
}

function readerWithHttp(getJson) {
  const reader = new ClaudeReader(monitorFor("claude"));
  reader._http = { getJson, destroy() {} };
  reader._readFromCli = async () => null;
  return reader;
}

export async function run() {
  const { results, test } = authFileTests();
  await test("Claude nested credentials reach OAuth and raw usage reaches fields", async () => {
    mockCredentials(jsonFixture("claude-credentials.json"));
    let requests = 0;
    const reader = readerWithHttp(async (url, options) => {
      requests++;
      assertEqual(url, "https://api.anthropic.com/api/oauth/usage");
      assertEqual(options.headers.Authorization, "Bearer synthetic-not-a-real-token");
      return jsonFixture("claude-oauth-usage.json");
    });
    try {
      const result = await reader.read();
      assertEqual(requests, 1);
      assertEqual(result.status, "ok");
      const value = (name) => result.fields.find((field) => field.name === name)?.value;
      assertEqual(value("used_percent_session"), 25);
      assertEqual(value("remaining_percent_weekly"), 40);
      assertEqual(value("used_percent_sonnet"), 10);
      assertEqual(value("used_percent_opus"), 5);
      assertEqual(value("reset_at_session"), Date.parse("2099-01-01T01:00:00Z"));
      assertEqual(value("has_extra_usage_enabled"), false);
    } finally {
      reader.destroy();
    }
  });
  await test("Claude rejects malformed OAuth usage", async () => {
    const reader = readerWithHttp(async () => ({
      five_hour: { utilization: "bad", resets_at: "bad" },
    }));
    try {
      const payload = await reader._fetchUsage("synthetic", new Gio.Cancellable());
      assertEqual(reader._parsePayload(payload, ["oauth-api"]).status, "error");
    } finally {
      reader.destroy();
    }
  });
  await test("Claude rejects invalid credentials and keeps token and expiry paired", async () => {
    for (const creds of [
      null,
      [],
      {},
      { claudeAiOauth: { accessToken: " " } },
      { claudeAiOauth: { accessToken: 42 } },
      { claudeAiOauth: { accessToken: "fake", expiresAt: "invalid" } },
      { claudeAiOauth: { accessToken: "fake", expiresAt: 1 } },
      {
        token: "legacy",
        expiresAt: 4070908800000,
        claudeAiOauth: { accessToken: "nested", expiresAt: 1 },
      },
    ]) {
      mockCredentials(creds);
      let requests = 0;
      const reader = readerWithHttp(async () => {
        requests++;
        return {};
      });
      try {
        assertEqual((await reader.read()).status, "error");
        assertEqual(requests, 0);
      } finally {
        reader.destroy();
      }
    }
  });
  return results;
}
