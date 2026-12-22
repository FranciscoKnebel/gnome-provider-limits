import { asMonitorId } from "../../dist/helpers/monitor-identity.js";
import { RefreshCoordinator } from "../../dist/helpers/refresh-coordinator.js";
import { FieldStatus, ReaderStatus } from "../../dist/readers/base.js";
import { defaultValuesFor, PROVIDER_FIELDS } from "../../dist/readers/fields.js";
import { isCredential } from "../../dist/server/credentials.js";
import { credentialCrypto } from "../../dist/server/gjs-credentials.js";
import { publishPairingCode } from "../../dist/server/pairing.js";
import { assert, assertDeepEqual, assertEqual } from "../helpers/assert.js";
import { remoteFixture, TEST_EXTENSION_VERSION } from "./remote-fixture.js";

const HEALTH = "/api/v1/health";
const INFO = "/api/v1/info";
const MONITORS = "/api/v1/monitors";
const USAGE = "/api/v1/usage";
const PRIVATE_PATH = "/home/example/.config/provider/auth.json";
const PRIMARY = "used_percent_primary";
const RESET = "reset_at_primary";

function monitor(id, overrides = {}) {
  return {
    ...defaultValuesFor("codex"),
    id: asMonitorId(id),
    panelFields: ["plan_type"],
    ...overrides,
  };
}

function snapshotFixture() {
  const active = monitor("active", {
    displayName: "Codex (user-test)",
    shortDisplayName: "acct_example",
  });
  const pending = monitor("pending", { displayName: "Codex-work" });
  const disabled = monitor("disabled", {
    enabled: false,
    displayName: "Codex_user-test",
    shortDisplayName: "CX_user-test",
  });
  const hidden = monitor("hidden", { mobileVisible: false });
  const monitors = new Map([active, pending, disabled, hidden].map((item) => [item.id, item]));
  let refreshes = 0;
  let snapshotReads = 0;
  const refresh = new RefreshCoordinator({
    monitors: () => monitors,
    readers: () => new Map(),
    now: Date.now,
    onStart: () => refreshes++,
    onStop: () => {},
    onPublish: () => {},
    onError: () => {},
  });

  const lastUpdated = Date.now() - 10_000;
  const resetAt = Date.now() + 25_000;
  function setResult(usedPercent) {
    const result = {
      provider: "codex",
      status: ReaderStatus.PARTIAL,
      fromCache: true,
      lastUpdated,
      lastError: `Could not open ${PRIVATE_PATH}`,
      pathsTried: [PRIVATE_PATH],
      fields: [
        { name: PRIMARY, value: usedPercent, status: FieldStatus.OK },
        { name: RESET, value: resetAt, status: FieldStatus.OK },
        { name: "plan_type", value: "Plus", status: FieldStatus.OK },
      ],
    };
    refresh.results.set(active.id, result);
  }
  setResult(42.5);
  refresh.results.set(disabled.id, refresh.results.get(active.id));
  refresh.results.set(hidden.id, refresh.results.get(active.id));
  refresh.lastRefreshAt = lastUpdated;

  return {
    readSnapshot(now) {
      snapshotReads++;
      return {
        monitors,
        results: refresh.results,
        lastRefreshAt: refresh.lastRefreshAt,
        serverTime: now + snapshotReads,
        fieldDefs: PROVIDER_FIELDS,
        locale: "en-US",
        t: (text) => text,
      };
    },
    get snapshotReads() {
      return snapshotReads;
    },
    get refreshes() {
      return refreshes;
    },
    lastUpdated,
    resetAt,
    setResult,
    renameActive(displayName, shortDisplayName) {
      monitors.set(active.id, { ...active, displayName, shortDisplayName });
    },
    hideActive() {
      monitors.set(active.id, { ...active, mobileVisible: false });
    },
  };
}

function assertJson(response) {
  assertEqual(response.headers.get_one("Content-Type"), "application/json; charset=utf-8");
  assertEqual(response.headers.get_one("Cache-Control"), "no-store");
  assertEqual(response.headers.get_one("X-Content-Type-Options"), "nosniff");
  assertEqual(response.headers.get_one("Server"), null);
}

