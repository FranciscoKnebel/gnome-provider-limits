const SENSITIVE_KEYS = [
  "token",
  "access_token",
  "refresh_token",
  "id_token",
  "cookie",
  "Authorization",
  "sessionKey",
  "accountId",
  "account_id",
  "email",
  "password",
  "apiKey",
  "api_key",
  "secret",
] as const;

const SECRET_PATTERNS: readonly RegExp[] = [
  /(?<![A-Za-z0-9])eyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g,
  /(?<![a-z0-9])Bearer\s+[A-Za-z0-9._~+/=-]+/gi,
  /(?<![A-Za-z0-9])[A-Fa-f0-9]{32,}(?![A-Za-z0-9])/g,
  /[A-Za-z0-9+/_-]{40,}={0,2}/g,
];

function isSensitiveKey(key: string): boolean {
  const lower = key.toLowerCase();
  return SENSITIVE_KEYS.some((s) => lower.includes(s.toLowerCase()));
}

export function maskSecrets(text: string): string {
  let masked = text;
  for (const pattern of SECRET_PATTERNS) {
    masked = masked.replace(pattern, "<redacted>");
  }
  return masked;
}

function redactError(error: Error, seen: WeakSet<object>): Record<string, unknown> {
  const result: Record<string, unknown> = {
    name: maskSecrets(error.name),
    message: maskSecrets(error.message),
    stack: maskSecrets(error.stack ?? ""),
  };

  for (const [key, value] of Object.entries(error)) {
    if (key === "name" || key === "message" || key === "stack") continue;
    result[key] = isSensitiveKey(key) ? "<redacted>" : redactForLog(value, seen);
  }

  return result;
}

export function redactForLog(value: unknown, seen = new WeakSet<object>()): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === "string") return maskSecrets(value);
  if (typeof value !== "object") return value;

  if (seen.has(value)) return "[Circular]";
  seen.add(value);

  if (value instanceof Error) return redactError(value, seen);

  if (Array.isArray(value)) {
    return value.map((item) => redactForLog(item, seen));
  }

  const result: Record<string, unknown> = {};

  for (const [key, val] of Object.entries(value)) {
    result[key] = isSensitiveKey(key) ? "<redacted>" : redactForLog(val, seen);
  }

  return result;
}

const ERROR_TYPES = new Set([
  "Error",
  "HttpError",
  "TokenError",
  "RateLimitError",
  "ServerError",
  "NetworkError",
  "ProtocolError",
  "SubprocessError",
  "SubprocessTimeoutError",
  "TypeError",
  "SyntaxError",
]);

export function errorSummary(error: unknown): Record<string, unknown> {
  if (!(error instanceof Error)) return { type: "UnknownError" };
  const summary: Record<string, unknown> = {
    type: ERROR_TYPES.has(error.name) ? error.name : "Error",
  };
  for (const key of ["statusCode", "exitCode"] as const) {
    const value: unknown = Reflect.get(error, key);
    if (typeof value === "number" && Number.isFinite(value)) summary[key] = value;
  }
  return summary;
}

export function logError(message: string, error: unknown): void {
  console.error(`[provider-limits] ${message}:`, errorSummary(error));
}

export function logWarn(message: string, ...args: unknown[]): void {
  console.warn(`[provider-limits] ${message}`, ...args.map(errorSummary));
}

export function logDebug(message: string): void {
  console.debug(`[provider-limits] ${message}`);
}
