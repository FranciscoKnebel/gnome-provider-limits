import { HttpError, TokenError } from "../helpers/http.js";
import { logWarn } from "../helpers/log.js";

export function handleUsageError(provider: "claude" | "codex", error: unknown): null {
  if (error instanceof TokenError) {
    logWarn(`${provider} oauth token rejected`, error);
  } else if (error instanceof HttpError) {
    logWarn(`${provider} oauth http ${error.statusCode}`, error);
  } else {
    throw error;
  }
  return null;
}
