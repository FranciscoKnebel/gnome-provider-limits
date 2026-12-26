import Gio from "gi://Gio";

import { NetworkError, RateLimitError, TokenError } from "../../dist/helpers/http.js";
import { assertEqual, collectResults } from "../helpers/assert.js";

export function authFileTests() {
  const { results, test } = collectResults();
  const originalLoad = Gio.File.prototype.load_contents_async;
  return {
    results,
    test: async (name, body) => {
      try {
        await test(name, body);
      } finally {
        Gio.File.prototype.load_contents_async = originalLoad;
      }
    },
  };
}

export async function checkSanitizedFailures(newReader) {
  for (const ErrorClass of [TokenError, RateLimitError, NetworkError]) {
    let attempted = false;
    const reader = newReader(async () => {
      attempted = true;
      throw new ErrorClass("private-token");
    });
    try {
      const result = await reader.read();
      assertEqual(attempted, true);
      assertEqual(result.status, "error");
      assertEqual(result.lastError.includes("private-token"), false);
    } finally {
      reader.destroy();
    }
  }
}

export function checkHttpReleased(reader) {
  let destroyed = false;
  reader._http.destroy = () => {
    destroyed = true;
  };
  reader.destroy();
  assertEqual(destroyed, true);
  assertEqual(reader._http, null);
}