export async function run() {
  const results = [];
  const test = async (name, body) => {
    const snapshot = snapshotFixture();
    let fixture;
    try {
      fixture = remoteFixture((now) => snapshot.readSnapshot(now));
      const handoff = publishPairingCode(
        fixture.handoff,
        credentialCrypto,
        "http://192.0.2.5:47821",
        Date.now(),
      );
      assert(handoff, "expected a pairing QR");
      const paired = await fixture.http({
        path: "/api/v1/pair",
        method: "POST",
        body: JSON.stringify({
          code: handoff.code,
          deviceName: "Example phone",
          platform: "android",
          appVersion: "1.0.0",
        }),
      });
      assertEqual(paired.status, 200);
      assertEqual(paired.headers.get_one("ETag"), null);
      const token = paired.body.deviceToken;
      assert(isCredential(token), "expected a device token");
      const get = async (path, headers = {}) => {
        const reply = await fixture.http({
          path,
          headers: { Authorization: `Bearer ${token}`, ...headers },
        });
        const serialized = JSON.stringify(reply.body);
        assert(!serialized.includes(token), "a snapshot response contains a device token");
        assert(!serialized.includes(handoff.code), "a snapshot response contains a pairing code");
        assert(!serialized.includes(PRIVATE_PATH), "a snapshot response contains a private path");
        return reply;
      };
      await body(fixture.http, get, snapshot);
      assertEqual(snapshot.refreshes, 0, "GET must never trigger a provider Refresh");
      results.push({ name, passed: true });
    } catch (error) {
      results.push({ name, passed: false, error: String(error) });
    } finally {
      fixture?.close();
    }
  };

  await test("redacts account identifiers in both names on every Monitor route", async (_http, get) => {
    for (const path of [MONITORS, USAGE, `${MONITORS}/active`, `${MONITORS}/disabled`]) {
      const { body } = await get(path);
      for (const item of body.monitors ?? [body.monitor]) {
        if (item.id === "pending") {
          assertEqual(item.displayName, "Codex-work");
          continue;
        }
        assertEqual(item.displayName, "<redacted>");
        assertEqual(item.shortDisplayName, "<redacted>");
      }
    }
  });

  await test("redacts paths and credentials after label separators on every Monitor route", async (_http, get, snapshot) => {
    for (const [displayName, shortDisplayName] of [
      ["Codex [~/.codex-work]", "CX_~/.codex"],
      ["Claude_Bearer synthetic-not-a-real-token", "CL_Bearer synthetic-not-a-real-token"],
      ["Codex_[/private]", "CX_../config"],
      ["Codex_eyJ0.fake.example", "CX_0123456789abcdef0123456789abcdef"],
    ]) {
      snapshot.renameActive(displayName, shortDisplayName);
      for (const path of [MONITORS, USAGE, `${MONITORS}/active`]) {
        const { body } = await get(path);
        const item = body.monitor ?? body.monitors[0];
        assertEqual(item.displayName, "<redacted>");
        assertEqual(item.shortDisplayName, "<redacted>");
      }
    }
  });

  await test("all five read endpoints serve the v1 snapshot and enforce Mobile Visibility", async (http, get, snapshot) => {
    const health = await http({ path: HEALTH });
    assertEqual(health.status, 200);
    assertDeepEqual(health.body, { apiVersion: 1, status: "ok" });
    assertJson(health);
    assertEqual(snapshot.snapshotReads, 0);
    const info = await get(INFO);
    assertEqual(info.status, 200);
    assertJson(info);
    assertDeepEqual(Object.keys(info.body).toSorted(), [
      "apiVersion",
      "extensionVersion",
      "lastRefreshAt",
      "serverTime",
      "startedAt",
    ]);
    assertEqual(info.body.apiVersion, 1);
    assertEqual(info.body.extensionVersion, TEST_EXTENSION_VERSION);
    assertEqual(info.body.lastRefreshAt, snapshot.lastUpdated);
    assert(info.body.startedAt <= info.body.serverTime, "expected a listener start time");

    const list = await get(MONITORS);
    const usage = await get(USAGE);
    for (const response of [list, usage]) {
      assertEqual(response.status, 200);
      assertJson(response);
      assertEqual(response.body.apiVersion, 1);
      assertEqual(response.body.lastRefreshAt, snapshot.lastUpdated);
      assertDeepEqual(
        response.body.monitors.map(({ id, status }) => [id, status]),
        [
          ["active", "partial"],
          ["pending", "pending"],
          ["disabled", "disabled"],
        ],
      );
      assertEqual(response.body.monitors[0].primary.usedPercent, 42.5);
      assertEqual(response.body.monitors[0].primary.resetAt, snapshot.resetAt);
      assertEqual(response.body.monitors[0].lastError, "<redacted>");
      assertEqual(response.body.monitors[1].lastUpdated, null);
      assertEqual(response.body.monitors[2].enabled, false);
      assertEqual(response.body.monitors[2].primary, null);
    }

    const detail = await get(`${MONITORS}/active`);
    assertEqual(detail.status, 200);
    assertJson(detail);
    assertEqual(detail.body.apiVersion, 1);
    assertDeepEqual(detail.body.monitor.statusFields, [PRIMARY, RESET]);
    assertDeepEqual(detail.body.monitor.panelFields, ["plan_type"]);
    assertDeepEqual(
      detail.body.monitor.fields.map(({ name }) => name),
      [PRIMARY, RESET, "plan_type"],
    );
    assertEqual(detail.body.monitor.fields[0].value, 42.5);
    assertEqual(detail.body.monitor.fields[1].value, snapshot.resetAt);
    for (const id of ["pending", "disabled"]) {
      const response = await get(`${MONITORS}/${id}`);
      assertEqual(response.status, 200);
      assertDeepEqual(response.body.monitor.fields, []);
    }
    const hidden = await get(`${MONITORS}/hidden`);
    const missing = await get(`${MONITORS}/missing`);
    assertEqual(hidden.status, 404);
    assertEqual(missing.status, 404);
    assertJson(hidden);
    assertDeepEqual(hidden.body, missing.body);
    assertEqual(hidden.body.error.code, "not_found");
  });

  await test("successful GETs revalidate and errors never get a snapshot validator", async (http, get, snapshot) => {
    for (const path of [HEALTH, INFO, MONITORS, USAGE, `${MONITORS}/active`]) {
      const first = await get(path);
      const etag = first.headers.get_one("ETag");
      assert(/^W\/"[a-f0-9]{64}"$/.test(etag), "expected a weak SHA-256 validator");
      const second = await get(path);
      assertEqual(second.headers.get_one("ETag"), etag);
      if (path !== HEALTH)
        assert(second.body.serverTime > first.body.serverTime, "serverTime should advance");
      const same = await get(path, { "If-None-Match": `W/"unrelated,value", ${etag.slice(2)}` });
      assertEqual(same.status, 304);
      assertEqual(same.body, null);
      assertEqual(same.headers.get_one("ETag"), etag);
      assertEqual(same.headers.get_one("Cache-Control"), "no-store");
      assertEqual(same.headers.get_one("Content-Type"), null);
    }

    const afterWildcard = await http({ path: HEALTH, headers: { "If-None-Match": "*" } });
    assertEqual(afterWildcard.status, 304);
    const prior = await get(USAGE);
    const condition = { "If-None-Match": prior.headers.get_one("ETag") };
    assertEqual(
      (await get(USAGE, { "If-None-Match": `${condition["If-None-Match"]}, malformed` })).status,
      200,
    );
    const beforeErrors = snapshot.snapshotReads;
    const unauthorized = await http({ path: USAGE, headers: condition });
    assertEqual(unauthorized.status, 401);
    assertEqual(unauthorized.headers.get_one("ETag"), null);
    const origin = await get(USAGE, { ...condition, Origin: "http://example.invalid" });
    assertEqual(origin.status, 403);
    assertEqual(origin.headers.get_one("ETag"), null);
    const wrong = await http({ path: USAGE, method: "POST", headers: condition });
    assertEqual(wrong.status, 405);
    assertEqual(wrong.headers.get_one("Allow"), "GET");
    assertEqual(snapshot.snapshotReads, beforeErrors);
    assertEqual((await http({ path: "/api/v1/refresh", method: "POST" })).status, 404);

    snapshot.setResult(55);
    const updated = await get(USAGE, condition);
    assertEqual(updated.status, 200);
    assertEqual(updated.body.monitors[0].primary.usedPercent, 55);
    assert(
      updated.headers.get_one("ETag") !== condition["If-None-Match"],
      "expected a new validator",
    );
    const detail = await get(`${MONITORS}/active`);
    snapshot.hideActive();
    const hidden = await get(`${MONITORS}/active`, {
      "If-None-Match": detail.headers.get_one("ETag"),
    });
    assertEqual(hidden.status, 404);
    assertEqual(hidden.headers.get_one("ETag"), null);
  });

  return results;
}
