import { gettext as _ } from "../helpers/gettext.js";
import type { MonitorConfig } from "../helpers/monitor-identity.js";
import { type FieldResult, FieldStatus } from "./base.js";
import { parseClaudeStatusLine } from "./claudeParser.js";
import { LocalUsageReader } from "./localUsage.js";

export class ClaudeReader extends LocalUsageReader<"claude"> {
  constructor(monitor: MonitorConfig<"claude">) {
    super(monitor, "Claude");
  }

  protected unavailable(): string {
    return _("No recent Claude limits. Configure the Claude Code status line.");
  }

  protected fields(raw: unknown, now: number): FieldResult[] | null {
    const limits = parseClaudeStatusLine(raw, now);
    if (!limits) return null;
    const fields: FieldResult[] = [];
    for (const id of ["session", "weekly"] as const) {
      fields.push(
        ...this._makeWindowFields(
          {
            used: `used_percent_${id}`,
            remaining: `remaining_percent_${id}`,
            reset: `reset_at_${id}`,
          },
          limits[id],
          FieldStatus.NOT_APPLICABLE,
        ),
      );
    }
    return fields;
  }
}
