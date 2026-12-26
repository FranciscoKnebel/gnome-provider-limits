import {
  asMonitorId,
  asMonitorId as mid,
  type MonitorConfig,
  type MonitorVisibility,
} from "../../src/helpers/monitor-identity.js";
import { FieldStatus, ReaderStatus, type ReaderResult } from "../../src/readers/base.js";
import { defaultValuesFor, PROVIDER_FIELDS } from "../../src/readers/fields.js";
import {
  emptyViewContext,
  resolveViewPhase,
  statusBarView,
  viewContextFor,
} from "../../src/ui/viewContext.js";

function monitor(
  id: string,
  provider: "google" | "codex" = "google",
  visibility: MonitorVisibility = "both",
): MonitorConfig {
  return {
    id: asMonitorId(id),
    ...defaultValuesFor(provider),
    provider,
    visibility,
    mobileVisible: true,
    displayName: `Monitor ${id}`,
    shortDisplayName: id,
    statusFields: ["used_percent_session"],
    panelFields: ["used_percent_weekly"],
  };
}

function result(_id: string, provider: "google" | "codex" = "google"): ReaderResult {
  return {
    provider,
    status: ReaderStatus.OK,
    fields: [
      { name: "used_percent_session", value: 10, status: FieldStatus.OK },
      { name: "used_percent_weekly", value: 20, status: FieldStatus.OK },
    ],
    lastUpdated: Date.now(),
    fromCache: false,
  };
}

describe("view context", () => {
  it("resolves phase from active monitors and results", () => {
    expect(resolveViewPhase([], new Map())).toBe("empty");
    expect(resolveViewPhase([mid("m1")], new Map())).toBe("loading");
    expect(resolveViewPhase([mid("m1")], new Map([[mid("m1"), result(mid("m1"))]]))).toBe("ready");
  });

  it("exposes a genuine empty context", () => {
    const view = emptyViewContext("en", (text) => text);
    expect(view.phase).toBe("empty");
    expect(view.models).toEqual([]);
    expect(view.displayNames.size).toBe(0);
  });

  it("excludes a disabled result from active Monitors and display models", () => {
    const view = viewContextFor(
      new Map([
        [mid("m1"), monitor("m1")],
        [mid("m2"), monitor("m2")],
      ]),
      new Map(),
      new Map([
        [mid("m1"), { ...result("m1"), status: ReaderStatus.DISABLED }],
        [mid("m2"), result("m2")],
      ]),
      PROVIDER_FIELDS,
      "en",
      (text) => text,
    );
    expect(view.activeMonitors).toEqual([mid("m2")]);
    expect(view.models.map((model) => model.monitorId)).toEqual([mid("m2")]);
  });

  it("keeps two monitors of the same provider as distinct models", () => {
    const monitors = new Map([
      [mid("m2"), monitor(mid("m2"))],
      [mid("m1"), monitor(mid("m1"))],
    ]);
    const results = new Map([
      [mid("m1"), result(mid("m1"))],
      [mid("m2"), result(mid("m2"))],
    ]);
    const view = viewContextFor(
      monitors,
      new Map(),
      results,
      PROVIDER_FIELDS,
      "en",
      (text) => text,
    );

    expect(view.activeMonitors).toEqual([mid("m2"), mid("m1")]);
    expect(view.models.map((model) => model.monitorId)).toEqual([mid("m2"), mid("m1")]);
    expect(view.models.map((model) => model.provider)).toEqual(["google", "google"]);
    expect(view.displayNames.get(mid("m1"))).toBe("Monitor m1");
    expect(view.displayNames.get(mid("m2"))).toBe("Monitor m2");
  });

  it("keeps panel-only monitors in the panel but out of the status bar", () => {
    const monitors = new Map([
      [mid("m1"), monitor(mid("m1"))],
      [mid("m2"), monitor(mid("m2"), "google", "panel-only")],
    ]);
    const results = new Map([
      [mid("m1"), result(mid("m1"))],
      [mid("m2"), result(mid("m2"))],
    ]);
    const view = viewContextFor(
      monitors,
      new Map(),
      results,
      PROVIDER_FIELDS,
      "en",
      (text) => text,
    );

    expect(view.activeMonitors).toEqual([mid("m1"), mid("m2")]);
    expect(view.models.map((model) => model.monitorId)).toEqual([mid("m1"), mid("m2")]);
    expect(view.visibility.get(mid("m2"))).toBe("panel-only");

    const bar = statusBarView(view);
    expect(bar.activeMonitors).toEqual([mid("m1")]);
    expect(bar.models.map((model) => model.monitorId)).toEqual([mid("m1")]);
    expect(bar.results.has(mid("m2"))).toBeFalse();
    expect(bar.phase).toBe("ready");
  });

  it("reports an empty status bar when every monitor is panel-only", () => {
    const view = viewContextFor(
      new Map([[mid("m1"), monitor(mid("m1"), "google", "panel-only")]]),
      new Map(),
      new Map([[mid("m1"), result(mid("m1"))]]),
      PROVIDER_FIELDS,
      "en",
      (text) => text,
    );

    expect(view.phase).toBe("ready");
    const bar = statusBarView(view);
    expect(bar.activeMonitors).toEqual([]);
    expect(bar.models).toEqual([]);
    expect(bar.phase).toBe("empty");
  });

  it("excludes disabled results and fills names for active monitors without a model", () => {
    const disabled: ReaderResult = { ...result(mid("m1")), status: ReaderStatus.DISABLED };
    const view = viewContextFor(
      new Map([
        [mid("m1"), monitor(mid("m1"))],
        [mid("m2"), monitor(mid("m2"))],
      ]),
      new Map(),
      new Map([[mid("m1"), disabled]]),
      PROVIDER_FIELDS,
      "en",
      (text) => text,
    );

    expect(view.activeMonitors).toEqual([mid("m2")]);
    expect(view.displayNames.has(mid("m1"))).toBeFalse();
    expect(view.displayNames.get(mid("m2"))).toBe("Monitor m2");
  });
});
