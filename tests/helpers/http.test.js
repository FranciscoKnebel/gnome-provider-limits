import Gio from "gi://Gio";
import GLib from "gi://GLib";
import Soup from "gi://Soup";

import { assert, assertDeepEqual, assertEqual, collectResults } from "./assert.js";

const {
  HttpClient,
  TokenError,
  RateLimitError,
  ServerError,
  HttpError,
  NetworkError,
  ProtocolError,
} = await import("../../dist/helpers/http.js");

function makeSession(responses) {
  const requests = [];
  return {
    requests,
    async send_and_read_async(message) {
      const response = responses[requests.length];
      requests.push(message);
      if (response instanceof Error) throw response;
      message.get_status = () => response.status;
      if (response.retryAfter) {
        message.get_response_headers().append("Retry-After", response.retryAfter);
      }
      return new GLib.Bytes(new TextEncoder().encode(response.body ?? "{}"));
    },
    abort() {},
  };
}

function makeSleepingSession() {
  return {
    sends: 0,
    cancellations: 0,
    async send_and_read_async(_message, _priority, cancellable) {
      this.sends++;
      let sourceId;
      let signal;
      try {
        return await new Promise((resolve, reject) => {
          sourceId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 5000, () => {
            sourceId = 0;
            resolve(new GLib.Bytes(new TextEncoder().encode("{}")));
            return GLib.SOURCE_REMOVE;
          });
          signal = cancellable.connect(() => {
            this.cancellations++;
            reject(new Error("cancelled"));
          });
        });
      } finally {
        if (sourceId) GLib.Source.remove(sourceId);
        if (signal) cancellable.disconnect(signal);
      }
    },
    abort() {},
  };
}

async function expectError(promise, ErrorType) {
  try {
    await promise;
  } catch (error) {
    assert(error instanceof ErrorType, `expected ${ErrorType.name}, got ${String(error)}`);
    return error;
  }
  throw new Error(`expected ${ErrorType.name}, request succeeded`);
}

