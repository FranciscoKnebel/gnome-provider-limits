import { asMonitorId } from "../../src/helpers/monitor-identity.js";
import {
  BaseReader,
  FieldStatus,
  fieldStatusDegrades,
  ReaderStatus,
  type AbsentFieldStatus,
  type FieldResult,
  type PercentFieldNames,
  type ReaderResult,
  type WindowFieldNames,
} from "../../src/readers/base.js";
import { defaultValuesFor } from "../../src/readers/fields.js";

const PRIMARY_NAMES = {
  used: "used_percent_primary",
  remaining: "remaining_percent_primary",
  reset: "reset_at_primary",
} as const;

const SECONDARY_NAMES = {
  used: "used_percent_secondary",
  remaining: "remaining_percent_secondary",
  reset: "reset_at_secondary",
} as const;

class TestReader extends BaseReader<"codex"> {
  async read(): Promise<ReaderResult> {
    return this._okResult([], []);
  }

  testMakeField(
    name: string,
    value: unknown,
    status: FieldStatus,
    error?: string | null,
  ): FieldResult {
    // @ts-expect-error test-only names exercise runtime behaviour, not the field-name contract.
    return this._makeField(name, value, status, error);
  }

  testMakePercentFieldPair(
    names: PercentFieldNames<"codex">,
    usedPct: number | null | undefined,
    status: FieldStatus,
  ): [FieldResult, FieldResult] {
    return this._makePercentFieldPair(names, usedPct, status);
  }

  testMakeAbsentWindowFields(
    names: WindowFieldNames<"codex">,
    status: AbsentFieldStatus,
  ): FieldResult[] {
    return this._makeAbsentWindowFields(names, status);
  }

  testMakeWindowFields(
    names: WindowFieldNames<"codex">,
    data:
      | {
          used_percent?: number | null;
          reset_at?: number | null;
        }
      | null
      | undefined,
    resetStatus?: AbsentFieldStatus,
  ): FieldResult[] {
    return this._makeWindowFields(names, data, resetStatus);
  }

  testOkResult(fields: readonly FieldResult[], pathsTried: readonly string[]): ReaderResult {
    return this._okResult(fields, pathsTried);
  }

  testPartialResult(
    fields: readonly FieldResult[],
    pathsTried: readonly string[],
    lastError?: string,
  ): ReaderResult {
    return this._partialResult(fields, pathsTried, lastError);
  }

  testErrorResult(message: string, pathsTried: readonly string[]): ReaderResult {
    return this._errorResult(message, pathsTried);
  }

  testClassifyResult(
    fields: FieldResult[],
    pathsTried: readonly string[],
    prefix?: string,
    partialError?: string,
  ): ReaderResult {
    return this._classifyResult(fields, pathsTried, prefix, partialError);
  }
}

function okField(name: string): FieldResult {
  return { name, value: 1, status: FieldStatus.OK };
}

function unavailableField(name: string): FieldResult {
  return { name, value: null, status: FieldStatus.UNAVAILABLE };
}

function notApplicableField(name: string): FieldResult {
  return { name, value: null, status: FieldStatus.NOT_APPLICABLE };
}

function errorField(name: string): FieldResult {
  return { name, value: null, status: FieldStatus.ERROR };
}

