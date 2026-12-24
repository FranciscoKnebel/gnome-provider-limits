const WINDOW_MS = 60_000;
const MAX_ADDRESSES = 256;

interface AttemptWindow {
  readonly expiresAt: number;
  attempts: number;
}

export class AttemptLimiter {
  private readonly _windows = new Map<string, AttemptWindow>();

  constructor(
    private readonly _limit: number,
    private readonly _capacity = MAX_ADDRESSES,
  ) {}

  retryAfter(address: string, now: number): number | null {
    const window = this._activeWindow(address, now);
    if (!window || window.attempts < this._limit) return null;
    return Math.ceil((window.expiresAt - now) / 1000);
  }

  record(address: string, now: number): void {
    const active = this._activeWindow(address, now);
    if (active) {
      active.attempts++;
      return;
    }
    if (this._windows.size >= this._capacity) {
      const oldest = this._windows.keys().next();
      if (!oldest.done) this._windows.delete(oldest.value);
    }
    this._windows.set(address, { expiresAt: now + WINDOW_MS, attempts: 1 });
  }

  clear(address: string): void {
    this._windows.delete(address);
  }

  private _activeWindow(address: string, now: number): AttemptWindow | undefined {
    const window = this._windows.get(address);
    if (window && now >= window.expiresAt) {
      this._windows.delete(address);
      return undefined;
    }
    return window;
  }
}
