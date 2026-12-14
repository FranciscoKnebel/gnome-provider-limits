import Gio from "gi://Gio";
import GLib from "gi://GLib";

import { createCredential, isCredential } from "../../dist/server/credentials.js";
import { DEVICE_LIMIT } from "../../dist/server/device-store.js";
import { credentialCrypto } from "../../dist/server/gjs-credentials.js";
import { publishPairingCode } from "../../dist/server/pairing.js";
import { matchRoute } from "../../dist/server/router.js";
import { assert, assertDeepEqual, assertEqual } from "../helpers/assert.js";
import { remoteFixture } from "./remote-fixture.js";

const PAIR = "/api/v1/pair";
const INFO = "/api/v1/info";
const IDENTITY = { deviceName: "Example phone", platform: "android", appVersion: "1.0.0" };

function assertError(response, status, code) {
  assertEqual(response.status, status);
  assertEqual(response.body.error.code, code);
  assertDeepEqual(Object.keys(response.body), ["error"]);
}

function assertUnauthorized(response) {
  assertError(response, 401, "unauthorized");
  assertEqual(response.body.error.message, "Missing or invalid device token.");
  assertEqual(response.headers.get_one("WWW-Authenticate"), "Bearer");
}

export async function run() {
  const results = [];
  const test = async (name, body) => {
    let fixture;
    try {
      fixture = remoteFixture();
      const { http, handoff } = fixture;
      const issueQr = () => {
        const result = publishPairingCode(
          handoff,
          credentialCrypto,
          "http://192.0.2.5:47821",
          Date.now(),
        );
        assert(result && isCredential(result.code), "expected a QR pairing code");
        return result.code;
      };
      const pair = (code, metadata = IDENTITY, headers) =>
        http({
          method: "POST",
          path: PAIR,
          headers,
          body: JSON.stringify({ code, ...metadata }),
        });
      await body({ ...fixture, pair, issueQr });
      results.push({ name, passed: true });
    } catch (error) {
      results.push({ name, passed: false, error: String(error) });
    } finally {
      fixture?.close();
    }
  };

  const [, bytes] = GLib.file_get_contents("tests/fixtures/server/request-constraints.json");
  const cases = JSON.parse(new TextDecoder().decode(bytes));
  for (const [index, example] of cases.metadata.entries()) {
    await test("shared pairing metadata case " + index, async ({ issueQr, pair, devices }) => {
      const response = await pair(issueQr(), {
        ...IDENTITY,
        [example.field]: example.value.repeat(example.repeat ?? 1),
      });
      if (example.normalized) {
        assertEqual(response.status, 200);
        assertEqual(devices.list()[0][example.field], example.normalized);
      } else assertError(response, 400, "invalid_pairing_code");
    });
  }
  await test("shared Monitor ID path constraints", async ({ http }) => {
    for (const example of cases.ids) {
      const path = "/api/v1/monitors/" + example.value.repeat(example.repeat ?? 1);
      assertEqual(matchRoute(path) !== null, example.valid);
      assertEqual((await http({ path })).status, example.valid ? 401 : 404);
    }
  });

  await test("pairing accepts JSON media types case-insensitively and requires JSON", async ({
    http,
    issueQr,
  }) => {
    const body = JSON.stringify({ ...IDENTITY, code: issueQr() });
    const post = (contentType) => http({ path: PAIR, method: "POST", contentType, body });
    assertError(await post(null), 400, "invalid_pairing_code");
    assertError(await post("text/plain"), 400, "invalid_pairing_code");
    assertEqual((await post("Application/JSON; charset=utf-8")).status, 200);
  });

  await test("pairing returns a token once and protected routes require the Bearer header", async ({
    http,
    pair,
    issueQr,
    devices,
    settings,
    handoff,
  }) => {
    const code = issueQr();
    const origin = await pair(code, IDENTITY, { Origin: "http://example.invalid" });
    assertError(origin, 403, "forbidden_origin");
    assertEqual(origin.headers.get_one("Access-Control-Allow-Origin"), null);
    const preflight = await http({ method: "OPTIONS", path: PAIR });
    assertError(preflight, 405, "method_not_allowed");
    assertEqual(preflight.headers.get_one("Allow"), "POST");
    assertError(
      await http({
        method: "POST",
        path: `${PAIR}?code=${code}`,
        body: JSON.stringify({ ...IDENTITY, code: "invalid" }),
      }),
      400,
      "invalid_pairing_code",
    );
    const paired = await pair(code, { ...IDENTITY, deviceName: " Example phone " });
    assertEqual(paired.status, 200);
    const { deviceToken, ...metadata } = paired.body;
    const { deviceId, serverId, apiVersion } = metadata;
    assertEqual(apiVersion, 1);
    assert(!JSON.stringify(paired.body).includes(code), "pairing echoed the submitted code");
    assert(!JSON.stringify(metadata).includes(deviceToken), "pairing repeated the issued token");
    assert(isCredential(deviceToken), "expected a canonical device token");
    assertEqual(serverId, settings.get_string("mobile-server-id"));
    assertEqual(devices.list()[0].deviceName, IDENTITY.deviceName);
    assertEqual(handoff.read().code.length, 0);
    assertEqual(handoff.read().expiresAt, 0);
    assertEqual(handoff.read().address, "");
    const replay = await pair(code);
    assertError(replay, 400, "invalid_pairing_code");
    assertNoCredentials(replay);
    assertEqual(devices.list().length, 1);

    function assertNoCredentials(reply) {
      const body = JSON.stringify(reply.body);
      assert(!body.includes(code), "response echoed the submitted code");
      assert(!body.includes(deviceToken), "response disclosed the issued token");
    }

    assertUnauthorized(await http({ path: INFO }));
    assertUnauthorized(await http({ path: INFO, headers: { Authorization: "Bearer malformed" } }));
    assertUnauthorized(
      await http({
        path: INFO,
        headers: { Authorization: `Bearer ${createCredential(credentialCrypto)}` },
      }),
    );
    assertUnauthorized(await http({ path: `${INFO}?token=${deviceToken}` }));
    assertUnauthorized(await http({ path: INFO, headers: { Cookie: `token=${deviceToken}` } }));

    const headers = { Authorization: `Bearer ${deviceToken}` };
    for (const path of [
      INFO,
      "/api/v1/usage",
      "/api/v1/monitors",
      "/api/v1/monitors/legacy-codex",
    ]) {
      const response = await http({ path, headers });
      assertEqual(response.status, path.endsWith("/legacy-codex") ? 404 : 200);
      assertNoCredentials(response);
    }
    const lastSeen = devices.list()[0].lastSeenAt;
    assert(lastSeen > 0, "authenticated reads must record last seen");
    await http({ path: INFO, headers });
    assertEqual(devices.list()[0].lastSeenAt, lastSeen);
    assert(devices.revoke(deviceId), "expected revocation to succeed");
    const revoked = await http({ path: INFO, headers });
    assertUnauthorized(revoked);
    assertNoCredentials(revoked);
  });

  await test("pairing distinguishes expiry, invalid metadata, and a full device store", async ({
    pair,
    issueQr,
    handoff,
    devices,
  }) => {
    const expired = createCredential(credentialCrypto);
    handoff.write({ code: expired, expiresAt: Date.now() - 10, address: "http://192.0.2.5:47821" });
    assertError(await pair(expired), 410, "pairing_code_expired");
    assertEqual(handoff.read().code, "");
    assertEqual(handoff.read().expiresAt, 0);
    assertEqual(handoff.read().address, "");
    const code = issueQr();
    assertError(
      await pair(code, { ...IDENTITY, platform: "unknown" }),
      400,
      "invalid_pairing_code",
    );
    assertError(
      await pair(code, { ...IDENTITY, deviceName: "A".repeat(81) }),
      400,
      "invalid_pairing_code",
    );
    for (let index = 0; index < DEVICE_LIMIT; index++) {
      assert(typeof devices.register(IDENTITY, Date.now()) === "object", "expected fixture device");
    }
    assertError(await pair(code), 409, "too_many_devices");
    assert(devices.revoke(devices.list()[0].id), "expected a device slot to open");
    assertEqual((await pair(code)).status, 200, "a full store must leave the pairing code usable");
  });

  await test("replacing the active QR during registration rolls back the unissued device", async ({
    pair,
    issueQr,
    prefs,
    devices,
  }) => {
    const original = issueQr();
    let replacement;
    const signal = prefs.connect("changed::mobile-device-order", () => {
      if (!replacement && devices.list().length) replacement = issueQr();
    });
    prefs.get_strv("mobile-device-order");
    try {
      assertError(await pair(original), 400, "invalid_pairing_code");
      assertEqual(devices.list().length, 0);
      assert(replacement && isCredential(replacement), "expected a replacement code");
      assertEqual((await pair(replacement)).status, 200);
    } finally {
      prefs.disconnect(signal);
    }
  });

  await test("pairing and failed authentication have separate limits and reset on restart", async ({
    http,
    pair,
    issueQr,
    prefs,
  }) => {
    const paired = await pair(issueQr());
    assertEqual(paired.status, 200);
    const token = paired.body.deviceToken;
    for (let index = 0; index < 4; index++) {
      assertError(await pair("invalid"), 400, "invalid_pairing_code");
    }
    const blockedPair = await pair("invalid");
    assertError(blockedPair, 429, "pairing_rate_limited");
    assert(Number(blockedPair.headers.get_one("Retry-After")) > 0, "expected a pairing delay");

    for (let index = 0; index < 9; index++) assertUnauthorized(await http({ path: INFO }));
    const authenticated = await http({ path: INFO, headers: { Authorization: `Bearer ${token}` } });
    assertEqual(authenticated.status, 200);
    for (let index = 0; index < 10; index++) assertUnauthorized(await http({ path: INFO }));
    const blockedAuth = await http({ path: INFO });
    assertError(blockedAuth, 429, "rate_limited");
    assert(
      Number(blockedAuth.headers.get_one("Retry-After")) > 0,
      "expected an authentication delay",
    );
    prefs.set_boolean("mobile-server-enabled", false);
    prefs.set_boolean("mobile-server-enabled", true);
    assertUnauthorized(await http({ path: INFO }));
    assertError(await pair("invalid"), 400, "invalid_pairing_code");
  });

  const name = "access logs exclude pairing and authorization data";
  try {
    const dir = GLib.path_get_dirname(GLib.filename_from_uri(import.meta.url)[0]);
    const path = GLib.build_filenamev([dir, "remote-log-probe.js"]);
    const probe = Gio.Subprocess.new(
      ["gjs", "-m", path],
      Gio.SubprocessFlags.STDOUT_SILENCE | Gio.SubprocessFlags.STDERR_SILENCE,
    );
    probe.wait_check(null);
    results.push({ name, passed: true });
  } catch {
    results.push({ name, passed: false, error: "Mobile access log probe failed" });
  }
  return results;
}
