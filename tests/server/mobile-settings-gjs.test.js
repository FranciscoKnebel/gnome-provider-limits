import Gio from "gi://Gio";
import GLib from "gi://GLib";

import { MonitorStore } from "../../dist/helpers/monitor-store.js";
import { isCredential } from "../../dist/server/credentials.js";
import { DeviceStore } from "../../dist/server/device-store.js";
import { credentialCrypto } from "../../dist/server/gjs-credentials.js";
import { DEVICE_SCHEMA_ID, GSettingsDevices } from "../../dist/server/gsettings-devices.js";
import { ensureServerId, GSettingsPairingHandoff } from "../../dist/server/mobile-settings.js";
import { PAIRING_TTL_MS, PairingCode, createPairingHandoff } from "../../dist/server/pairing.js";
import { assert, assertDeepEqual, assertEqual } from "../helpers/assert.js";
import { memorySettings, ROOT } from "./memory-settings.js";

const NOW = 1700000000000;

export function run() {
  const results = [];
  const test = (name, body) => {
    try {
      body();
      results.push({ name, passed: true });
    } catch (error) {
      results.push({ name, passed: false, error: String(error) });
    }
  };

  const {
    source,
    schema: settingsSchema,
    createSettings,
  } = memorySettings(Gio.SettingsSchemaSource.get_default());
  const settings = createSettings();

  test("Mobile schema compiles with the listener off and the port and bind defaults", () => {
    for (const key of settingsSchema.list_keys()) settings.reset(key);
    assertEqual(settings.get_boolean("mobile-server-enabled"), false);
    assertEqual(settings.get_string("mobile-bind"), "loopback");
    assertEqual(settings.get_int("mobile-port"), 47821);
    assertEqual(ensureServerId(settings), null);
    assertEqual(settings.get_string("mobile-server-id"), "");
    assertDeepEqual(settings.get_strv("mobile-device-order"), []);
    settings.set_boolean("mobile-server-enabled", true);
    const id = ensureServerId(settings);
    assert(GLib.uuid_string_is_valid(id), "expected a server UUID");
    settings.set_boolean("mobile-server-enabled", false);
    settings.set_boolean("mobile-server-enabled", true);
    assertEqual(ensureServerId(createSettings()), id, "server identity should survive disable");
  });

  test("a second settings instance sees coherent pairing writes and clearing", () => {
    const prefs = new GSettingsPairingHandoff(createSettings());
    const shell = new GSettingsPairingHandoff(settings);
    const pairing = new PairingCode(shell, credentialCrypto);
    settings.set_boolean("mobile-server-enabled", false);
    const address = "http://192.0.2.10:47821";
    const handoff = createPairingHandoff(credentialCrypto, address, NOW);
    assert(!prefs.write(handoff));
    settings.set_boolean("mobile-server-enabled", true);
    assert(prefs.write(handoff));
    assert(isCredential(handoff.code), "expected a canonical random code");
    assertEqual(pairing.reload(NOW), NOW + PAIRING_TTL_MS);
    assertEqual(shell.read().address, address);
    assert(pairing.consume(handoff.code, NOW), "expected the handoff to be consumed once");
    assertEqual(prefs.read().code.length, 0);
    assertEqual(prefs.read().expiresAt, 0);
    assertEqual(prefs.read().address, "");
  });

  test("a rejected pairing expiry reverts the pending code before publication", () => {
    settings.set_boolean("mobile-server-enabled", true);
    const prefs = new GSettingsPairingHandoff(createSettings());
    const shell = new GSettingsPairingHandoff(settings);
    const handoff = createPairingHandoff(credentialCrypto, "http://192.0.2.10:47821", NOW);
    const previous = shell.read();
    const original = Gio.Settings.prototype.set_int64;
    let pending;
    try {
      Gio.Settings.prototype.set_int64 = function (key) {
        assertEqual(key, "mobile-pairing-expires-at");
        assert(this.get_has_unapplied());
        pending = this;
        return false;
      };
      assert(!prefs.write(handoff));
      assert(pending && !pending.get_has_unapplied());
      assert(shell.read().code === previous.code);
    } finally {
      Gio.Settings.prototype.set_int64 = original;
    }
  });

  test("device metadata persists without a plaintext token and revocation takes effect", () => {
    const persistence = new GSettingsDevices(settings, `${ROOT}/src`);
    const shell = new DeviceStore(persistence, credentialCrypto, () => GLib.uuid_string_random());
    const prefs = new DeviceStore(
      new GSettingsDevices(createSettings(), `${ROOT}/src`),
      credentialCrypto,
      () => GLib.uuid_string_random(),
    );
    const issued = shell.register(
      { deviceName: "Example phone", platform: "android", appVersion: "1.0.0" },
      NOW,
    );
    assert(typeof issued === "object", "expected device registration to succeed");
    try {
      const schema = source.lookup(DEVICE_SCHEMA_ID, false);
      const record = new Gio.Settings({
        settings_schema: schema,
        path: `/org/gnome/shell/extensions/gnome-provider-limits/mobile-devices/${issued.id}/`,
      });
      assert(
        record.get_string("token-hash") === credentialCrypto.sha256(issued.token),
        "expected only the digest in the device record",
      );
      assertDeepEqual(schema.list_keys().toSorted(), [
        "app-version",
        "created-at",
        "last-seen-at",
        "name",
        "platform",
        "token-hash",
      ]);
      assertEqual(prefs.list()[0].deviceName, "Example phone");
      assertEqual(shell.authenticate(issued.token, NOW), issued.id);
      shell.authenticate(issued.token, NOW + 3000);
      assertEqual(record.get_int64("last-seen-at"), NOW);
      assert(prefs.revoke(issued.id), "expected revocation to succeed");
      assertEqual(shell.authenticate(issued.token, NOW), null);
      assertEqual(record.get_string("token-hash").length, 0);
    } finally {
      shell.revokeAll();
    }
  });

  test("a failed order write rolls back the new device and preserves the previous pairing", () => {
    const owner = new GSettingsDevices(settings, `${ROOT}/src`);
    const identity = { deviceName: "Phone", platform: "android", appVersion: "1" };
    const shell = new DeviceStore(owner, credentialCrypto, () => GLib.uuid_string_random());
    const first = shell.register(identity, NOW);
    assert(typeof first === "object");
    const id = GLib.uuid_string_random();
    let attempted = false;
    const failingOrder = {
      get_strv: (key) => settings.get_strv(key),
      set_strv(key, ids) {
        assertEqual(key, "mobile-device-order");
        assertDeepEqual(ids, [first.id, id]);
        assert(owner.read(id) !== null);
        attempted = true;
        return false;
      },
    };
    const storage = new GSettingsDevices(failingOrder, `${ROOT}/src`);
    const failing = new DeviceStore(storage, credentialCrypto, () => id);
    try {
      assert(failing.register(identity, NOW) === "internal_error");
      assert(attempted);
      assert(owner.read(id) === null);
      assertDeepEqual(owner.ids(), [first.id]);
      assertEqual(shell.authenticate(first.token, NOW), first.id);
      const retry = new DeviceStore(owner, credentialCrypto, () => id);
      assert(typeof retry.register(identity, NOW) === "object");
      assertDeepEqual(owner.ids(), [first.id, id]);
    } finally {
      shell.revokeAll();
      settings.reset("mobile-device-order");
    }
  });

  test("revocation overlapping order publication preserves the new pairing and all eight slots", () => {
    const owner = new GSettingsDevices(settings, `${ROOT}/src`);
    const second = createSettings();
    const prefs = new GSettingsDevices(second, `${ROOT}/src`);
    const shell = new DeviceStore(owner, credentialCrypto, () => GLib.uuid_string_random());
    const register = () =>
      shell.register({ deviceName: "Phone", platform: "android", appVersion: "1" }, NOW);
    const first = register();
    assert(typeof first === "object");
    const stale = GLib.uuid_string_random();
    settings.set_strv("mobile-device-order", [first.id, "invalid-id", stale, first.id]);
    const stop = owner.maintainOrder();
    try {
      assertDeepEqual(second.get_strv("mobile-device-order"), [first.id]);
      const pending = second.get_strv("mobile-device-order");
      const next = register();
      assert(typeof next === "object");
      assert(prefs.remove(pending));
      assertEqual(shell.authenticate(first.token, NOW), null);
      assertEqual(shell.authenticate(next.token, NOW), next.id);
      assertDeepEqual(second.get_strv("mobile-device-order"), [next.id]);
      for (let n = 1; n < 8; n++) assert(typeof register() === "object");
      assertEqual(register(), "too_many_devices");
      assert(prefs.remove([next.id]));
      assert(typeof register() === "object");
      assertEqual(owner.ids().length, 8);
    } finally {
      shell.revokeAll();
      stop();
    }
  });

  test("Monitor Store defaults Mobile Visibility to true and preserves explicit changes", () => {
    settings.set_strv("monitor-order", []);
    const store = new MonitorStore(settings, `${ROOT}/src`);
    const id = store.add("codex");
    try {
      assertEqual(store.get(id).mobileVisible, true);
      const monitor = store.settingsFor(id);
      monitor.reset("mobile-visible");
      assertEqual(store.get(id).mobileVisible, true);
      monitor.set_boolean("mobile-visible", false);
      assertEqual(store.get(id).mobileVisible, false);
    } finally {
      store.remove(id);
      store.destroy();
    }
  });

  settings.reset("mobile-server-enabled");
  settings.reset("mobile-server-id");
  return results;
}
