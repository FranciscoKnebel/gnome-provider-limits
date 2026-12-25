import { type BaseReader, type ReaderResult, ReaderStatus } from "../readers/base.js";
import { maskSecrets } from "./log.js";
import type { AnyMonitorConfig, MonitorId } from "./monitor-identity.js";
import { readerResultsEqual } from "./reader.js";

type Dependencies = {
  monitors: () => ReadonlyMap<MonitorId, Pick<AnyMonitorConfig, "provider">>;
  readers: () => ReadonlyMap<MonitorId, Pick<BaseReader, "read">>;
  now: () => number;
  onStart: () => void;
  onStop: (startedAt: number) => void;
  onPublish: () => void;
  onError: (provider: string, error: unknown) => void;
};

export class RefreshCoordinator {
  results = new Map<MonitorId, ReaderResult>();
  stableReads = 0;
  lastRefreshAt: number | null = null;
  private generation = 0;
  private pending = 0;
  private destroyed = false;

  constructor(private readonly deps: Dependencies) {}

  get running(): boolean {
    return this.pending > 0;
  }

  drop(id: MonitorId): void {
    this.results.delete(id);
  }

  destroy(): void {
    this.destroyed = true;
    this.generation++;
    this.results.clear();
  }

  async refresh(options?: { force?: boolean }): Promise<void> {
    if (this.destroyed) return;
    const generation = ++this.generation;
    const startedAt = this.deps.now();
    this.pending++;
    this.deps.onStart();
    try {
      const previous = this.results;
      const readers = this.deps.readers();
      const entries = [...this.deps.monitors().keys()]
        .map((id) => ({ id, reader: readers.get(id) }))
        .filter(
          (entry): entry is { id: MonitorId; reader: Pick<BaseReader, "read"> } => !!entry.reader,
        );
      const force = options?.force ?? false;
      const refreshCycle = {};
      const settled = await Promise.allSettled(
        entries.map((entry) => entry.reader.read({ force, refreshCycle })),
      );
      if (generation !== this.generation || this.destroyed) return;
      let changed = false;
      const next = new Map<MonitorId, ReaderResult>();
      for (const [index, result] of settled.entries()) {
        const entry = entries[index];
        if (!entry) continue;
        const monitor = this.deps.monitors().get(entry.id);
        if (!monitor || this.deps.readers().get(entry.id) !== entry.reader) continue;
        const prior = previous.get(entry.id);
        if (result.status === "rejected") {
          this.deps.onError(monitor.provider, result.reason);
          next.set(entry.id, {
            provider: monitor.provider,
            status: ReaderStatus.ERROR,
            fields: [],
            lastUpdated: this.deps.now(),
            lastError: maskSecrets(
              result.reason instanceof Error ? result.reason.message : String(result.reason),
            ),
            pathsTried: [],
            fromCache: false,
          });
          if (!prior || prior.status !== ReaderStatus.ERROR) changed = true;
        } else {
          next.set(entry.id, result.value);
          if (!prior || !readerResultsEqual(prior, result.value)) changed = true;
        }
      }
      for (const [id, result] of previous) {
        if (!next.has(id) && this.deps.readers().has(id)) next.set(id, result);
      }
      this.results = next;
      this.lastRefreshAt = this.deps.now();
      this.stableReads = changed ? 0 : this.stableReads + 1;
      this.deps.onPublish();
    } finally {
      this.pending--;
      if (this.pending === 0 && !this.destroyed) this.deps.onStop(startedAt);
    }
  }
}
