import Gio from "gi://Gio";
import GLib from "gi://GLib";
import Soup from "gi://Soup";

import { HTTP_TIMEOUT_SECONDS } from "../constants.js";
import { nextRetry, RETRY_DEADLINE_MS, RETRY_MAX_ATTEMPTS } from "./retry.js";

Gio._promisify(Soup.Session.prototype, "send_and_read_async", "send_and_read_finish");

export class HttpError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number,
    public readonly payload?: unknown,
  ) {
    super(message);
    this.name = "HttpError";
  }
}

export class TokenError extends HttpError {
  constructor(message: string, statusCode = 401, payload?: unknown) {
    super(message, statusCode, payload);
    this.name = "TokenError";
  }
}

export class RateLimitError extends HttpError {
  constructor(
    message: string,
    payload?: unknown,
    public readonly retryAfterSeconds: number | null = null,
  ) {
    super(message, 429, payload);
    this.name = "RateLimitError";
  }
}

export class ServerError extends HttpError {
  constructor(message: string, statusCode: number, payload?: unknown) {
    super(message, statusCode, payload);
    this.name = "ServerError";
  }
}

export class NetworkError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NetworkError";
  }
}

export class ProtocolError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number,
  ) {
    super(message);
    this.name = "ProtocolError";
  }
}

export interface HttpRequestOptions {
  headers?: Record<string, string>;
  cancellable?: Gio.Cancellable | undefined;
  noRedirect?: boolean;
}

export interface HttpGetOptions extends HttpRequestOptions {
  retries?: number;
  deadlineMs?: number;
}

export type HttpPostOptions = HttpGetOptions;

interface EncodedBody {
  contentType: string;
  bytes: Uint8Array;
}

function hasAuthorizationHeader(headers: Record<string, string> | undefined): boolean {
  if (!headers) return false;
  return Object.keys(headers).some((key) => key.toLowerCase() === "authorization");
}

export class HttpClient {
  private readonly _session: Soup.Session;
  private readonly _lifetime = new Gio.Cancellable();
  private _destroyed = false;

  constructor(session?: Soup.Session) {
    this._session =
      session ??
      new Soup.Session({
        timeout: HTTP_TIMEOUT_SECONDS,
      });
  }

  async getJson(url: string, options?: HttpGetOptions): Promise<unknown> {
    return this._withCancellable(options, (request) =>
      this._requestJson("GET", url, null, options, request),
    );
  }

  async postJson(url: string, body: unknown, options?: HttpPostOptions): Promise<unknown> {
    const encoded = new TextEncoder().encode(JSON.stringify(body ?? {}));
    return this._withCancellable(options, (request) =>
      this._requestJson(
        "POST",
        url,
        { contentType: "application/json", bytes: encoded },
        options,
        request,
      ),
    );
  }

  async postForm(
    url: string,
    params: Record<string, string>,
    options?: HttpPostOptions,
  ): Promise<unknown> {
    const form = Object.entries(params)
      .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
      .join("&");
    const encoded = new TextEncoder().encode(form);
    return this._withCancellable(options, (request) =>
      this._requestJson(
        "POST",
        url,
        { contentType: "application/x-www-form-urlencoded", bytes: encoded },
        options,
        request,
      ),
    );
  }

  private async _withCancellable<T>(
    options: HttpRequestOptions | undefined,
    run: (cancellable: Gio.Cancellable) => Promise<T>,
  ): Promise<T> {
    if (this._destroyed) throw new NetworkError("HTTP client destroyed");
    const request = new Gio.Cancellable();
    const lifetimeId = this._lifetime.connect(() => request.cancel());
    const outer = options?.cancellable;
    const outerId = outer?.connect(() => request.cancel());
    if (outer?.is_cancelled()) request.cancel();
    try {
      return await run(request);
    } finally {
      this._lifetime.disconnect(lifetimeId);
      if (outerId !== undefined) outer?.disconnect(outerId);
    }
  }

  private async _requestJson(
    method: string,
    url: string,
    body: EncodedBody | null,
    options: HttpGetOptions | undefined,
    cancellable: Gio.Cancellable,
  ): Promise<unknown> {
    const maxAttempts = 1 + (options?.retries ?? RETRY_MAX_ATTEMPTS - 1);
    const deadlineMs = options?.deadlineMs ?? RETRY_DEADLINE_MS;
    const startedAt = this._monotonicMs();
    let attempt = 0;

    for (;;) {
      if (this._destroyed || cancellable.is_cancelled())
        throw new NetworkError("Request cancelled");
      const remainingMs = deadlineMs - (this._monotonicMs() - startedAt);
      if (remainingMs <= 0) throw new NetworkError("Request deadline exceeded");
      attempt++;
      const message = Soup.Message.new(method, url);
      const noRedirect = options?.noRedirect ?? hasAuthorizationHeader(options?.headers);
      if (noRedirect) message.set_flags(Soup.MessageFlags.NO_REDIRECT);
      this._applyHeaders(message, options?.headers);
      if (body) {
        message.set_request_body_from_bytes(body.contentType, new GLib.Bytes(body.bytes));
      }

      try {
        return await this._runWithDeadline(remainingMs, cancellable, (attemptCancellable) =>
          this._sendAndParse(message, attemptCancellable),
        );
      } catch (error) {
        if (!(error instanceof HttpError) && !(error instanceof NetworkError)) throw error;

        const decision = nextRetry({
          attempt,
          maxAttempts,
          statusCode: error instanceof HttpError ? error.statusCode : null,
          retryAfterSeconds: error instanceof RateLimitError ? error.retryAfterSeconds : null,
          elapsedMs: this._monotonicMs() - startedAt,
          deadlineMs,
        });
        if (decision.delayMs === null) throw error;
        await this._delay(decision.delayMs, cancellable);
      }
    }
  }

