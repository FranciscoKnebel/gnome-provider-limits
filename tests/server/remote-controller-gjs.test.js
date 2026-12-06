import Gio from "gi://Gio";
import GLib from "gi://GLib";

import { SCHEMA_ID } from "../../dist/constants.js";
import { RemoteApiController } from "../../dist/server/controller.js";
import { createCredential } from "../../dist/server/credentials.js";
import { credentialCrypto } from "../../dist/server/gjs-credentials.js";
import { GSettingsPairingHandoff } from "../../dist/server/mobile-settings.js";
import { RemoteApiServer } from "../../dist/server/server.js";
import { assert, assertDeepEqual, assertEqual } from "../helpers/assert.js";

const ROOT = GLib.path_get_dirname(
  GLib.path_get_dirname(GLib.path_get_dirname(GLib.filename_from_uri(import.meta.url)[0])),
);

const sleep = (milliseconds) =>
  new Promise((resolve) => {
    GLib.timeout_add(GLib.PRIORITY_DEFAULT, milliseconds, () => {
      resolve();
      return GLib.SOURCE_REMOVE;
    });
  });

class StubRemoteApiServer extends RemoteApiServer {
  boundPort = null;
  status = "listening";
  starts = [];

  get port() {
    return this.boundPort;
  }

  start(bind, port) {
    this.starts.push([bind, port]);
    if (this.status === "listening") this.boundPort = port;
    return this.status;
  }

  stop() {
    this.boundPort = null;
  }
}

export async function run() {
  GLib.setenv("GSETTINGS_BACKEND", "memory", true);
  const source = Gio.SettingsSchemaSource.new_from_directory(`${ROOT}/src/schemas`, null, false);
  const schema = source.lookup(SCHEMA_ID, false);
  const settings = new Gio.Settings({ settings_schema: schema });
  const prefs = new Gio.Settings({ settings_schema: schema });
  const handoff = new GSettingsPairingHandoff(prefs);
  const resets = () => {
    for (const key of schema.list_keys().filter((name) => name.startsWith("mobile-")))
      settings.reset(key);
  };
  const results = [];
  const test = async (name, body) => {
    resets();
    const server = new StubRemoteApiServer();
    const controller = new RemoteApiController(settings, server);
    try {
      await body(controller, server);
      results.push({ name, passed: true });
    } catch (error) {
      results.push({ name, passed: false, error: String(error) });
    } finally {
      controller.destroy();
      resets();
    }
  };

  await test("listener starts only on opt-in and restarts once per setting change", (controller, server) => {
    controller.start();
    controller.start();
    assertEqual(server.starts.length, 0);
    assertEqual(prefs.get_string("mobile-server-status"), "stopped");
    prefs.set_boolean("mobile-server-enabled", true);
    assertDeepEqual(server.starts, [["loopback", 47821]]);
    assertEqual(prefs.get_string("mobile-server-status"), "listening");
    prefs.set_int("mobile-port", 47822);
    prefs.set_string("mobile-bind", "lan");
    assertDeepEqual(server.starts, [
      ["loopback", 47821],
      ["loopback", 47822],
      ["lan", 47822],
    ]);
    server.status = "port-in-use";
    prefs.set_int("mobile-port", 47823);
    assertEqual(server.port, null);
    assertEqual(prefs.get_string("mobile-server-status"), "port-in-use");
    prefs.set_boolean("mobile-server-enabled", false);
    assertEqual(prefs.get_string("mobile-server-status"), "stopped");
  });

  await test("pairing updates and expiry clear the handoff without restarting the listener", async (controller, server) => {
    prefs.set_boolean("mobile-server-enabled", true);
    const expired = createCredential(credentialCrypto);
    handoff.write({ code: expired, expiresAt: Date.now() - 50, address: "http://192.0.2.7:47821" });
    controller.start();
    assertEqual(handoff.read().code.length, 0);
    const fresh = createCredential(credentialCrypto);
    handoff.write({ code: fresh, expiresAt: Date.now() + 5000, address: "http://192.0.2.7:47821" });
    assert(controller.consumePairingCode(fresh), "expected the observed code to be consumable");
    assertEqual(handoff.read().code.length, 0);
    const expiresSoon = createCredential(credentialCrypto);
    handoff.write({
      code: expiresSoon,
      expiresAt: Date.now() + 40,
      address: "http://192.0.2.7:47821",
    });
    await sleep(100);
    assertEqual(handoff.read().code.length, 0);
    assertEqual(handoff.read().expiresAt, 0);
    assertEqual(handoff.read().address, "");
    assertEqual(server.starts.length, 1);
  });

  await test("destroy closes the listener and disconnects configuration and pairing watchers", (controller, server) => {
    prefs.set_boolean("mobile-server-enabled", true);
    controller.start();
    handoff.write({
      code: createCredential(credentialCrypto),
      expiresAt: Date.now() + 5000,
      address: "http://192.0.2.7:47821",
    });
    controller.destroy();
    assertEqual(server.port, null);
    assertEqual(handoff.read().code.length, 0);
    assertEqual(prefs.get_string("mobile-server-status"), "stopped");
    prefs.set_int("mobile-port", 47825);
    assertEqual(server.starts.length, 1);
  });

  return results;
}