export async function run() {
  const { results, test } = collectResults();
  const check = (name, session, body) =>
    test(name, async () => {
      const client = new HttpClient(session);
      try {
        await body(client, session);
      } finally {
        client.destroy();
      }
    });

  const get = (name, path, responses, expected) =>
    check(name, makeSession(responses), async (client, { requests }) => {
      const url = `https://example.com/api/${path}`;
      const delays = [];
      client._delay = async (ms) => delays.push(ms);
      const request = client.getJson(url, expected.options);
      if (expected.error) {
        const error = await expectError(request, expected.error);
        assertEqual(error.statusCode, expected.status);
        if (error instanceof HttpError) {
          assertEqual(error.message, `HTTP ${expected.status}`);
          assertDeepEqual(error.payload, expected.payload ?? {});
        }
        if (error instanceof RateLimitError) {
          assertEqual(error.retryAfterSeconds, expected.retryAfterSeconds);
        }
      } else {
        assertDeepEqual(await request, expected.result);
      }
      const backoffs = expected.backoffs ?? [];
      assertEqual(requests.length, backoffs.length + 1, "attempts");
      for (const message of requests) assertEqual(message.get_uri().to_string(), url);
      assertEqual(delays.length, backoffs.length, "retry delays");
      backoffs.forEach((minimum, i) => {
        assert(delays[i] >= minimum && delays[i] < minimum + 500, `unexpected delay: ${delays[i]}`);
      });
    });

  const ok = { status: 200, body: '{"ok":true}' };
  const serverError = { status: 500 };
  await get("getJson returns parsed JSON", "test", [{ status: 200, body: '{"message":"ok"}' }], {
    result: { message: "ok" },
  });
  for (const [status, path, code] of [
    [401, "unauth", "unauthorized"],
    [403, "forbidden", "forbidden"],
  ]) {
    const payload = { error: code };
    await get(
      `getJson throws TokenError on ${status}`,
      path,
      [{ status, body: JSON.stringify(payload) }],
      {
        error: TokenError,
        status,
        payload,
      },
    );
  }
  await get(
    "getJson retries 429 with Retry-After",
    "ratelimit",
    [
      { status: 429, retryAfter: "2" },
      { status: 200, body: '{"retried":true}' },
    ],
    { result: { retried: true }, backoffs: [2000] },
  );
  await get(
    "getJson gives up after max retries",
    "servererror",
    [serverError, serverError, serverError],
    {
      error: ServerError,
      status: 500,
      backoffs: [1000, 2000],
    },
  );
  await get("getJson recovers from transient 5xx", "flaky", [serverError, ok], {
    result: { ok: true },
    backoffs: [1000],
  });
  await get("getJson does not retry 4xx", "badrequest", [{ status: 400 }], {
    error: HttpError,
    status: 400,
  });
  await get("getJson retries network errors", "network", [new Error("connection reset"), ok], {
    result: { ok: true },
    backoffs: [1000],
  });
  await get(
    "getJson does not retry protocol errors",
    "html",
    [{ status: 200, body: "<html>login</html>" }],
    {
      error: ProtocolError,
      status: 200,
    },
  );
  await get("getJson respects retries: 0", "noretry", [serverError, ok], {
    error: ServerError,
    status: 500,
    options: { retries: 0 },
  });

  for (const [name, response, error] of [
    [
      "non-JSON 2xx body raises ProtocolError",
      { status: 200, body: "<html>login page</html>" },
      ProtocolError,
    ],
    ["empty 2xx body returns null", { status: 200, body: "" }, null],
    ["session failures wrap in NetworkError", new Error("socket closed"), NetworkError],
  ]) {
    await check(name, makeSession([response]), async (client) => {
      const message = Soup.Message.new("GET", "https://example.com/api/raw");
      const request = client._sendAndParse(message, null);
      if (!error) assertEqual(await request, null);
      else {
        const failure = await expectError(request, error);
        if (error === ProtocolError) assertEqual(failure.statusCode, 200);
      }
    });
  }

  await get(
    "nested provider error prose is excluded",
    "nested",
    [{ status: 500, body: '{"error":{"message":"upstream down"}}' }],
    {
      error: ServerError,
      status: 500,
      payload: { error: { message: "upstream down" } },
      options: { retries: 0 },
    },
  );
  await get("RateLimitError carries Retry-After", "limited", [{ status: 429, retryAfter: "3" }], {
    error: RateLimitError,
    status: 429,
    retryAfterSeconds: 3,
    options: { retries: 0 },
  });
  await get(
    "normalizes error message from 400",
    "errmsg",
    [{ status: 400, body: '{"message":"bad request"}' }],
    { error: HttpError, status: 400, payload: { message: "bad request" } },
  );

  for (const [name, options] of [
    ["per-attempt deadline cancels slow request", { deadlineMs: 300, retries: 0 }],
    ["deadline bounds the retry loop", { deadlineMs: 300 }],
    [
      "outer cancellation aborts in-flight attempt",
      { deadlineMs: 10_000, retries: 0, cancellable: new Gio.Cancellable() },
    ],
  ]) {
    await check(name, makeSleepingSession(), async (client, session) => {
      const startedAt = GLib.get_monotonic_time();
      const request = client.getJson("https://example.com/api/slow", options);
      let sourceId;
      try {
        if (options.cancellable) {
          sourceId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 100, () => {
            sourceId = 0;
            options.cancellable.cancel();
            return GLib.SOURCE_REMOVE;
          });
        }
        await expectError(request, NetworkError);
        assert(GLib.get_monotonic_time() - startedAt < 3_000_000, "should abort promptly");
        assertEqual(session.sends, 1, "slow request must not be retried");
        assertEqual(session.cancellations, 1, "transport must observe cancellation");
        if (options.cancellable) assert(options.cancellable.is_cancelled());
      } finally {
        if (sourceId) GLib.Source.remove(sourceId);
      }
    });
  }

  await check(
    "postJson, postForm, and noRedirect work",
    makeSession([ok, ok, ok, ok]),
    async (client, { requests }) => {
      const jsonRes = await client.postJson(
        "https://example.com/rpc",
        { hello: "world" },
        { noRedirect: true },
      );
      assertEqual(jsonRes.ok, true, "postJson should parse response");
      assertEqual(requests[0].get_method(), "POST", "postJson should use POST");
      assert(
        (requests[0].get_flags() & Soup.MessageFlags.NO_REDIRECT) !== 0,
        "noRedirect should set Soup.MessageFlags.NO_REDIRECT",
      );

      const formRes = await client.postForm("https://example.com/token", {
        grant_type: "refresh_token",
      });
      assertEqual(formRes.ok, true, "postForm should parse response");
      assertEqual(requests[1].get_method(), "POST", "postForm should use POST");
      assertEqual(
        requests[1].get_flags() & Soup.MessageFlags.NO_REDIRECT,
        0,
        "unauthenticated request without noRedirect should not set NO_REDIRECT",
      );

      await client.getJson("https://example.com/auth", {
        headers: { authorization: "Bearer secret-token" },
      });
      assert(
        (requests[2].get_flags() & Soup.MessageFlags.NO_REDIRECT) !== 0,
        "Authorization header should enable NO_REDIRECT by default",
      );

      await client.getJson("https://example.com/auth-opt-out", {
        headers: { Authorization: "Bearer secret-token" },
        noRedirect: false,
      });
      assertEqual(
        requests[3].get_flags() & Soup.MessageFlags.NO_REDIRECT,
        0,
        "explicit noRedirect: false should override the Authorization default",
      );
    },
  );

  return results;
}
