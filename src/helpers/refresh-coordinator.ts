import { type BaseReader, type ReaderResult, ReaderStatus } from "../readers/base.js";
import { maskSecrets } from "./log.js";
import type { AnyMonitorConfig, MonitorId } from "./monitor-identity.js";
import { readerResultsEqual } from "./reader.js";

type Reader = Pick<BaseReader, "read">;
type Stability = { reader: Reader; stableReads: number };

type Dependencies = {
  monitors: () => ReadonlyMap<MonitorId, Pick<AnyMonitorConfig, "provider">>;
  readers: () => ReadonlyMap<MonitorId, Reader>;
  now: () => number;
  onStart: () => void;
  onStop: (startedAt: number) => void;
  onPublish: () => void;
  onError: (provider: string, error: unknown) => void;
};

type RefreshSettings = {
  shortSeconds: number;
  longSeconds: number;
  stableReadsThreshold: number;
};

export class RefreshCoordinator {
  results = new Map<MonitorId, ReaderResult>();
  lastRefreshAt: number | null = null;
  private stability = new Map<MonitorId, Stability>();
  private generation = 0;
  private pending = 0;
  private destroyed = false;

  constructor(private readonly deps: Dependencies) {}

  currentInterval({ shortSeconds, longSeconds, stableReadsThreshold }: RefreshSettings): number {
    for (const { id, reader } of this.activeReaders()) {
      const state = this.stability.get(id);
      if (state?.reader !== reader) return shortSeconds;
      const status = this.results.get(id)?.status;
      if (status === ReaderStatus.UNAVAILABLE || status === ReaderStatus.DISABLED) continue;
      if (status === ReaderStatus.ERROR || state.stableReads < stableReadsThreshold) {
        return shortSeconds;
      }
    }
    return longSeconds;
  }

  drop(id: MonitorId): void {
    this.results.delete(id);
    this.stability.delete(id);
  }

  destroy(): void {
    this.destroyed = true;
    this.generation++;
    this.results.clear();
    this.stability.clear();
  }

  get running(): boolean {
    return this.pending > 0;
  }

  async refresh(options?: { force?: boolean }): Promise<void> {
    if (this.destroyed) return;
    const generation = ++this.generation;
    const startedAt = this.deps.now();
    this.pending++;
    try {
      this.deps.onStart();
      const previous = this.results;
      const entries = this.activeReaders();
      const force = options?.force ?? false;
      const refreshCycle = {};
      const settled = await Promise.allSettled(
        entries.map((entry) => entry.reader.read({ force, refreshCycle })),
      );
      if (generation !== this.generation || this.destroyed) return;
      const next = new Map<MonitorId, ReaderResult>();
      const nextStability = new Map<MonitorId, Stability>();
      for (const [index, outcome] of settled.entries()) {
        const entry = entries[index];
        if (!entry) continue;
        const { id, reader } = entry;
        const monitor = this.deps.monitors().get(id);
        if (!monitor || this.deps.readers().get(id) !== reader) continue;
        const result =
          outcome.status === "fulfilled"
            ? outcome.value
            : this.rejectedResult(monitor.provider, outcome.reason);
        const prior = previous.get(id);
        const state = this.stability.get(id);
        const unchanged = state?.reader === reader && prior && readerResultsEqual(prior, result);
        next.set(id, result);
        nextStability.set(id, { reader, stableReads: unchanged ? state.stableReads + 1 : 0 });
      }
      for (const [id, result] of previous) {
        if (!next.has(id) && this.deps.readers().has(id)) next.set(id, result);
      }
      this.results = next;
      this.stability = nextStability;
      this.lastRefreshAt = this.deps.now();
      this.deps.onPublish();
    } finally {
      this.pending--;
      if (this.pending === 0 && !this.destroyed) this.deps.onStop(startedAt);
    }
  }

  private activeReaders(): { id: MonitorId; reader: Reader }[] {
    const readers = this.deps.readers();
    const active = [];
    for (const id of this.deps.monitors().keys()) {
      const reader = readers.get(id);
      if (reader) active.push({ id, reader });
    }
    return active;
  }

  private rejectedResult(provider: ReaderResult["provider"], reason: unknown): ReaderResult {
    this.deps.onError(provider, reason);
    return {
      provider,
      status: ReaderStatus.ERROR,
      fields: [],
      lastUpdated: this.deps.now(),
      lastError: maskSecrets(reason instanceof Error ? reason.message : String(reason)),
      pathsTried: [],
      fromCache: false,
    };
  }
}
