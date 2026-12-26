import { asMonitorId } from "../../src/helpers/monitor-identity.js";
import { RefreshCoordinator } from "../../src/helpers/refresh-coordinator.js";
import {
  FieldStatus,
  ReaderStatus,
  type ReaderResult,
  type ReadOptions,
} from "../../src/readers/base.js";

const id = asMonitorId("first");
const settings = { shortSeconds: 15, longSeconds: 180, stableReadsThreshold: 1 };

function result(value: number): ReaderResult {
  return {
    provider: "codex",
    status: ReaderStatus.OK,
    fields: [{ name: "used", value, status: FieldStatus.OK }],
    lastUpdated: value,
    fromCache: false,
  };
}
function deferred() {
  let resolve!: (value: ReaderResult) => void;
  const promise = new Promise<ReaderResult>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
function setup() {
  const monitors = new Map([[id, { provider: "codex" as const }]]);
  const readers = new Map([
    [
      id,
      {
        read: (_options?: ReadOptions): Promise<ReaderResult> => Promise.resolve(result(1)),
      },
    ],
  ]);
  const events: string[] = [];
  let now = 0;
  const coordinator = new RefreshCoordinator({
    monitors: () => monitors,
    readers: () => readers,
    now: () => ++now,
    onStart: () => events.push("start"),
    onStop: (at) => events.push(`stop:${at}`),
    onPublish: () => events.push("publish"),
    onError: (provider) => events.push(`error:${provider}`),
  });
  return { coordinator, readers, monitors, events };
}

describe("RefreshCoordinator", () => {
  it("stays running until every overlapping Refresh has finished", async () => {
    const { coordinator, readers } = setup();
    const first = deferred();
    readers.set(id, { read: () => first.promise });
    expect(coordinator.running).toBeFalse();
    const pending = coordinator.refresh();
    readers.set(id, { read: async () => result(2) });
    await coordinator.refresh({ force: true });
    expect(coordinator.running).toBeTrue();
    first.resolve(result(1));
    await pending;
    expect(coordinator.running).toBeFalse();
  });

  it("publishes only the newest overlapping cycle and stops after both finish", async () => {
    const { coordinator, readers, events } = setup();
    const first = deferred();
    const second = deferred();
    let calls = 0;
    readers.set(id, { read: () => (++calls === 1 ? first.promise : second.promise) });
    const old = coordinator.refresh();
    const latest = coordinator.refresh({ force: true });
    const winner = { ...result(2), status: ReaderStatus.UNAVAILABLE, fields: [] };
    second.resolve(winner);
    await latest;
    expect(coordinator.results.get(id)).toEqual(winner);
    const publishedAt = coordinator.lastRefreshAt;
    expect(events).toEqual(["start", "start", "publish"]);
    first.resolve(result(1));
    await old;
    expect(coordinator.results.get(id)).toEqual(winner);
    expect(coordinator.lastRefreshAt).toBe(publishedAt);
    expect(coordinator.currentInterval(settings)).toBe(180);
    expect(events).toEqual(["start", "start", "publish", "stop:1"]);
  });
  it("tracks stable results and refresh time while forwarding force", async () => {
    const { coordinator, readers } = setup();
    let force = false;
    readers.set(id, {
      read: async (options) => {
        force = options?.force ?? false;
        return result(1);
      },
    });
    await coordinator.refresh({ force: true });
    expect(force).toBeTrue();
    expect(coordinator.currentInterval(settings)).toBe(15);
    await coordinator.refresh();
    expect(force).toBeFalse();
    expect(coordinator.currentInterval(settings)).toBe(180);
    expect(coordinator.currentInterval({ ...settings, stableReadsThreshold: 2 })).toBe(15);
    await coordinator.refresh({ force: true });
    expect(force).toBeTrue();
    expect(coordinator.currentInterval(settings)).toBe(180);
    expect(coordinator.lastRefreshAt).not.toBeNull();
  });
  it("uses the shortest required interval without losing another Monitor's stability", async () => {
    const { coordinator, monitors, readers } = setup();
    const other = asMonitorId("second");
    monitors.set(other, { provider: "codex" });
    let value = 1;
    let status = ReaderStatus.ERROR;
    let otherReads = 0;
    readers.set(id, { read: async () => result(value) });
    readers.set(other, {
      read: async () => {
        otherReads++;
        return { ...result(0), status, fields: [] };
      },
    });

    await coordinator.refresh();
    await coordinator.refresh();
    expect(coordinator.currentInterval(settings)).toBe(15);
    status = ReaderStatus.UNAVAILABLE;
    await coordinator.refresh();
    expect(coordinator.currentInterval(settings)).toBe(180);
    value++;
    await coordinator.refresh();
    expect(coordinator.currentInterval(settings)).toBe(15);
    expect(otherReads).toBe(4);
  });
  it("forgets a dropped Reader without resetting a stable Monitor of the same Provider", async () => {
    const { coordinator, monitors, readers } = setup();
    const other = asMonitorId("second");
    monitors.set(other, { provider: "codex" });
    let value = 1;
    readers.set(other, { read: async () => result(value++) });
    await coordinator.refresh();
    await coordinator.refresh();
    expect(coordinator.currentInterval(settings)).toBe(15);

    readers.delete(other);
    coordinator.drop(other);
    expect(coordinator.currentInterval(settings)).toBe(180);
    readers.delete(id);
    coordinator.drop(id);
    await coordinator.refresh();
    expect(coordinator.currentInterval(settings)).toBe(180);
    readers.set(id, { read: async () => result(1) });
    expect(coordinator.currentInterval(settings)).toBe(15);
    await coordinator.refresh();
    expect(coordinator.currentInterval(settings)).toBe(15);
  });
  it("starts a replacement Reader at the short interval even for the same result", async () => {
    const { coordinator, readers } = setup();
    await coordinator.refresh();
    await coordinator.refresh();
    expect(coordinator.currentInterval(settings)).toBe(180);
    readers.set(id, { read: async () => result(1) });
    expect(coordinator.currentInterval(settings)).toBe(15);
    await coordinator.refresh();
    expect(coordinator.currentInterval(settings)).toBe(15);
    await coordinator.refresh();
    expect(coordinator.currentInterval(settings)).toBe(180);
  });
  it("shares a Refresh identity across Readers and creates a new identity for the next cycle", async () => {
    const { coordinator, monitors, readers } = setup();
    const other = asMonitorId("second");
    const cycles: (object | undefined)[] = [];
    const read = async (options?: ReadOptions) => {
      cycles.push(options?.refreshCycle);
      return result(1);
    };
    monitors.set(other, { provider: "codex" });
    readers.set(id, { read });
    readers.set(other, { read });

    await coordinator.refresh();
    await coordinator.refresh({ force: true });
    expect(cycles[0]).toBeDefined();
    expect(cycles[0]).toBe(cycles[1]);
    expect(cycles[2]).toBeDefined();
    expect(cycles[2]).toBe(cycles[3]);
    expect(cycles[0]).not.toBe(cycles[2]);
  });
  it("reports rejections as Reader errors and keeps retrying at the short interval", async () => {
    const { coordinator, readers, events } = setup();
    readers.set(id, { read: () => Promise.reject(new Error("failure")) });
    await coordinator.refresh();
    expect(coordinator.results.get(id)?.lastError).toBe("failure");
    expect(coordinator.results.get(id)?.status).toBe(ReaderStatus.ERROR);
    expect(events).toContain("error:codex");
    await coordinator.refresh();
    expect(coordinator.currentInterval(settings)).toBe(15);
  });
  it("discards removed Monitors and ignores completion after destruction", async () => {
    const { coordinator, readers, monitors, events } = setup();
    const first = deferred();
    readers.set(id, { read: () => first.promise });
    const pending = coordinator.refresh();
    readers.delete(id);
    monitors.delete(id);
    coordinator.drop(id);
    first.resolve(result(1));
    await pending;
    expect(coordinator.results.size).toBe(0);
    expect(coordinator.currentInterval(settings)).toBe(180);
    monitors.set(id, { provider: "codex" });
    const second = deferred();
    readers.set(id, { read: () => second.promise });
    const pendingAfter = coordinator.refresh();
    coordinator.destroy();
    const count = events.length;
    second.resolve(result(2));
    await pendingAfter;
    await coordinator.refresh();
    expect(events.length).toBe(count);
    expect(coordinator.results.size).toBe(0);
  });
  it("ignores superseded rejections, replaced readers, and masks secrets in lastError", async () => {
    const { coordinator, readers, events } = setup();
    let rejectFirst!: (reason?: unknown) => void;
    const firstPromise = new Promise<ReaderResult>((_resolve, reject) => {
      rejectFirst = reject;
    });
    const firstReader = { read: () => firstPromise };
    readers.set(id, firstReader);
    const old = coordinator.refresh();

    const replacementReader = { read: () => Promise.resolve(result(5)) };
    readers.set(id, replacementReader);
    const latest = coordinator.refresh();
    await latest;
    rejectFirst(new Error("old reader destroyed"));
    await old;
    expect(events).not.toContain("error:codex");
    expect(coordinator.results.get(id)).toEqual(result(5));

    const third = deferred();
    const thirdReader = { read: () => third.promise };
    readers.set(id, thirdReader);
    const inFlight = coordinator.refresh();
    readers.set(id, { read: () => Promise.resolve(result(9)) });
    third.resolve(result(6));
    await inFlight;
    expect(coordinator.results.get(id)).toEqual(result(5));
    expect(coordinator.currentInterval(settings)).toBe(15);

    readers.set(id, {
      read: () =>
        Promise.reject(new Error("failed with Authorization: Bearer supersecretvalue123")),
    });
    await coordinator.refresh();
    expect(coordinator.results.get(id)?.lastError).not.toContain("supersecretvalue123");
    expect(coordinator.results.get(id)?.lastError).toContain("<redacted>");
  });
});
