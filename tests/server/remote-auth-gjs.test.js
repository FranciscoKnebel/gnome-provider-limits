import Gio from "gi://Gio";
import GLib from "gi://GLib";

import { SCHEMA_ID } from "../../dist/constants.js";
import { RemoteApiController } from "../../dist/server/controller.js";
import { createCredential, isCredential } from "../../dist/server/credentials.js";
import { DEVICE_LIMIT, DeviceStore } from "../../dist/server/device-store.js";
import { credentialCrypto } from "../../dist/server/gjs-credentials.js";
import { GSettingsDevices } from "../../dist/server/gsettings-devices.js";
import { GSettingsPairingHandoff } from "../../dist/server/mobile-settings.js";
import { publishPairingCode } from "../../dist/server/pairing.js";
import { RemoteApiServer } from "../../dist/server/server.js";
import { assert, assertDeepEqual, assertEqual } from "../helpers/assert.js";
import { request } from "./remote-http.js";

const ROOT = GLib.path_get_dirname(
  GLib.path_get_dirname(GLib.path_get_dirname(GLib.filename_from_uri(import.meta.url)[0])),
);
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
  GLib.setenv("GSETTINGS_BACKEND", "memory", true);
  const extensionPath = `${ROOT}/src`;
  const source = Gio.SettingsSchemaSource.new_from_directory(
    `${extensionPath}/schemas`,
    null,
    false,
  );
  const schema = source.lookup(SCHEMA_ID, false);
  const settings = new Gio.Settings({ settings_schema: schema });
  const prefs = new Gio.Settings({ settings_schema: schema });
  const handoff = new GSettingsPairingHandoff(prefs);
  const persistence = new GSettingsDevices(prefs, extensionPath);
  const devices = new DeviceStore(persistence, credentialCrypto, () => GLib.uuid_string_random());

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

  const results = [];
  const test = async (name, body) => {
    let listener;
    const controller = new RemoteApiController(settings, extensionPath, (handle, beforePair) => {
      listener = new RemoteApiServer(handle, undefined, beforePair);
      return {
        get port() {
          return listener.port;
        },
        start(bind) {
          return listener.start(bind, 0);
        },
        stop() {
          listener.stop();
        },
      };
    });
    const http = (options) => request(listener, options);
    const pair = (code, metadata = IDENTITY, headers) =>
      http({
        method: "POST",
        path: PAIR,
        headers,
        body: JSON.stringify({ code, ...metadata }),
      });
    try {
      prefs.set_boolean("mobile-server-enabled", true);
      controller.start();
      assertEqual(prefs.get_string("mobile-server-status"), "listening");
      await body({ http, pair });
      results.push({ name, passed: true });
    } catch (error) {
      results.push({ name, passed: false, error: String(error) });
    } finally {
      controller.destroy();
      devices.revokeAll();
      prefs.reset("mobile-server-enabled");
      prefs.reset("mobile-server-id");
    }
  };

  await test("pairing returns a token once and protected routes require the Bearer header", async ({
    http,
    pair,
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
    const { deviceId, deviceToken, serverId, apiVersion } = paired.body;
    assertEqual(apiVersion, 1);
    assert(isCredential(deviceToken), "expected a canonical device token");
    assertEqual(serverId, settings.get_string("mobile-server-id"));
    assertEqual(devices.list()[0].deviceName, IDENTITY.deviceName);
    assertEqual(handoff.read().code.length, 0);
    assertEqual(handoff.read().expiresAt, 0);
    assertEqual(handoff.read().address, "");
    assertError(await pair(code), 400, "invalid_pairing_code");
    assertEqual(devices.list().length, 1);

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
      assertError(await http({ path, headers }), 404, "not_found");
    }
    const lastSeen = devices.list()[0].lastSeenAt;
    assert(lastSeen > 0, "authenticated reads must record last seen");
    await http({ path: INFO, headers });
    assertEqual(devices.list()[0].lastSeenAt, lastSeen);
    assert(devices.revoke(deviceId), "expected revocation to succeed");
    assertUnauthorized(await http({ path: INFO, headers }));
  });

  await test("pairing distinguishes expiry, invalid metadata, and a full device store", async ({
    pair,
  }) => {
    const expired = createCredential(credentialCrypto);
    handoff.write({ code: expired, expiresAt: Date.now() - 10, address: "http://192.0.2.5:47821" });
    assertError(await pair(expired), 410, "pairing_code_expired");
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
    assertError(
      await http({ path: INFO, headers: { Authorization: `Bearer ${token}` } }),
      404,
      "not_found",
    );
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

  return results;
}
