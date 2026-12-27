import GLib from "gi://GLib";

import { runSubprocess } from "../../dist/helpers/subprocess.js";
import { ClaudeReader } from "../../dist/readers/claude.js";
import { CursorReader } from "../../dist/readers/cursor.js";
import { GrokReader } from "../../dist/readers/grok.js";
import { assertEqual } from "../helpers/assert.js";
import { monitorFor } from "../mocks/monitor-config.js";

const local = (path) =>
  GLib.filename_from_uri(GLib.Uri.resolve_relative(import.meta.url, path, GLib.UriFlags.NONE))[0];

export async function run() {
  const results = [];
  for (const [provider, Reader] of [
    ["claude", ClaudeReader],
    ["grok", GrokReader],
    ["cursor", CursorReader],
  ]) {
    const name = provider + " uses fresh local readings only, including after Force Refresh";
    const dir = GLib.dir_make_tmp("limits-local-XXXXXX");
    const file = dir + "/" + provider + "-usage.json";
    const reader = new Reader(
      monitorFor(provider, { stateDir: dir, authPath: "/ignored", cliPath: "/ignored" }),
    );
    try {
      const command = [
        "python3",
        "-I",
        local("../../src/provider-usage.py"),
        "--directory",
        dir,
        provider,
      ];
      assertEqual((await reader.read()).status, "unavailable");
      if (provider === "claude") {
        const data = JSON.parse(
          new TextDecoder().decode(
            GLib.file_get_contents(local("../fixtures/claude-status-line.json"))[1],
          ),
        );
        data.session_id = "private";
        data.rate_limits.five_hour.extra = "private";
        data.rate_limits.other = "private";
        const response = await runSubprocess(command, { input: JSON.stringify(data) });
        assertEqual(response.stdout.trim(), "5h 25% | 7d 60%");
      } else {
        const extra =
          provider === "grok"
            ? ["--prepaid-balance", "0", "--unified-billing", "no"]
            : [
                "--auto-percent",
                "45",
                "--api-percent",
                "35",
                "--remaining-credits",
                "5.75",
                "--limit-reached",
                "yes",
                "--spend-limit-used",
                "1.5",
              ];
        await runSubprocess([...command, "25", "--reset", "4070908800", "--plan", "Pro", ...extra]);
      }
      const data = new TextDecoder().decode(GLib.file_get_contents(file)[1]);
      assertEqual(data.includes("private"), false);
      const record = JSON.parse(data);
      const result = await reader.read({ force: true });
      assertEqual(result.status, "ok");
      assertEqual(result.fields[0]?.value, 25);
      assertEqual(result.fields[1]?.value, 75);
      const fields = new Map(result.fields.map((f) => [f.name, f.value]));
      if (provider === "grok") {
        assertEqual(fields.get("prepaid_balance"), 0);
        assertEqual(fields.get("unified_billing"), false);
      } else if (provider === "cursor") {
        assertEqual(fields.get("used_percent_auto"), 45);
        assertEqual(fields.get("used_percent_api"), 35);
        assertEqual(fields.get("remaining_credits"), 5.75);
        assertEqual(fields.get("spend_limit_used"), 1.5);
        assertEqual(fields.get("limit_reached"), true);
      }
      assertEqual(result.lastUpdated, record.recordedAt);
      assertEqual((await reader.read()).lastUpdated, record.recordedAt);
      if (provider === "claude") {
        await runSubprocess(command, { input: "{}" });
        assertEqual((await reader.read()).status, "unavailable");
      }
      for (const invalid of [
        "{",
        data + " ".repeat(8192),
        JSON.stringify({ ...record, provider: "other" }),
        JSON.stringify({
          ...record,
          recordedAt: Date.now() - (provider === "claude" ? 30 * 60 * 1000 : 86400000),
        }),
        JSON.stringify({ ...record, recordedAt: Date.now() + 60000 }),
      ]) {
        GLib.file_set_contents(file, invalid);
        const missing = await reader.read({ force: true });
        assertEqual(missing.status, "unavailable");
        assertEqual(missing.fields.length, 0);
      }
      GLib.unlink(file);
      assertEqual((await reader.read()).status, "unavailable");
      results.push({ name, passed: true });
    } catch (error) {
      results.push({ name, passed: false, error: String(error) + " " + error.stack });
    } finally {
      reader.destroy();
      GLib.unlink(file);
      GLib.rmdir(dir);
    }
  }
  return results;
}
