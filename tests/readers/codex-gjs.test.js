import GLib from "gi://GLib";

import { assertEqual } from "../helpers/assert.js";
import { monitorFor } from "../mocks/monitor-config.js";

const { FieldStatus } = await import("../../dist/readers/base.js");
const { CodexReader } = await import("../../dist/readers/codex.js");
const { CODEX_FIELDS } = await import("../../dist/readers/fields.js");
const { deriveDisplayModel } = await import("../../dist/ui/displayModel.js");

export async function run() {
  const name = "Codex displays a weekly-only response in the configured weekly fields";
  const monitor = monitorFor("codex", {
    statusFields: ["used_percent_secondary", "reset_at_secondary"],
    panelFields: ["used_percent_primary", "window_minutes_primary", "window_minutes_secondary"],
  });
  const reader = new CodexReader(monitor);
  // The window layout comes from a live Pro response. Usage and reset values are illustrative.
  const path = GLib.filename_from_uri(
    GLib.Uri.resolve_relative(
      import.meta.url,
      "../fixtures/codex-pro-weekly-usage.json",
      GLib.UriFlags.NONE,
    ),
  )[0];
  reader._readAuth = async () => ({ token: "synthetic", accountId: null });
  reader._http = {
    async getJson(url) {
      if (!url.endsWith("/usage")) return null;
      return JSON.parse(new TextDecoder().decode(GLib.file_get_contents(path)[1]));
    },
    destroy() {},
  };
  try {
    const result = await reader.read();
    const fields = new Map(result.fields.map((field) => [field.name, field]));
    assertEqual(fields.get("used_percent_secondary")?.value, 25);
    assertEqual(fields.get("remaining_percent_secondary")?.value, 75);
    assertEqual(fields.get("reset_at_secondary")?.value, 4070908800000);
    assertEqual(fields.get("window_minutes_secondary")?.value, 10080);
    for (const field of [
      "used_percent_primary",
      "remaining_percent_primary",
      "reset_at_primary",
      "window_minutes_primary",
    ]) {
      assertEqual(fields.get(field)?.status, FieldStatus.NOT_APPLICABLE, field);
    }
    const model = deriveDisplayModel(monitor.id, "codex", result, {
      ...monitor,
      fieldDefs: CODEX_FIELDS,
      locale: "en",
      t: (text) => text,
    });
    assertEqual(model?.statusViews[0]?.hasValue, true);
    assertEqual(model?.statusViews[1]?.hasValue, true);
    assertEqual(model?.facts.diagnostic.kind, null);
    return [{ name, passed: true }];
  } catch (error) {
    return [{ name, passed: false, error: String(error) }];
  } finally {
    reader.destroy();
  }
}
