import type { ProviderName } from "../constants.js";
import type { MonitorValues, UsageMode } from "../helpers/monitor-identity.js";
import type { FieldDef } from "./fieldTypes.js";

interface ProviderDefaults {
  readonly displayName: string;
  readonly shortDisplayName: string;
  readonly statusFields: readonly string[];
  readonly panelFields: readonly string[];
}

/** Single source of truth for default display names and default field zones. */
export const PROVIDER_DEFAULTS: Record<ProviderName, ProviderDefaults> = {
  codex: {
    displayName: "Codex",
    shortDisplayName: "codex",
    statusFields: ["used_percent_primary", "reset_at_primary"],
    panelFields: [
      "used_percent_secondary",
      "reset_at_secondary",
      "window_minutes_primary",
      "window_minutes_secondary",
      "limit_reached",
      "plan_type",
      "reset_credits_available",
      "reset_credits_expire_at",
    ],
  },
  claude: {
    displayName: "Claude",
    shortDisplayName: "claude",
    statusFields: ["used_percent_session", "reset_at_session"],
    panelFields: ["used_percent_weekly", "reset_at_weekly"],
  },
  opencode: {
    displayName: "OpenCode Go",
    shortDisplayName: "opc",
    statusFields: ["used_percent_rolling", "reset_at_rolling"],
    panelFields: [
      "used_percent_weekly",
      "reset_at_weekly",
      "used_percent_monthly",
      "reset_at_monthly",
      "limit_reached",
      "total_cost",
      "sessions_count",
      "usage_source",
    ],
  },
  grok: {
    displayName: "Grok",
    shortDisplayName: "grok",
    statusFields: ["used_percent_credits", "reset_at_credits"],
    panelFields: [
      "remaining_percent_credits",
      "prepaid_balance",
      "unified_billing",
      "plan_type",
      "usage_source",
    ],
  },
  cursor: {
    displayName: "Cursor",
    shortDisplayName: "cursor",
    statusFields: ["used_percent_credits", "reset_at_credits"],
    panelFields: [
      "remaining_percent_credits",
      "used_percent_auto",
      "used_percent_api",
      "remaining_credits",
      "spend_limit_used",
      "limit_reached",
      "plan_type",
      "usage_source",
    ],
  },
  google: {
    displayName: "Google",
    shortDisplayName: "google",
    statusFields: ["used_percent_session", "reset_at_session"],
    panelFields: [
      "used_percent_weekly",
      "reset_at_weekly",
      "used_percent_3p_session",
      "used_percent_3p_weekly",
      "limit_reached",
      "plan_type",
      "usage_source",
    ],
  },
};

export const CODEX_FIELDS = [
  {
    name: "used_percent_primary",
    label: "Used % (primary)",
    type: "percent",
    valueKind: "used",
    category: "limit",
    resetField: "reset_at_primary",
  },
  {
    name: "remaining_percent_primary",
    label: "Remaining % (primary)",
    type: "percent",
    valueKind: "remaining",
    category: "limit",
    resetField: "reset_at_primary",
  },
  {
    name: "reset_at_primary",
    label: "Reset at (primary)",
    type: "timestamp",
    category: "limit",
  },
  {
    name: "used_percent_secondary",
    label: "Used % (secondary)",
    type: "percent",
    valueKind: "used",
    category: "limit",
    resetField: "reset_at_secondary",
  },
  {
    name: "remaining_percent_secondary",
    label: "Remaining % (secondary)",
    type: "percent",
    valueKind: "remaining",
    category: "limit",
    resetField: "reset_at_secondary",
  },
  {
    name: "reset_at_secondary",
    label: "Reset at (secondary)",
    type: "timestamp",
    category: "limit",
  },
  {
    name: "window_minutes_primary",
    label: "Primary window (min)",
    type: "count",
    category: "limit",
  },
  {
    name: "window_minutes_secondary",
    label: "Secondary window (min)",
    type: "count",
    category: "limit",
  },
  {
    name: "limit_reached",
    label: "Limit reached",
    type: "bool",
    category: "limit",
  },
  {
    name: "plan_type",
    label: "Plan type",
    type: "text",
    category: "telemetry",
  },
  {
    name: "reset_credits_available",
    label: "Resets available",
    type: "count",
    category: "limit",
  },
  {
    name: "reset_credits_expire_at",
    label: "Resets expire at",
    type: "timestamp",
    category: "limit",
  },
] as const satisfies readonly FieldDef[];

