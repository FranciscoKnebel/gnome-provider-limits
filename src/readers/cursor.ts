import { gettext as _ } from "../helpers/gettext.js";
import type { MonitorConfig } from "../helpers/monitor-identity.js";
import { type FieldResult, FieldStatus } from "./base.js";
import { LocalUsageReader } from "./localUsage.js";
import { parseManualUsage } from "./manualParser.js";

export class CursorReader extends LocalUsageReader<"cursor"> {
  constructor(monitor: MonitorConfig<"cursor">) {
    super(monitor, "Cursor");
  }

  protected unavailable(): string {
    return _("No recent manual reading. Update the local usage file.");
  }

  protected fields(raw: unknown, now: number): FieldResult[] | null {
    const usage = parseManualUsage(raw, now);
    if (!usage) return null;
    return [
      ...this._makeWindowFields(
        {
          used: "used_percent_credits",
          remaining: "remaining_percent_credits",
          reset: "reset_at_credits",
        },
        {
          used_percent: usage.usedPercent,
          reset_at: usage.resetAt,
        },
        FieldStatus.NOT_APPLICABLE,
      ),
      ...this._makePercentFieldPair(
        { used: "used_percent_auto", remaining: "remaining_percent_auto" },
        usage.usedPercentAuto,
        usage.usedPercentAuto === null ? FieldStatus.NOT_APPLICABLE : FieldStatus.OK,
      ),
      ...this._makePercentFieldPair(
        { used: "used_percent_api", remaining: "remaining_percent_api" },
        usage.usedPercentApi,
        usage.usedPercentApi === null ? FieldStatus.NOT_APPLICABLE : FieldStatus.OK,
      ),
      this._makeOptionalField("remaining_credits", usage.remainingCredits),
      this._makeOptionalField("spend_limit_used", usage.spendLimitUsed),
      this._makeOptionalField("limit_reached", usage.limitReached),
      this._makeOptionalField("plan_type", usage.plan),
      this._makeField("usage_source", "local disk", FieldStatus.OK),
    ];
  }
}
