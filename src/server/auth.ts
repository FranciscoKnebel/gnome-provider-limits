import type { PairRequest, PairResponse } from "./api-contract.js";
import { AttemptLimiter } from "./attempt-limiter.js";
import { isCredential } from "./credentials.js";
import type { DeviceStore } from "./device-store.js";
import type { PairingCode } from "./pairing.js";
import { apiError, type ApiResponse, unauthorizedResponse } from "./router.js";

const PAIR_ATTEMPTS = 5;
const AUTH_FAILURES = 10;
const AUTHORIZATION = /^Bearer +([A-Za-z0-9_-]{43})$/i;
const DEVICE_NAME_LIMIT = 80;
const APP_VERSION_LIMIT = 40;
const UNSUPPORTED_METADATA = /[\p{Cc}\p{Cs}]/u;
const UNKNOWN_ADDRESS = "";

function normalizedMetadata(value: unknown, maxLength: number): string | null {
  if (typeof value !== "string" || Array.from(value).length > maxLength) return null;
  const normalized = value.trim();
  return normalized && !UNSUPPORTED_METADATA.test(normalized) ? normalized : null;
}

function parsePairingBody(bytes: Uint8Array | null): PairRequest | null {
  if (!bytes) return null;
  let body: unknown;
  try {
    body = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    return null;
  }
  if (
    typeof body !== "object" ||
    body === null ||
    Object.keys(body).length !== 4 ||
    !("code" in body && "deviceName" in body && "platform" in body && "appVersion" in body) ||
    typeof body.code !== "string" ||
    !isCredential(body.code) ||
    body.platform !== "android"
  ) {
    return null;
  }
  const deviceName = normalizedMetadata(body.deviceName, DEVICE_NAME_LIMIT);
  const appVersion = normalizedMetadata(body.appVersion, APP_VERSION_LIMIT);
  if (!deviceName || !appVersion) return null;
  return { code: body.code, deviceName, appVersion, platform: body.platform };
}

function invalidPairing(): ApiResponse {
  return apiError(400, "invalid_pairing_code", "Invalid pairing code or request.");
}

export class RemoteApiAuth {
  private readonly _pairingAttempts = new AttemptLimiter(PAIR_ATTEMPTS);
  private readonly _authFailures = new AttemptLimiter(AUTH_FAILURES);

  constructor(
    private readonly _devices: DeviceStore,
    private readonly _pairing: PairingCode,
  ) {}

  startPairingAttempt(remoteAddress: string | null, monotonicMs: number): ApiResponse | null {
    const address = remoteAddress ?? UNKNOWN_ADDRESS;
    const retry = this._pairingAttempts.retryAfter(address, monotonicMs);
    if (retry !== null) {
      return apiError(429, "pairing_rate_limited", "Too many pairing attempts.", {
        "Retry-After": String(retry),
      });
    }
    this._pairingAttempts.record(address, monotonicMs);
    return null;
  }

  authenticate(
    authorization: string | null,
    remoteAddress: string | null,
    now: number,
    monotonicMs: number,
  ): ApiResponse | null {
    const address = remoteAddress ?? UNKNOWN_ADDRESS;
    const retry = this._authFailures.retryAfter(address, monotonicMs);
    if (retry !== null) {
      return apiError(429, "rate_limited", "Too many authentication attempts.", {
        "Retry-After": String(retry),
      });
    }
    const token = authorization && AUTHORIZATION.exec(authorization)?.[1];
    if (token && this._devices.authenticate(token, now)) {
      this._authFailures.clear(address);
      return null;
    }
    this._authFailures.record(address, monotonicMs);
    return unauthorizedResponse();
  }

  pair(body: Uint8Array | null, serverId: string, serverName: string, now: number): ApiResponse {
    if (!serverId) return apiError(403, "pairing_disabled", "Pairing is disabled.");
    const request = parsePairingBody(body);
    if (!request) return invalidPairing();
    const status = this._pairing.validate(request.code, now);
    if (status === "pairing_code_expired") {
      return apiError(410, "pairing_code_expired", "Pairing code expired.");
    }
    if (status !== "valid") return invalidPairing();
    const issued = this._devices.register(request, now);
    if (issued === "too_many_devices") {
      return apiError(409, "too_many_devices", "Too many paired devices.");
    }
    if (issued === "internal_error") {
      return apiError(500, "internal_error", "Internal server error.");
    }

    let consumed = false;
    try {
      consumed = this._pairing.consume(request.code, now);
    } finally {
      if (!consumed) this._devices.revoke(issued.id);
    }
    if (!consumed) return invalidPairing();

    const response: PairResponse = {
      apiVersion: 1,
      serverId,
      serverName,
      deviceId: issued.id,
      deviceToken: issued.token,
    };
    return { status: 200, body: response };
  }
}
