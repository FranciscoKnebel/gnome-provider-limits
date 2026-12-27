import GLib from "gi://GLib";

import { runSubprocess } from "../../dist/helpers/subprocess.js";
import { CursorReader } from "../../dist/readers/cursor.js";
import { PROVIDER_FIELDS } from "../../dist/readers/fields.js";
import { GrokReader } from "../../dist/readers/grok.js";
import { assertDeepEqual, assertEqual } from "../helpers/assert.js";
import { monitorFor } from "../mocks/monitor-config.js";

const resolvePath = (relative) =>
  GLib.filename_from_uri(
    GLib.Uri.resolve_relative(import.meta.url, relative, GLib.UriFlags.NONE),
  )[0];

async function verifyImport(provider, dir, reader) {
  const input = dir + "/export.csv";
  try {
    GLib.file_set_contents(
      input,
      GLib.file_get_contents(resolvePath("../fixtures/telemetry/usage.csv"))[1],
    );
    await runSubprocess([
      "python3",
      "-I",
      resolvePath("../../src/provider-telemetry.py"),
      "--directory",
      dir,
      provider,
      "export",
      input,
    ]);
    const imported = await reader.read({ force: true });
    assertEqual(imported.status, "ok");
    assertEqual(imported.fields.find((f) => f.name === "total_tokens").value, 3000);
    assertEqual(imported.fields.find((f) => f.name === "reported_cost").value, 0.35);
    assertEqual(imported.fields.find((f) => f.name === "used_percent_credits").value, null);
  } finally {
    GLib.unlink(input);
  }
}

export async function run() {
  const results = [];
  const isolation = "Collector environment variables stay out of Reader subprocesses";
  try {
    const names = [
      "PROVIDER_LIMITS_ADMIN_KEY",
      "PROVIDER_LIMITS_MEMBER_EMAIL",
      "PROVIDER_LIMITS_AGENT_ID",
      "PROVIDER_LIMITS_SDK_KEY",
    ];
    await runSubprocess(
      [
        "python3",
        "-I",
        "-c",
        "import os, sys; assert not set(sys.argv[1:]).intersection(os.environ)",
        ...names,
      ],
      { env: Object.fromEntries(names.map((name) => [name, "synthetic"])) },
    );
    results.push({ name: isolation, passed: true });
  } catch (e) {
    results.push({ name: isolation, passed: false, error: String(e) });
  }
  for (const [provider, Reader] of [
    ["grok", GrokReader],
    ["cursor", CursorReader],
  ]) {
    for (const mode of ["sdk", "enterprise", "export"]) {
      const name =
        provider +
        " selects only fresh " +
        mode +
        " data and never falls back to a manual percentage";
      const dir = GLib.dir_make_tmp("provider-monitor-XXXXXX");
      const reader = new Reader(monitorFor(provider, { usageMode: mode, stateDir: dir }));
      const path = dir + "/" + provider + "-" + mode + ".json";
      const manual = dir + "/" + provider + "-usage.json";
      const now = Date.now();
      const data =
        mode === "enterprise"
          ? { onDemandSpend: 0, includedSpend: 4, includedPercentUsed: 33, autoPercentUsed: 18 }
          : { totalTokens: 8000, reportedCost: 0.25 };
      const record = {
        ...data,
        source: mode,
        provider,
        recordedAt: now,
        usedPercent: 100,
        resetAt: now + 80000,
        plan: "private",
      };
      const write = (value) => GLib.file_set_contents(path, JSON.stringify(value));
      try {
        GLib.file_set_contents(
          manual,
          JSON.stringify({ provider, recordedAt: now, usedPercent: 55 }),
        );
        assertEqual((await reader.read()).status, "unavailable");
        if (mode === "export") await verifyImport(provider, dir, reader);
        write(record);
        const result = await reader.read();
        assertEqual(result.status, "ok");
        assertEqual(result.lastUpdated, now);
        assertDeepEqual(
          result.fields.map((f) => f.name).toSorted(),
          PROVIDER_FIELDS[provider].map((f) => f.name).toSorted(),
        );
        const field = (key) => result.fields.find((item) => item.name === key);
        assertEqual(field("used_percent_credits").value, mode === "enterprise" ? 33 : null);
        assertEqual(field("reset_at_credits").status, "not_applicable");
        assertEqual(field("plan_type").value, null);
        if (mode === "enterprise") {
          assertEqual(field("remaining_percent_credits").value, 67);
          assertEqual(field("spend_limit_used").value, 0);
          if (provider === "cursor") assertEqual(field("remaining_percent_auto").value, 82);
          write({ provider, source: mode, recordedAt: now, overallSpend: 8 });
          const spendOnly = await reader.read({ force: true });
          assertEqual(spendOnly.status, "ok");
          assertEqual(spendOnly.fields.find((f) => f.name === "used_percent_credits").value, null);
        } else {
          assertEqual(field("total_tokens").value, 8000);
          assertEqual(field("reported_cost").value, 0.25);
          assertEqual(field("used_percent_credits").status, "not_applicable");
        }
        for (const invalid of [
          { source: "manual" },
          { provider: "other" },
          { recordedAt: now - (mode === "export" ? 86400000 : 1800000) },
        ]) {
          write({ ...record, ...invalid });
          assertEqual((await reader.read({ force: true })).status, "unavailable");
        }
        results.push({ name, passed: true });
      } catch (error) {
        results.push({ name, passed: false, error: String(error) + " " + error.stack });
      } finally {
        reader.destroy();
        GLib.unlink(manual);
        GLib.unlink(path);
        GLib.rmdir(dir);
      }
    }
  }
  return results;
}