export const CLAUDE_FIELDS = [
  {
    name: "used_percent_session",
    label: "Used % (session 5h)",
    type: "percent",
    valueKind: "used",
    category: "limit",
    resetField: "reset_at_session",
  },
  {
    name: "remaining_percent_session",
    label: "Remaining % (session 5h)",
    type: "percent",
    valueKind: "remaining",
    category: "limit",
    resetField: "reset_at_session",
  },
  {
    name: "reset_at_session",
    label: "Reset at (session)",
    type: "timestamp",
    category: "limit",
  },
  {
    name: "used_percent_weekly",
    label: "Used % (weekly)",
    type: "percent",
    valueKind: "used",
    category: "limit",
    resetField: "reset_at_weekly",
  },
  {
    name: "remaining_percent_weekly",
    label: "Remaining % (weekly)",
    type: "percent",
    valueKind: "remaining",
    category: "limit",
    resetField: "reset_at_weekly",
  },
  {
    name: "reset_at_weekly",
    label: "Reset at (weekly)",
    type: "timestamp",
    category: "limit",
  },
] as const satisfies readonly FieldDef[];

export const OPENCODE_FIELDS = [
  {
    name: "used_percent_rolling",
    label: "Used % (rolling 5h)",
    type: "percent",
    valueKind: "used",
    category: "limit",
    resetField: "reset_at_rolling",
  },
  {
    name: "remaining_percent_rolling",
    label: "Remaining % (rolling 5h)",
    type: "percent",
    valueKind: "remaining",
    category: "limit",
    resetField: "reset_at_rolling",
  },
  {
    name: "reset_at_rolling",
    label: "Reset at (rolling)",
    type: "timestamp",
    category: "limit",
  },
  {
    name: "used_percent_weekly",
    label: "Used % (weekly)",
    type: "percent",
    valueKind: "used",
    category: "limit",
    resetField: "reset_at_weekly",
  },
  {
    name: "remaining_percent_weekly",
    label: "Remaining % (weekly)",
    type: "percent",
    valueKind: "remaining",
    category: "limit",
    resetField: "reset_at_weekly",
  },
  {
    name: "reset_at_weekly",
    label: "Reset at (weekly)",
    type: "timestamp",
    category: "limit",
  },
  {
    name: "used_percent_monthly",
    label: "Used % (monthly)",
    type: "percent",
    valueKind: "used",
    category: "limit",
    resetField: "reset_at_monthly",
  },
  {
    name: "remaining_percent_monthly",
    label: "Remaining % (monthly)",
    type: "percent",
    valueKind: "remaining",
    category: "limit",
    resetField: "reset_at_monthly",
  },
  {
    name: "reset_at_monthly",
    label: "Reset at (monthly)",
    type: "timestamp",
    category: "limit",
  },
  {
    name: "limit_reached",
    label: "Limit reached",
    type: "bool",
    category: "limit",
  },
  {
    name: "total_cost",
    label: "Total cost",
    type: "cost",
    category: "telemetry",
  },
  {
    name: "sessions_count",
    label: "Sessions count",
    type: "count",
    category: "telemetry",
  },
  {
    name: "usage_source",
    label: "Usage source",
    type: "text",
    category: "telemetry",
  },
] as const satisfies readonly FieldDef[];