describe("BaseReader", () => {
  let reader: TestReader;
  const monitor = { id: asMonitorId("codex"), ...defaultValuesFor("codex") };

  beforeEach(() => {
    reader = new TestReader(monitor);
  });

  describe("constructor", () => {
    it("stores providerName", () => {
      expect(reader["providerName"]).toBe("codex");
    });

    it("stores monitor", () => {
      expect(reader["monitor"]).toBe(monitor);
    });
  });

  describe("destroy", () => {
    it("does not throw", () => {
      expect(() => reader.destroy()).not.toThrow();
    });
  });

  describe("_makeField", () => {
    it("creates a FieldResult with value and status", () => {
      const field = reader.testMakeField("used_percent_primary", 42, FieldStatus.OK);
      expect(field).toEqual({
        name: "used_percent_primary",
        value: 42,
        status: FieldStatus.OK,
        error: null,
      });
    });

    it("normalizes OK with a null value to UNAVAILABLE", () => {
      const field = reader.testMakeField("limit_reached", null, FieldStatus.OK);
      expect(field.value).toBeNull();
      expect(field.status).toBe(FieldStatus.UNAVAILABLE);
    });

    it("normalizes OK with a non-finite number to UNAVAILABLE", () => {
      const field = reader.testMakeField("window_minutes_primary", Number.NaN, FieldStatus.OK);
      expect(field.status).toBe(FieldStatus.UNAVAILABLE);
      expect(field.value).toBeNull();
    });

    it("classifies degrading field statuses", () => {
      expect(fieldStatusDegrades(FieldStatus.OK)).toBeFalse();
      expect(fieldStatusDegrades(FieldStatus.NOT_APPLICABLE)).toBeFalse();
      expect(fieldStatusDegrades(FieldStatus.UNAVAILABLE)).toBeTrue();
      expect(fieldStatusDegrades(FieldStatus.ERROR)).toBeTrue();
    });

    it("sets error to null when omitted", () => {
      const field = reader.testMakeField("plan_type", null, FieldStatus.ERROR);
      expect(field.error).toBeNull();
    });

    it("passes through the error string", () => {
      const field = reader.testMakeField("plan_type", null, FieldStatus.ERROR, "fail");
      expect(field.error).toBe("fail");
    });

    it("accepts string values", () => {
      const field = reader.testMakeField("plan_type", "plus", FieldStatus.OK);
      expect(field.value).toBe("plus");
    });

    it("accepts boolean values", () => {
      const field = reader.testMakeField("limit_reached", true, FieldStatus.OK);
      expect(field.value).toBe(true);
    });

    it("uses null for undefined value", () => {
      const field = reader.testMakeField("reset_at_primary", undefined, FieldStatus.UNAVAILABLE);
      expect(field.value).toBeNull();
    });

    it("validates every catalogued field by its declared type", () => {
      const zeroCount = reader.testMakeField("reset_credits_available", 0, FieldStatus.OK);
      expect(zeroCount.value).toBe(0);
      expect(zeroCount.status).toBe(FieldStatus.OK);

      const staleExpiry = reader.testMakeField("reset_credits_expire_at", 0, FieldStatus.OK);
      expect(staleExpiry.value).toBeNull();
      expect(staleExpiry.status).toBe(FieldStatus.UNAVAILABLE);

      const negativeExpiry = reader.testMakeField("reset_credits_expire_at", -1, FieldStatus.OK);
      expect(negativeExpiry.value).toBeNull();
      expect(negativeExpiry.status).toBe(FieldStatus.UNAVAILABLE);

      const plan = reader.testMakeField("plan_type", "plus", FieldStatus.OK);
      expect(plan.value).toBe("plus");
      expect(plan.status).toBe(FieldStatus.OK);
    });
  });

  describe("_makePercentFieldPair", () => {
    it("creates used_percent and remaining_percent fields", () => {
      const [used, remaining] = reader.testMakePercentFieldPair(
        SECONDARY_NAMES,
        30,
        FieldStatus.OK,
      );

      expect(used.name).toBe("used_percent_secondary");
      expect(used.value).toBe(30);
      expect(used.status).toBe(FieldStatus.OK);

      expect(remaining.name).toBe("remaining_percent_secondary");
      expect(remaining.value).toBe(70);
      expect(remaining.status).toBe(FieldStatus.OK);
    });

    it("handles null usedPct", () => {
      const [used, remaining] = reader.testMakePercentFieldPair(
        PRIMARY_NAMES,
        null,
        FieldStatus.UNAVAILABLE,
      );

      expect(used.value).toBeNull();
      expect(remaining.value).toBeNull();
      expect(remaining.status).toBe(FieldStatus.UNAVAILABLE);
    });

    it("handles undefined usedPct", () => {
      const [used, remaining] = reader.testMakePercentFieldPair(
        PRIMARY_NAMES,
        undefined,
        FieldStatus.UNAVAILABLE,
      );

      expect(used.value).toBeNull();
      expect(remaining.value).toBeNull();
    });

    it("computes remaining as 100 - used at boundaries", () => {
      const [, zero] = reader.testMakePercentFieldPair(PRIMARY_NAMES, 100, FieldStatus.OK);
      expect(zero.value).toBe(0);

      const [, all] = reader.testMakePercentFieldPair(PRIMARY_NAMES, 0, FieldStatus.OK);
      expect(all.value).toBe(100);
    });

    it("rejects out-of-range percentages as unavailable", () => {
      for (const invalid of [150, -10]) {
        const [used, remaining] = reader.testMakePercentFieldPair(
          PRIMARY_NAMES,
          invalid,
          FieldStatus.OK,
        );
        expect(used.value).toBeNull();
        expect(remaining.value).toBeNull();
        expect(used.status).toBe(FieldStatus.UNAVAILABLE);
        expect(remaining.status).toBe(FieldStatus.UNAVAILABLE);
      }
    });

    it("keeps both percent fields consistent when the input is unusable", () => {
      for (const invalid of [Number.NaN, Number.POSITIVE_INFINITY, null, undefined]) {
        const [used, remaining] = reader.testMakePercentFieldPair(
          PRIMARY_NAMES,
          invalid,
          FieldStatus.OK,
        );
        expect(used.value).toBeNull();
        expect(remaining.value).toBeNull();
        expect(used.status).toBe(FieldStatus.UNAVAILABLE);
        expect(remaining.status).toBe(FieldStatus.UNAVAILABLE);
      }
    });
  });

  describe("_makeWindowFields", () => {
    it("creates OK fields when data is provided", () => {
      const fields = reader.testMakeWindowFields(PRIMARY_NAMES, {
        used_percent: 25,
        reset_at: 1700000000,
      });

      expect(fields).toHaveSize(3);
      expect(fields[0].name).toBe("used_percent_primary");
      expect(fields[0].value).toBe(25);
      expect(fields[0].status).toBe(FieldStatus.OK);
      expect(fields[1].name).toBe("remaining_percent_primary");
      expect(fields[1].value).toBe(75);
      expect(fields[2].name).toBe("reset_at_primary");
      expect(fields[2].value).toBe(1700000000);
    });

    it("handles null data with UNAVAILABLE status", () => {
      const fields = reader.testMakeWindowFields(SECONDARY_NAMES, null);

      expect(fields).toHaveSize(3);
      fields.forEach((f) => {
        expect(f.status).toBe(FieldStatus.UNAVAILABLE);
      });
      expect(fields[0].value).toBeNull();
    });

    it("handles undefined data", () => {
      const fields = reader.testMakeWindowFields(SECONDARY_NAMES, undefined);

      expect(fields).toHaveSize(3);
      fields.forEach((f) => {
        expect(f.status).toBe(FieldStatus.UNAVAILABLE);
      });
    });

    it("handles missing optional fields in data", () => {
      const fields = reader.testMakeWindowFields(PRIMARY_NAMES, {});

      expect(fields[0].value).toBeNull();
      expect(fields[1].value).toBeNull();
      expect(fields[2].value).toBeNull();
      fields.forEach((f) => {
        expect(f.status).toBe(FieldStatus.UNAVAILABLE);
      });
    });

    it("marks an absent window with the provided status", () => {
      const fields = reader.testMakeAbsentWindowFields(SECONDARY_NAMES, FieldStatus.NOT_APPLICABLE);

      expect(fields).toHaveSize(3);
      fields.forEach((f) => {
        expect(f.status).toBe(FieldStatus.NOT_APPLICABLE);
      });
    });

    it("uses the supplied reset status only when reset_at is null", () => {
      const missingReset = reader.testMakeWindowFields(
        PRIMARY_NAMES,
        { used_percent: 25 },
        FieldStatus.NOT_APPLICABLE,
      );
      expect(missingReset[2].value).toBeNull();
      expect(missingReset[2].status).toBe(FieldStatus.NOT_APPLICABLE);

      const presentReset = reader.testMakeWindowFields(
        PRIMARY_NAMES,
        { used_percent: 25, reset_at: 1700000000 },
        FieldStatus.NOT_APPLICABLE,
      );
      expect(presentReset[2].value).toBe(1700000000);
      expect(presentReset[2].status).toBe(FieldStatus.OK);
    });

    it("rejects non-positive and non-finite reset_at numbers", () => {
      for (const invalid of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
        const fields = reader.testMakeWindowFields(PRIMARY_NAMES, { reset_at: invalid });

        expect(fields[2].value).toBeNull();
        expect(fields[2].status).toBe(FieldStatus.UNAVAILABLE);
      }
    });

    it("falls back to the supplied reset status for invalid values", () => {
      const fields = reader.testMakeWindowFields(
        PRIMARY_NAMES,
        { used_percent: 25, reset_at: 0 },
        FieldStatus.NOT_APPLICABLE,
      );

      expect(fields[2].value).toBeNull();
      expect(fields[2].status).toBe(FieldStatus.NOT_APPLICABLE);
    });

    it("rejects an out-of-range percent without losing a valid reset", () => {
      const fields = reader.testMakeWindowFields(PRIMARY_NAMES, {
        used_percent: 150,
        reset_at: 1700000000,
      });

      expect(fields[0].value).toBeNull();
      expect(fields[0].status).toBe(FieldStatus.UNAVAILABLE);
      expect(fields[1].value).toBeNull();
      expect(fields[2].value).toBe(1700000000);
      expect(fields[2].status).toBe(FieldStatus.OK);
    });
  });

  describe("_okResult", () => {
    it("returns OK status", () => {
      const result = reader.testOkResult([], ["path1"]);
      expect(result.status).toBe(ReaderStatus.OK);
      expect(result.provider).toBe("codex");
      expect(result.pathsTried).toEqual(["path1"]);
    });

    it("includes fields and lastUpdated", () => {
      const field = reader.testMakeField("used_percent_primary", 1, FieldStatus.OK);
      const result = reader.testOkResult([field], ["path1"]);
      expect(result.fields).toEqual([field]);
      expect(result.lastUpdated).toBeGreaterThan(0);
      expect(result.lastError).toBeUndefined();
    });
  });

  describe("_partialResult", () => {
    it("returns PARTIAL status", () => {
      const result = reader.testPartialResult([], ["p1"], "some error");
      expect(result.status).toBe(ReaderStatus.PARTIAL);
      expect(result.lastError).toBe("some error");
    });

    it("sets lastError to null when omitted", () => {
      const result = reader.testPartialResult([], ["p1"]);
      expect(result.lastError).toBeNull();
    });
  });

  describe("_errorResult", () => {
    it("returns ERROR status with message", () => {
      const result = reader.testErrorResult("boom", ["p1"]);
      expect(result.status).toBe(ReaderStatus.ERROR);
      expect(result.lastError).toBe("boom");
      expect(result.fields).toEqual([]);
    });
  });

  describe("_classifyResult", () => {
    it("returns OK when all fields are OK", () => {
      const result = reader.testClassifyResult([okField("a"), okField("b")], ["p1"]);
      expect(result.status).toBe(ReaderStatus.OK);
      expect(result.lastError).toBeUndefined();
    });

    it("returns PARTIAL with lastError when some fields are UNAVAILABLE", () => {
      const result = reader.testClassifyResult([okField("a"), unavailableField("b")], ["p1"]);
      expect(result.status).toBe(ReaderStatus.PARTIAL);
      expect(result.lastError).toBe("codex: some fields unavailable.");
    });

    it("returns PARTIAL with lastError when some fields are ERROR", () => {
      const result = reader.testClassifyResult([okField("a"), errorField("b")], ["p1"]);
      expect(result.status).toBe(ReaderStatus.PARTIAL);
      expect(result.lastError).toBe("codex: some fields unavailable.");
    });

    it("returns PARTIAL when some fields are UNAVAILABLE and some ERROR", () => {
      const result = reader.testClassifyResult(
        [okField("a"), unavailableField("b"), errorField("c")],
        ["p1"],
      );
      expect(result.status).toBe(ReaderStatus.PARTIAL);
      expect(result.lastError).toBe("codex: some fields unavailable.");
    });

    it("returns OK when the only non-OK fields are NOT_APPLICABLE", () => {
      const result = reader.testClassifyResult([okField("a"), notApplicableField("b")], ["p1"]);
      expect(result.status).toBe(ReaderStatus.OK);
      expect(result.lastError).toBeUndefined();
    });

    it("returns ERROR when every field is NOT_APPLICABLE", () => {
      const result = reader.testClassifyResult(
        [notApplicableField("a"), notApplicableField("b")],
        ["p1"],
      );
      expect(result.status).toBe(ReaderStatus.ERROR);
      expect(result.lastError).toBe("codex: no usable fields.");
    });

    it("uses prefix in PARTIAL lastError", () => {
      const result = reader.testClassifyResult(
        [okField("a"), errorField("b")],
        ["p1"],
        "CustomPrefix",
      );
      expect(result.lastError).toBe("CustomPrefix: some fields unavailable.");
    });

    it("returns ERROR when all fields are UNAVAILABLE", () => {
      const result = reader.testClassifyResult(
        [unavailableField("a"), unavailableField("b")],
        ["p1"],
      );
      expect(result.status).toBe(ReaderStatus.ERROR);
    });

    it("returns ERROR when all fields are ERROR", () => {
      const result = reader.testClassifyResult([errorField("a")], ["p1"]);
      expect(result.status).toBe(ReaderStatus.ERROR);
    });

    it("returns ERROR when fields array is empty", () => {
      const result = reader.testClassifyResult([], ["p1"]);
      expect(result.status).toBe(ReaderStatus.ERROR);
      expect(result.lastError).toContain("codex");
    });

    it("uses prefix in error message", () => {
      const result = reader.testClassifyResult([errorField("a")], ["p1"], "CustomPrefix");
      expect(result.lastError).toContain("CustomPrefix");
    });

    it("uses providerName as default prefix", () => {
      const result = reader.testClassifyResult([], ["p1"]);
      expect(result.lastError).toContain("codex");
    });
  });

  describe("type-level field contract", () => {
    class CodexContractReader extends BaseReader<"codex"> {
      async read(): Promise<ReaderResult> {
        return this._okResult([], []);
      }

      declared(): FieldResult {
        return this._makeField("used_percent_primary", 1, FieldStatus.OK);
      }

      undeclared(): FieldResult {
        // @ts-expect-error undeclared names are rejected by the type contract
        return this._makeField("not_declared_by_codex", 1, FieldStatus.OK);
      }
    }

    it("accepts only names declared in PROVIDER_FIELDS", () => {
      const contractReader = new CodexContractReader(monitor);
      expect(contractReader.declared().name).toBe("used_percent_primary");
    });

    it("fails fast when an undeclared field reaches the boundary", () => {
      const contractReader = new CodexContractReader(monitor);
      expect(() => contractReader.undeclared()).toThrow();
    });
  });
});
