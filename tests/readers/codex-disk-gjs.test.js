import Gio from "gi://Gio";
import GLib from "gi://GLib";

import { assert, assertEqual } from "../helpers/assert.js";
import { monitorFor } from "../mocks/monitor-config.js";

const { CodexReader } = await import("../../dist/readers/codex.js");
const { runSubprocess } = await import("../../dist/helpers/subprocess.js");
const { clearSqliteCache } = await import("../../dist/helpers/sqlite.js");

const VALID_EVENT = JSON.stringify({
  type: "codex.rate_limits",
  plan_type: "plus",
  rate_limits: {
    allowed: true,
    limit_reached: false,
    primary: { used_percent: 7, window_minutes: 300, reset_at: 1790000000 },
    secondary: { used_percent: 20, window_minutes: 10080, reset_at: 1790500000 },
  },
});

const CREATE_DB = [
  "import sqlite3,sys,json;",
  "c=sqlite3.connect(sys.argv[1]);",
  "c.execute('CREATE TABLE logs (ts INTEGER, feedback_log_body TEXT)');",
  "c.executemany('INSERT INTO logs VALUES (?, ?)', json.loads(sys.argv[2]));",
  "c.commit();",
  "c.close()",
].join("");

export async function run() {
  const name = "Codex Reader skips a malformed newest log row and uses an older valid row";
  const dir = GLib.dir_make_tmp("provider-limits-codex-XXXXXX");
  const db = `${dir}/logs_2.sqlite`;
  const reader = new CodexReader(monitorFor("codex"));
  reader._codexHome = () => dir;

  try {
    const rows = [
      [2, 'noise {"type":"codex.rate_limits","rate_limits": notjson} tail'],
      [1, `websocket event: ${VALID_EVENT} trailing {"type":"other.event"}`],
    ];
    await runSubprocess(["python3", "-c", CREATE_DB, db, JSON.stringify(rows)]);

    const payload = await reader._readFromDisk(new Gio.Cancellable());
    assert(payload !== null, "an older valid row must still be parsed");
    assertEqual(payload.plan_type, "plus");
    assertEqual(payload.rate_limits.primary.used_percent, 7);

    return [{ name, passed: true }];
  } catch (error) {
    return [{ name, passed: false, error: String(error) }];
  } finally {
    clearSqliteCache();
    reader.destroy();
    GLib.unlink(db);
    GLib.rmdir(dir);
  }
}
