import type { ProviderName } from "../constants.js";
import type { MonitorConfig } from "../helpers/monitor-identity.js";
import { type FieldName, PROVIDER_FIELDS } from "./fields.js";
import type { FieldType } from "./fieldTypes.js";
import {
  coerceFieldValue,
  coercePercent,
  coerceTimestamp,
  type FieldValue,
} from "./fieldValues.js";

export const LAST_GOOD_MAX_AGE_MS = 30 * 60 * 1000;

export enum ReaderStatus {
  OK = "ok",
  PARTIAL = "partial",
  ERROR = "error",
  UNAVAILABLE = "unavailable",
  DISABLED = "disabled",
}

export enum FieldStatus {
  OK = "ok",
  UNAVAILABLE = "unavailable",
  /** The provider does not expose this field for the current plan or window. */
  NOT_APPLICABLE = "not_applicable",
  ERROR = "error",
}

/** Full typed names for the two fields of a used/remaining percent pair. */
export interface PercentFieldNames<P extends ProviderName> {
  readonly used: FieldName<P>;
  readonly remaining: FieldName<P>;
}

/** Full typed names for a percent pair plus its companion reset timestamp. */
export interface WindowFieldNames<P extends ProviderName> extends PercentFieldNames<P> {
  readonly reset: FieldName<P>;
}

export interface FieldResult<TName extends string = string> {
  readonly name: TName;
  readonly value: FieldValue | null;
  readonly status: FieldStatus;
  readonly error?: string | null;
}

const FIELD_TYPES = new Map<string, FieldType>();
for (const defs of Object.values(PROVIDER_FIELDS)) {
  for (const def of defs) FIELD_TYPES.set(def.name, def.type);
}

export interface ReaderResult {
  readonly provider: ProviderName;
  readonly status: ReaderStatus;
  readonly fields: readonly FieldResult[];
  readonly lastUpdated: number;
  readonly lastError?: string | null;
  readonly pathsTried?: readonly string[];
  readonly fromCache: boolean;
}

export function isHardStatus(status: ReaderStatus): boolean {
  return status === ReaderStatus.ERROR || status === ReaderStatus.UNAVAILABLE;
}

export function isLimitReached(fields: readonly FieldResult[] | undefined): boolean {
  const field = fields?.find((candidate) => candidate.name === "limit_reached");
  return field?.status === FieldStatus.OK && field.value === true;
}

export interface ReadOptions {
  force?: boolean;
  readonly refreshCycle?: object;
}

export type AbsentFieldStatus = FieldStatus.UNAVAILABLE | FieldStatus.NOT_APPLICABLE;

export function fieldStatusDegrades(status: FieldStatus): boolean {
  return status === FieldStatus.UNAVAILABLE || status === FieldStatus.ERROR;
}

export abstract class BaseReader<P extends ProviderName = ProviderName> {
  private _lastGood: ReaderResult | null = null;

  constructor(protected readonly monitor: MonitorConfig<P>) {}

  protected get providerName(): P {
    return this.monitor.provider;
  }

  abstract read(options?: ReadOptions): Promise<ReaderResult>;

  destroy(): void {}

  /** A field carrying OK always holds a value valid for its declared FieldType. */
  protected _makeField<Name extends FieldName<P>>(
    name: Name,
    value: unknown,
    status: FieldStatus,
    error?: string | null,
  ): FieldResult<Name> {
    const type = FIELD_TYPES.get(name);
    const normalized = type === undefined ? null : (coerceFieldValue(type, value) ?? null);
    return {
      name,
      value: normalized,
      status: status === FieldStatus.OK && normalized === null ? FieldStatus.UNAVAILABLE : status,
      error: error ?? null,
    };
  }

  protected _makeOptionalField<Name extends FieldName<P>>(
    name: Name,
    value: unknown,
  ): FieldResult<Name> {
    return this._makeField(
      name,
      value,
      value == null ? FieldStatus.NOT_APPLICABLE : FieldStatus.OK,
    );
  }