  private _monotonicMs(): number {
    return GLib.get_monotonic_time() / 1000;
  }

  private async _runWithDeadline<T>(
    remainingMs: number,
    outer: Gio.Cancellable | null,
    run: (cancellable: Gio.Cancellable) => Promise<T>,
  ): Promise<T> {
    const attemptCancellable = new Gio.Cancellable();
    const connectId = outer?.connect(() => attemptCancellable.cancel()) ?? null;
    let sourceActive = true;
    const sourceId = GLib.timeout_add(
      GLib.PRIORITY_DEFAULT,
      Math.max(1, Math.ceil(remainingMs)),
      () => {
        sourceActive = false;
        attemptCancellable.cancel();
        return GLib.SOURCE_REMOVE;
      },
    );

    try {
      return await run(attemptCancellable);
    } finally {
      if (sourceActive) GLib.Source.remove(sourceId);
      if (connectId !== null) outer?.disconnect(connectId);
    }
  }

  private _applyHeaders(message: Soup.Message, headers?: Record<string, string>): void {
    if (!headers) return;
    const requestHeaders = message.get_request_headers();
    for (const [key, value] of Object.entries(headers)) {
      requestHeaders.append(key, value);
    }
  }

  private async _sendAndParse(
    message: Soup.Message,
    cancellable: Gio.Cancellable | null,
  ): Promise<unknown> {
    try {
      const bytes = await this._session.send_and_read_async(
        message,
        GLib.PRIORITY_DEFAULT,
        cancellable,
      );

      const statusCode = message.get_status();
      const bodyText = this._decodeBytes(bytes).trim();

      if (statusCode < Soup.Status.OK || statusCode >= Soup.Status.MULTIPLE_CHOICES) {
        throw this._errorForStatus(
          statusCode,
          this._parseBody(bodyText),
          this._parseRetryAfterSeconds(message),
        );
      }

      if (!bodyText) return null;

      try {
        return JSON.parse(bodyText);
      } catch {
        throw new ProtocolError(
          `Expected JSON response but received a non-JSON body (HTTP ${statusCode})`,
          statusCode,
        );
      }
    } catch (error) {
      if (error instanceof HttpError || error instanceof ProtocolError) throw error;
      throw new NetworkError("Request failed");
    }
  }

  private _parseBody(bodyText: string): unknown {
    if (!bodyText) return null;
    try {
      return JSON.parse(bodyText);
    } catch {
      return null;
    }
  }

  private _parseRetryAfterSeconds(message: Soup.Message): number | null {
    const raw = message.get_response_headers().get_one("Retry-After");
    if (!raw) return null;

    const seconds = Number(raw.trim());
    if (Number.isFinite(seconds) && seconds >= 0) return seconds;

    const dateMs = Date.parse(raw);
    if (!Number.isFinite(dateMs)) return null;
    return Math.max(0, (dateMs - Date.now()) / 1000);
  }

  private _delay(delayMs: number, cancellable: Gio.Cancellable | null): Promise<void> {
    if (cancellable?.is_cancelled()) {
      return Promise.reject(new NetworkError("Request cancelled"));
    }

    return new Promise((resolve, reject) => {
      let cancelId: number | null = null;
      const sourceId = GLib.timeout_add(
        GLib.PRIORITY_DEFAULT,
        Math.max(0, Math.round(delayMs)),
        () => {
          if (cancelId !== null) cancellable?.disconnect(cancelId);
          resolve();
          return GLib.SOURCE_REMOVE;
        },
      );

      cancelId =
        cancellable?.connect(() => {
          GLib.Source.remove(sourceId);
          reject(new NetworkError("Request cancelled"));
        }) ?? null;
    });
  }

  private _errorForStatus(
    statusCode: number,
    payload: unknown,
    retryAfterSeconds: number | null = null,
  ): HttpError {
    const message = `HTTP ${statusCode}`;

    if (statusCode === 401 || statusCode === 403) {
      return new TokenError(message, statusCode, payload);
    }
    if (statusCode === 429) {
      return new RateLimitError(message, payload, retryAfterSeconds);
    }
    if (statusCode >= 500) {
      return new ServerError(message, statusCode, payload);
    }
    return new HttpError(message, statusCode, payload);
  }

  private _decodeBytes(bytes: GLib.Bytes | Uint8Array | null): string {
    if (!bytes) return "";
    const data = bytes instanceof Uint8Array ? bytes : bytes.toArray();
    return new TextDecoder().decode(data);
  }

  destroy(): void {
    if (this._destroyed) return;
    this._destroyed = true;
    this._lifetime.cancel();
    this._session.abort();
  }
}
