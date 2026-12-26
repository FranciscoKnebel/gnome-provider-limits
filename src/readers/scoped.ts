import Gio from "gi://Gio";

import type { ProviderName } from "../constants.js";
import { HttpClient } from "../helpers/http.js";
import { logWarn } from "../helpers/log.js";
import type { MonitorConfig } from "../helpers/monitor-identity.js";
import { BaseReader, type ReaderResult } from "./base.js";

interface ReadPath<T> {
  readonly name: string;
  readonly eligible?: () => boolean;
  readonly read: (cancellable: Gio.Cancellable) => Promise<T | null>;
}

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

  protected _readWithFallback<T>(
    paths: readonly ReadPath<T>[],
    parse: (payload: T, pathsTried: readonly string[]) => ReaderResult,
    failureMessage: string,
  ): Promise<ReaderResult> {
    const pathsTried: string[] = [];
    return this._runRead(pathsTried, async (cancellable) => {
      let result: ReaderResult | null = null;
      for (const path of paths) {
        if (path.eligible && !path.eligible()) continue;
        pathsTried.push(path.name);
        try {
          const payload = await path.read(cancellable);
          this._assertActive(cancellable);
          if (payload === null) continue;
          result = parse(payload, pathsTried);
          if (this._isFreshResult(result)) break;
        } catch (error) {
          this._assertActive(cancellable);
          logWarn(`${this.providerName} ${path.name} failed`, error);
        }
      }
      return this._finalizeResult(result, pathsTried, failureMessage);
    });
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