const USAGE_TELEMETRY = [
  { name: "total_tokens", label: "Total tokens", type: "tokens", category: "telemetry" },
  { name: "reported_cost", label: "Reported cost", type: "cost", category: "telemetry" },
  { name: "included_spend", label: "Included spend", type: "cost", category: "telemetry" },
  { name: "overall_spend", label: "Overall spend", type: "cost", category: "telemetry" },
] as const satisfies readonly FieldDef[];

export const GROK_FIELDS = [
  ...USAGE_TELEMETRY,
  { name: "spend_limit_used", label: "On-demand spend", type: "cost", category: "telemetry" },
  {
    name: "used_percent_credits",
    label: "Used % (credits)",
    type: "percent",
    valueKind: "used",
    category: "limit",
    resetField: "reset_at_credits",
  },
  {
    name: "remaining_percent_credits",
    label: "Remaining % (credits)",
    type: "percent",
    valueKind: "remaining",
    category: "limit",
    resetField: "reset_at_credits",
  },
  {
    name: "reset_at_credits",
    label: "Reset at (credits)",
    type: "timestamp",
    category: "limit",
  },
  {
    name: "prepaid_balance",
    label: "Purchased credits",
    type: "cost",
    category: "telemetry",
  },
  {
    name: "unified_billing",
    label: "Shared subscription credits",
    type: "bool",
    category: "telemetry",
  },
  {
    name: "plan_type",
    label: "Plan type",
    type: "text",
    category: "telemetry",
  },
  {
    name: "usage_source",
    label: "Usage source",
    type: "text",
    category: "telemetry",
  },
] as const satisfies readonly FieldDef[];

export const CURSOR_FIELDS = [
  ...USAGE_TELEMETRY,
  {
    name: "used_percent_credits",
    label: "Used % (credits)",
    type: "percent",
    valueKind: "used",
    category: "limit",
    resetField: "reset_at_credits",
  },
  {
    name: "remaining_percent_credits",
    label: "Remaining % (credits)",
    type: "percent",
    valueKind: "remaining",
    category: "limit",
    resetField: "reset_at_credits",
  },
  {
    name: "reset_at_credits",
    label: "Reset at (credits)",
    type: "timestamp",
    category: "limit",
  },
  {
    name: "used_percent_auto",
    label: "Used % (Auto + Composer)",
    type: "percent",
    valueKind: "used",
    category: "limit",
    resetField: "reset_at_auto",
  },
  {
    name: "remaining_percent_auto",
    label: "Remaining % (Auto + Composer)",
    type: "percent",
    valueKind: "remaining",
    category: "limit",
    resetField: "reset_at_auto",
  },
  {
    name: "used_percent_api",
    label: "Used % (API pool)",
    type: "percent",
    valueKind: "used",
    category: "limit",
    resetField: "reset_at_api",
  },
  {
    name: "remaining_percent_api",
    label: "Remaining % (API pool)",
    type: "percent",
    valueKind: "remaining",
    category: "limit",
    resetField: "reset_at_api",
  },
  {
    name: "remaining_credits",
    label: "Remaining credits",
    type: "cost",
    category: "telemetry",
  },
  {
    name: "spend_limit_used",
    label: "On-demand spend",
    type: "cost",
    category: "telemetry",
  },
  {
    name: "limit_reached",
    label: "Limit reached",
    type: "bool",
    category: "limit",
  },
  {
    name: "plan_type",
    label: "Plan type",
    type: "text",
    category: "telemetry",
  },
  {
    name: "usage_source",
    label: "Usage source",
    type: "text",
    category: "telemetry",
  },
] as const satisfies readonly FieldDef[];

