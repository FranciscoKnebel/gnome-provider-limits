export type FieldType = "percent" | "count" | "tokens" | "cost" | "timestamp" | "bool" | "text";

/** Whether a percent field reports used share or remaining share of its window. */
export type FieldValueKind = "used" | "remaining";

export type FieldZone = "status" | "panel";

export type FieldCategory = "limit" | "telemetry";

export interface FieldValueByType {
  percent: number;
  count: number;
  tokens: number;
  cost: number;
  timestamp: number;
  bool: boolean;
  text: string;
}

export type FieldValueFor<T extends FieldType> = FieldValueByType[T];

export interface FieldDef<TName extends string = string> {
  readonly name: TName;
  readonly label: string;
  readonly type: FieldType;
  readonly category: FieldCategory;
  readonly resetField?: string;
  /** For percent fields, the direction of the stored value. Absent means "used". */
  readonly valueKind?: FieldValueKind;
}
