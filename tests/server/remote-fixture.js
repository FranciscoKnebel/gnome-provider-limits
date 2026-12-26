import GLib from "gi://GLib";

import { PROVIDER_FIELDS } from "../../dist/readers/fields.js";
import { RemoteApiController } from "../../dist/server/controller.js";
import { DeviceStore } from "../../dist/server/device-store.js";
import { credentialCrypto } from "../../dist/server/gjs-credentials.js";
import { GSettingsDevices } from "../../dist/server/gsettings-devices.js";
import { GSettingsPairingHandoff } from "../../dist/server/mobile-settings.js";
import { createPairingHandoff } from "../../dist/server/pairing.js";
import { RemoteApiServer } from "../../dist/server/server.js";
import { assert, assertEqual, collectResults } from "../helpers/assert.js";
import { memorySettings, ROOT } from "./memory-settings.js";
import { request } from "./remote-http.js";

export const TEST_EXTENSION_VERSION = "0.4.5";
export const IDENTITY = { deviceName: "Example phone", platform: "android", appVersion: "1.0.0" };
const EMPTY_SNAPSHOT = {
  monitors: new Map(),
  results: new Map(),
  lastRefreshAt: null,
  fieldDefs: PROVIDER_FIELDS,
  locale: "en-US",
  t: (text) => text,
};

class LoopbackRemoteApiServer extends RemoteApiServer {
  start() {
    return super.start("loopback", 0);
  }
}

export function remoteFixture(readSnapshot = (now) => ({ ...EMPTY_SNAPSHOT, serverTime: now })) {
  const extensionPath = `${ROOT}/src`;
  const { createSettings } = memorySettings();
  const settings = createSettings();
  const prefs = createSettings();
  const handoff = new GSettingsPairingHandoff(prefs);
  const persistence = new GSettingsDevices(prefs, extensionPath);
  const devices = new DeviceStore(persistence, credentialCrypto, () => GLib.uuid_string_random());
  let listener;
  const controller = new RemoteApiController(
    settings,
    extensionPath,
    { extensionVersion: TEST_EXTENSION_VERSION, readSnapshot },
    (handle, beforePair) => {
      listener = new LoopbackRemoteApiServer(handle, undefined, beforePair);
      return listener;
    },
  );

  function close() {
    controller.destroy();
    devices.revokeAll();
    prefs.reset("mobile-server-enabled");
    prefs.reset("mobile-server-id");
  }

  try {
    prefs.set_boolean("mobile-server-enabled", true);
    controller.start();
    assertEqual(prefs.get_string("mobile-server-status"), "listening");
    const http = (options) => request(listener, options);
    return {
      settings,
      prefs,
      handoff,
      issueQr() {
        const pending = createPairingHandoff(
          credentialCrypto,
          "http://192.0.2.5:47821",
          Date.now(),
        );
        assert(handoff.write(pending), "expected the test pairing handoff to be accepted");
        return pending.code;
      },
      devices,
      http,
      pair: (code, metadata = IDENTITY, headers) =>
        http({
          method: "POST",
          path: "/api/v1/pair",
          headers,
          body: JSON.stringify({ code, ...metadata }),
        }),
      close,
    };
  } catch (error) {
    close();
    throw error;
  }
}

export function remoteTests(makeSnapshot) {
  const { results, test: runCase } = collectResults();
  const test = (name, body) =>
    runCase(name, async () => {
      const snapshot = makeSnapshot?.();
      const fixture = remoteFixture(snapshot?.readSnapshot);
      try {
        await body(fixture, snapshot);
      } finally {
        fixture.close();
      }
    });
  return { results, test };
}
