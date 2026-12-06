import { sha256 } from "./gjs-credentials.js";
import type { ApiResponse } from "./router.js";

function matches(value: string, opaqueTag: string): boolean {
  if (value.trim() === "*") return true;
  let matched = false;
  let end = 0;
  for (const tag of value.matchAll(/[ \t,]*(?:W\/)?("[!#-~\u0080-\u00ff]*")[ \t]*(?:,|$)/gy)) {
    matched ||= tag[1] === opaqueTag;
    end = tag.index + tag[0].length;
  }
  return matched && /^[ \t,]*$/.test(value.slice(end));
}

export function revalidateGet(response: ApiResponse, condition: string | null): ApiResponse {
  if (response.status !== 200 || response.body === null) return response;
  const snapshot = { ...response.body, serverTime: undefined };
  const opaqueTag = `"${sha256(JSON.stringify(snapshot))}"`;
  const headers = { ...response.headers, ETag: `W/${opaqueTag}` };
  if (condition !== null && matches(condition, opaqueTag)) {
    return { status: 304, body: null, headers };
  }
  return { ...response, headers };
}
