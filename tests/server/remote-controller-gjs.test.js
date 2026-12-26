import GLib from "gi://GLib";

import { RemoteApiController } from "../../dist/server/controller.js";
import { createCredential } from "../../dist/server/credentials.js";
import { credentialCrypto } from "../../dist/server/gjs-credentials.js";
import { GSettingsDevices } from "../../dist/server/gsettings-devices.js";
import { GSettingsPairingHandoff } from "../../dist/server/mobile-settings.js";
import { assert, assertDeepEqual, assertEqual } from "../helpers/assert.js";
import { wait } from "../helpers/wait.js";
import { memorySettings, ROOT } from "./memory-settings.js";

class StubRemoteApiServer {
  port = null;
  status = "listening";
  starts = [];

  start(bind, port) {
    this.starts.push([bind, port]);
    if (this.status === "listening") this.port = port;
    return this.status;
  }

  stop() {
    this.port = null;
  }
}

export async function run() {
  const { schema, createSettings } = memorySettings();
  const settings = createSettings();
  const prefs = createSettings();
  const handoff = new GSettingsPairingHandoff(prefs);
  function publish(expiresAt) {
    const code = createCredential(credentialCrypto);
    assert(
      handoff.write({ code, expiresAt, address: "http://192.0.2.7:47821" }),
      "expected pairing handoff publication to succeed",
    );
    return code;
  }
  const resets = () => {
    for (const key of schema.list_keys().filter((name) => name.startsWith("mobile-")))
      settings.reset(key);
  };
  const results = [];
  const test = async (name, body) => {
    resets();
    const server = new StubRemoteApiServer();
    const controller = new RemoteApiController(
      settings,
      `${ROOT}/src`,
      { extensionVersion: "test", readSnapshot: () => null },
      () => server,
    );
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

  await test("post-bind initialization failure stops listening and allows a clean restart", (controller, server) => {
    prefs.set_boolean("mobile-server-enabled", true);
    publish(Date.now() + 120000);
    const original = Object.getOwnPropertyDescriptor(GSettingsDevices.prototype, "ids");
    let calls = 0;
    try {
      GSettingsDevices.prototype.ids = () => {
        calls++;
        throw new Error("Device order unavailable");
      };
      controller.start();
      assertEqual(server.starts.length, 1);
      assertEqual(server.port, null);
      assertEqual(prefs.get_string("mobile-server-status"), "bind-failed");
      assertEqual(handoff.read().code.length, 0);
      prefs.set_strv("mobile-device-order", [GLib.uuid_string_random()]);
      assertEqual(calls, 1);
    } finally {
      Object.defineProperty(GSettingsDevices.prototype, "ids", original);
    }
    prefs.set_int("mobile-port", 47822);
    assertEqual(server.port, 47822);
    assertEqual(prefs.get_string("mobile-server-status"), "listening");
  });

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

  await test("failed status publication stops the listener and allows a clean restart", (controller, server) => {
    prefs.set_boolean("mobile-server-enabled", true);
    prefs.set_string("mobile-server-status", "listening");
    publish(Date.now() + 120000);
    const setString = settings.set_string.bind(settings);
    settings.set_string = (key, value) => key !== "mobile-server-status" && setString(key, value);
    try {
      controller.start();
      assertEqual(server.starts.length, 1);
      assertEqual(server.port, null);
      assertEqual(prefs.get_string("mobile-server-status"), "stopped");
      assertEqual(handoff.read().code.length, 0);
      const stale = GLib.uuid_string_random();
      prefs.set_strv("mobile-device-order", [stale]);
      assertDeepEqual(prefs.get_strv("mobile-device-order"), [stale], "order watcher should stop");
    } finally {
      delete settings.set_string;
    }
    prefs.set_int("mobile-port", 47823);
    assertEqual(server.port, 47823);
    assertEqual(prefs.get_string("mobile-server-status"), "listening");
    assertDeepEqual(prefs.get_strv("mobile-device-order"), []);
  });

  await test("pairing updates and expiry clear the handoff without restarting the listener", async (controller, server) => {
    prefs.set_boolean("mobile-server-enabled", true);
    publish(Date.now() - 50);
    controller.start();
    assertEqual(handoff.read().code.length, 0);
    publish(Date.now() + 40);
    await wait(100);
    assertEqual(handoff.read().code.length, 0);
    assertEqual(handoff.read().expiresAt, 0);
    assertEqual(handoff.read().address, "");
    assertEqual(server.starts.length, 1);
  });

  await test("destroy closes the listener and disconnects configuration and pairing watchers", (controller, server) => {
    prefs.set_boolean("mobile-server-enabled", true);
    controller.start();
    publish(Date.now() + 5000);
    controller.destroy();
    assertEqual(server.port, null);
    assertEqual(handoff.read().code.length, 0);
    assertEqual(prefs.get_string("mobile-server-status"), "stopped");
    prefs.set_int("mobile-port", 47825);
    assertEqual(server.starts.length, 1);
    const fresh = publish(Date.now() + 5000);
    assert(handoff.read().code === fresh, "destroyed controller cleared a fresh handoff");
  });

  return results;
}