  protected _makePercentFieldPair(
    names: PercentFieldNames<P>,
    usedPct: number | null | undefined,
    status: FieldStatus,
  ): [FieldResult, FieldResult] {
    const used = coercePercent(usedPct);
    return [
      this._makeField(names.used, used, status),
      this._makeField(names.remaining, used === null ? null : 100 - used, status),
    ];
  }

  protected _makeAbsentWindowFields(
    names: WindowFieldNames<P>,
    status: AbsentFieldStatus,
  ): FieldResult[] {
    return [
      this._makeField(names.used, null, status),
      this._makeField(names.remaining, null, status),
      this._makeField(names.reset, null, status),
    ];
  }

  protected _makeWindowFields(
    names: WindowFieldNames<P>,
    data:
      | {
          used_percent?: number | null | undefined;
          reset_at?: number | null | undefined;
        }
      | null
      | undefined,
    resetStatus: AbsentFieldStatus = FieldStatus.UNAVAILABLE,
  ): FieldResult[] {
    if (!data) {
      return this._makeAbsentWindowFields(names, FieldStatus.UNAVAILABLE);
    }
    const resetStatusResolved =
      coerceTimestamp(data.reset_at) !== null ? FieldStatus.OK : resetStatus;
    return [
      ...this._makePercentFieldPair(names, data.used_percent ?? null, FieldStatus.OK),
      this._makeField(names.reset, data.reset_at ?? null, resetStatusResolved),
    ];
  }

  protected _okResult(fields: readonly FieldResult[], pathsTried: readonly string[]): ReaderResult {
    return {
      provider: this.providerName,
      status: ReaderStatus.OK,
      fields,
      lastUpdated: Date.now(),
      pathsTried,
      fromCache: false,
    };
  }

  protected _partialResult(
    fields: readonly FieldResult[],
    pathsTried: readonly string[],
    lastError?: string,
  ): ReaderResult {
    return {
      provider: this.providerName,
      status: ReaderStatus.PARTIAL,
      fields,
      lastUpdated: Date.now(),
      lastError: lastError ?? null,
      pathsTried,
      fromCache: false,
    };
  }

  protected _errorResult(message: string, pathsTried: readonly string[]): ReaderResult {
    return {
      provider: this.providerName,
      status: ReaderStatus.ERROR,
      fields: [],
      lastUpdated: Date.now(),
      lastError: message,
      pathsTried,
      fromCache: false,
    };
  }

  protected _isFreshResult(result: ReaderResult): boolean {
    return (
      !result.fromCache &&
      (result.status === ReaderStatus.OK || result.status === ReaderStatus.PARTIAL)
    );
  }

  protected _finalizeResult(
    result: ReaderResult | null,
    pathsTried: readonly string[],
    fallbackMessage: string,
  ): ReaderResult {
    if (result && this._isFreshResult(result)) {
      this._lastGood = result;
      return result;
    }
    return this._lastGoodOrError(result?.lastError ?? fallbackMessage, pathsTried);
  }

  protected _lastGoodOrError(message: string, pathsTried: readonly string[]): ReaderResult {
    const lastGood = this._lastGood;
    if (!lastGood || Date.now() - lastGood.lastUpdated > LAST_GOOD_MAX_AGE_MS) {
      return this._errorResult(message, pathsTried);
    }

    return {
      provider: this.providerName,
      status: ReaderStatus.PARTIAL,
      fields: lastGood.fields,
      lastUpdated: lastGood.lastUpdated,
      lastError: message,
      pathsTried: [...pathsTried, "last-known-good"],
      fromCache: true,
    };
  }

  protected _classifyResult(
    fields: FieldResult[],
    pathsTried: readonly string[],
    prefix?: string,
    partialError?: string,
  ): ReaderResult {
    const hasAny = fields.some((f) => f.status === FieldStatus.OK);
    if (!hasAny) {
      return this._errorResult(`${prefix ?? this.providerName}: no usable fields.`, pathsTried);
    }

    const hasUnavailable = fields.some((f) => fieldStatusDegrades(f.status));
    return hasUnavailable
      ? this._partialResult(
          fields,
          pathsTried,
          partialError ?? `${prefix ?? this.providerName}: some fields unavailable.`,
        )
      : this._okResult(fields, pathsTried);
  }
}
