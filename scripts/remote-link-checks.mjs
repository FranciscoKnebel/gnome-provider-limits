const pendingListing = "https://extensions.gnome.org/extension/10340/provider-limits/";

export function classifyRemote(url, status, method) {
  if (status < 400) return { state: "ok" };
  if (method === "HEAD" && [403, 404, 405, 410, 501].includes(status)) {
    return { state: "retry" };
  }
  if (status === 404 && url === pendingListing) {
    return { state: "warning", reason: "GNOME Extensions publication pending (404)" };
  }
  return status === 404 || status === 410
    ? { state: "broken", reason: String(status) }
    : { state: "warning", reason: String(status) };
}

export async function checkRemote(url) {
  for (const method of ["HEAD", "GET"]) {
    try {
      const response = await fetch(url, { method, signal: AbortSignal.timeout(10000) });
      const result = classifyRemote(url, response.status, method);
      if (response.body) await response.body.cancel();
      if (result.state !== "retry") return result;
    } catch (error) {
      if (method === "GET") return { state: "warning", reason: error.name };
    }
  }
  return { state: "warning", reason: "unverified response" };
}
