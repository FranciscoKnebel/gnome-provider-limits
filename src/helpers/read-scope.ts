import Gio from "gi://Gio";

export class ReadCancelledError extends Error {
  constructor(label: string) {
    super(`${label}: read cancelled.`);
    this.name = "ReadCancelledError";
  }
}

export class ReadScope {
  private _cancellable: Gio.Cancellable | null = null;
  private _destroyed = false;

  constructor(private readonly label: string) {}

  get destroyed(): boolean {
    return this._destroyed;
  }

  destroy(): void {
    this._destroyed = true;
    this._cancellable?.cancel();
    this._cancellable = null;
  }

  assertAlive(): void {
    if (this._destroyed) throw new Error(`${this.label} Reader destroyed`);
  }

  assertActive(cancellable: Gio.Cancellable): void {
    this.assertAlive();
    if (cancellable.is_cancelled()) throw new ReadCancelledError(this.label);
  }

  async run<T>(fn: (cancellable: Gio.Cancellable) => Promise<T>, onCancelled: () => T): Promise<T> {
    this.assertAlive();
    this._cancellable?.cancel();
    const cancellable = new Gio.Cancellable();
    this._cancellable = cancellable;
    try {
      return await fn(cancellable);
    } catch (error) {
      if (error instanceof ReadCancelledError) return onCancelled();
      throw error;
    } finally {
      if (this._cancellable === cancellable) this._cancellable = null;
    }
  }
}
