import { gettext as _ } from "../helpers/gettext.js";
import type { MonitorConfig } from "../helpers/monitor-identity.js";
import { type FieldResult, FieldStatus } from "./base.js";
import { LocalUsageReader } from "./localUsage.js";
import { parseUsageReading } from "./telemetryParser.js";

export class CursorReader extends LocalUsageReader<"cursor"> {
  constructor(monitor: MonitorConfig<"cursor">, extensionPath?: string) {
    super(monitor, "Cursor", extensionPath);
  }

  protected unavailable(): string {
    return _("No recent reading. Check the selected usage source and directory.");
  }

  protected fields(raw: unknown, now: number): FieldResult[] | null {
    const usage = parseUsageReading(raw, this.monitor.usageMode, now, this.providerName);
    if (!usage) return null;
    const names = {
      used: "used_percent_credits",
      remaining: "remaining_percent_credits",
      reset: "reset_at_credits",
    } as const;
    return [
      ...(usage.usedPercent === null
        ? this._makeAbsentWindowFields(names, FieldStatus.NOT_APPLICABLE)
        : this._makeWindowFields(
            names,
            { used_percent: usage.usedPercent, reset_at: usage.resetAt },
            FieldStatus.NOT_APPLICABLE,
          )),
      this._makeOptionalField("total_tokens", usage.totalTokens),
      this._makeOptionalField("reported_cost", usage.reportedCost),
      this._makeOptionalField("included_spend", usage.includedSpend),
      this._makeOptionalField("overall_spend", usage.overallSpend),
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
      this._makeField("usage_source", usage.source, FieldStatus.OK),
    ];
  }
}
