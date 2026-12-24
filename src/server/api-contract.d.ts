import type { ProviderName } from "../constants.js";
import type { MonitorVisibility } from "../helpers/monitor-identity.js";
import type { FieldStatus, ReaderStatus } from "../readers/base.js";
import type { FieldCategory, FieldType, FieldValueKind } from "../readers/fieldTypes.js";
import type { DisplayStatus } from "../ui/displayStatus.js";
import type { ProviderSeverity, ProviderState } from "../ui/providerHealth.js";

export interface HealthResponse {
  readonly apiVersion: 1;
  readonly status: "ok";
}

export interface PairRequest {
  readonly code: string;
  readonly deviceName: string;
  readonly platform: "android";
  readonly appVersion: string;
}

export interface PairResponse {
  readonly apiVersion: 1;
  readonly serverId: string;
  readonly serverName: string;
  readonly deviceId: string;
  readonly deviceToken: string;
}

export interface SnapshotMetadata {
  readonly apiVersion: 1;
  readonly serverTime: number;
  readonly lastRefreshAt: number | null;
}

export interface InfoResponse extends SnapshotMetadata {
  readonly extensionVersion: string;
  readonly startedAt: number;
}

export interface MonitorHealth {
  readonly severity: ProviderSeverity;
  readonly displayStatus: `${DisplayStatus}`;
  readonly state: ProviderState;
}

export interface PrimaryField {
  readonly field: string;
  readonly label: string;
  readonly usedPercent: number;
  readonly remainingPercent: number;
  readonly resetAt: number | null;
  readonly status: `${FieldStatus.OK}`;
}

export interface SnapshotField {
  readonly name: string;
  readonly label: string;
  readonly type: FieldType;
  readonly category: FieldCategory;
  readonly valueKind: FieldValueKind | null;
  readonly resetField: string | null;
  readonly value: number | boolean | string | null;
  readonly status: `${FieldStatus}`;
  readonly error: string | null;
  readonly displayValue: string | null;
  readonly resetAt: number | null;
}

export interface MonitorSummary {
  readonly id: string;
  readonly provider: ProviderName;
  readonly displayName: string;
  readonly shortDisplayName: string;
  readonly enabled: boolean;
  readonly visibility: MonitorVisibility;
  readonly status: `${ReaderStatus}` | "pending";
  readonly health: MonitorHealth | null;
  readonly lastUpdated: number | null;
  readonly fromCache: boolean;
  readonly lastError: string | null;
  readonly primary: PrimaryField | null;
}

export interface MonitorDetail extends MonitorSummary {
  readonly statusFields: readonly string[];
  readonly panelFields: readonly string[];
  readonly fields: readonly SnapshotField[];
}

export interface MonitorsResponse extends SnapshotMetadata {
  readonly monitors: readonly MonitorSummary[];
}

export type UsageResponse = MonitorsResponse;

export interface MonitorResponse extends SnapshotMetadata {
  readonly monitor: MonitorDetail;
}

export type ApiErrorCode =
  | "invalid_pairing_code"
  | "unauthorized"
  | "forbidden_origin"
  | "pairing_disabled"
  | "not_found"
  | "method_not_allowed"
  | "too_many_devices"
  | "pairing_code_expired"
  | "pairing_rate_limited"
  | "rate_limited"
  | "internal_error";

export interface ErrorResponse {
  readonly error: {
    readonly code: ApiErrorCode;
    readonly message: string;
  };
}
