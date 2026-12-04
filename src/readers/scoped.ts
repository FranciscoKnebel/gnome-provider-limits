import Gio from "gi://Gio";

import type { ProviderName } from "../constants.js";
import { HttpClient } from "../helpers/http.js";
import type { MonitorConfig } from "../helpers/monitor-identity.js";
import { BaseReader, type ReaderResult } from "./base.js";

class ReadCancelledError extends Error {
  constructor(label: string) {
    super(`${label}: read cancelled.`);
    this.name = "ReadCancelledError";
  }
}

/** GJS-side reader base that owns the HTTP client and per-read cancellation lifecycle. */
export abstract class ScopedReader<P extends ProviderName = ProviderName> extends BaseReader<P> {
  private _http: HttpClient | null = null;
  private _cancellable: Gio.Cancellable | null = null;
  private _destroyed = false;
  private readonly _label: string;

  constructor(monitor: MonitorConfig<P>, label: string) {
    super(monitor);
    this._label = label;
  }

  override destroy(): void {
    this._destroyed = true;
    this._cancellable?.cancel();
    this._cancellable = null;
    this._http?.destroy();
    this._http = null;
    super.destroy();
  }

  protected _assertActive(cancellable: Gio.Cancellable): void {
    if (this._destroyed) throw new Error(`${this._label} Reader destroyed`);
    if (cancellable.is_cancelled()) throw new ReadCancelledError(this._label);
  }

  protected _getHttp(): HttpClient {
    if (this._destroyed) throw new Error(`${this._label} Reader destroyed`);
    if (!this._http) this._http = new HttpClient();
    return this._http;
  }

  protected async _runRead(
    pathsTried: readonly string[],
    fn: (cancellable: Gio.Cancellable) => Promise<ReaderResult>,
  ): Promise<ReaderResult> {
    if (this._destroyed) throw new Error(`${this._label} Reader destroyed`);
    this._cancellable?.cancel();
    const cancellable = new Gio.Cancellable();
    this._cancellable = cancellable;
    try {
      const result = await fn(cancellable);
      this._assertActive(cancellable);
      return result;
    } catch (error) {
      if (error instanceof ReadCancelledError) {
        return this._errorResult(error.message, pathsTried);
      }
      throw error;
    } finally {
      if (this._cancellable === cancellable) this._cancellable = null;
    }
  }
}