export const GOOGLE_FIELDS = [
  {
    name: "used_percent_session",
    label: "Used % (session 5h)",
    type: "percent",
    valueKind: "used",
    category: "limit",
    resetField: "reset_at_session",
  },
  {
    name: "remaining_percent_session",
    label: "Remaining % (session 5h)",
    type: "percent",
    valueKind: "remaining",
    category: "limit",
    resetField: "reset_at_session",
  },
  {
    name: "reset_at_session",
    label: "Reset at (session)",
    type: "timestamp",
    category: "limit",
  },
  {
    name: "used_percent_weekly",
    label: "Used % (weekly)",
    type: "percent",
    valueKind: "used",
    category: "limit",
    resetField: "reset_at_weekly",
  },
  {
    name: "remaining_percent_weekly",
    label: "Remaining % (weekly)",
    type: "percent",
    valueKind: "remaining",
    category: "limit",
    resetField: "reset_at_weekly",
  },
  {
    name: "reset_at_weekly",
    label: "Reset at (weekly)",
    type: "timestamp",
    category: "limit",
  },
  {
    name: "used_percent_3p_session",
    label: "Used % (Claude & GPT 5h)",
    type: "percent",
    valueKind: "used",
    category: "limit",
    resetField: "reset_at_3p_session",
  },
  {
    name: "remaining_percent_3p_session",
    label: "Remaining % (Claude & GPT 5h)",
    type: "percent",
    valueKind: "remaining",
    category: "limit",
    resetField: "reset_at_3p_session",
  },
  {
    name: "reset_at_3p_session",
    label: "Reset at (Claude & GPT 5h)",
    type: "timestamp",
    category: "limit",
  },
  {
    name: "used_percent_3p_weekly",
    label: "Used % (Claude & GPT weekly)",
    type: "percent",
    valueKind: "used",
    category: "limit",
    resetField: "reset_at_3p_weekly",
  },
  {
    name: "remaining_percent_3p_weekly",
    label: "Remaining % (Claude & GPT weekly)",
    type: "percent",
    valueKind: "remaining",
    category: "limit",
    resetField: "reset_at_3p_weekly",
  },
  {
    name: "reset_at_3p_weekly",
    label: "Reset at (Claude & GPT weekly)",
    type: "timestamp",
    category: "limit",
  },
  {
    name: "limit_reached",
    label: "Limit reached",
    type: "bool",
    category: "limit",
  },
  {
    name: "plan_type",
    label: "Plan type",
    type: "text",
    category: "telemetry",
  },
  {
    name: "usage_source",
    label: "Usage source",
    type: "text",
    category: "telemetry",
  },
] as const satisfies readonly FieldDef[];

export const PROVIDER_FIELDS = {
  codex: CODEX_FIELDS,
  claude: CLAUDE_FIELDS,
  opencode: OPENCODE_FIELDS,
  grok: GROK_FIELDS,
  cursor: CURSOR_FIELDS,
  google: GOOGLE_FIELDS,
} as const satisfies Record<ProviderName, readonly FieldDef[]>;

/** Field names are a type-level union sourced from the declarations above. */
export type FieldName<P extends ProviderName = ProviderName> =
  (typeof PROVIDER_FIELDS)[P][number]["name"];

function fieldDefaults(provider: ProviderName, mode: UsageMode) {
  if ((provider !== "grok" && provider !== "cursor") || mode === "manual")
    return PROVIDER_DEFAULTS[provider];
  if (mode === "enterprise")
    return {
      statusFields: ["used_percent_credits", "spend_limit_used"],
      panelFields: [
        "included_spend",
        "overall_spend",
        ...(provider === "cursor" ? ["used_percent_auto", "used_percent_api"] : []),
        "usage_source",
      ],
    };
  return { statusFields: ["total_tokens"], panelFields: ["reported_cost", "usage_source"] };
}

export function defaultValuesFor<P extends ProviderName>(
  provider: P,
  mode: UsageMode = "manual",
): MonitorValues<P> {
  const defaults = PROVIDER_DEFAULTS[provider];
  const fields = fieldDefaults(provider, mode);
  return {
    provider,
    enabled: true,
    visibility: "both",
    mobileVisible: true,
    displayName: defaults.displayName,
    shortDisplayName: defaults.shortDisplayName,
    authPath: "",
    cliPath: "",
    stateDir: "",
    usageMode: mode,
    collector: "",
    statusFields: [...fields.statusFields],
    panelFields: [...fields.panelFields],
  };
}
