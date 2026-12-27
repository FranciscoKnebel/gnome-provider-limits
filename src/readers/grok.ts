import { gettext as _ } from "../helpers/gettext.js";
import type { MonitorConfig } from "../helpers/monitor-identity.js";
import { type FieldResult, FieldStatus } from "./base.js";
import { LocalUsageReader } from "./localUsage.js";
import { parseManualUsage } from "./manualParser.js";

export class GrokReader extends LocalUsageReader<"grok"> {
  constructor(monitor: MonitorConfig<"grok">) {
    super(monitor, "Grok");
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
      this._makeOptionalField("prepaid_balance", usage.prepaidBalance),
      this._makeOptionalField("unified_billing", usage.unifiedBilling),
      this._makeOptionalField("plan_type", usage.plan),
      this._makeField("usage_source", "local disk", FieldStatus.OK),
    ];
  }
}
