import GLib from "gi://GLib";

import { MonitorStore } from "../../dist/helpers/monitor-store.js";
import { PROVIDER_FIELDS } from "../../dist/readers/fields.js";
import { createCredential, isCredential } from "../../dist/server/credentials.js";
import { credentialCrypto } from "../../dist/server/gjs-credentials.js";
import { assert, assertDeepEqual, assertEqual } from "../helpers/assert.js";
import { remoteFixture } from "../server/remote-fixture.js";

const ROOT = GLib.path_get_dirname(
  GLib.path_get_dirname(GLib.path_get_dirname(GLib.filename_from_uri(import.meta.url)[0])),
);
const LAN = "192.0.2.8";
const VPN = "100.64.0.2";
const DEVICE = { deviceName: "Example phone", platform: "android", appVersion: "1.0.0" };

function find(widget, predicate) {
  if (predicate(widget)) return widget;
  for (let child = widget.get_first_child(); child; child = child.get_next_sibling()) {
    const match = find(child, predicate);
    if (match) return match;
  }
  return null;
}

function widgetNamed(root, type, text) {
  const widget = find(
    root,
    (child) => child instanceof type && (child.title ?? child.label) === text,
  );
  assert(widget, `expected widget ${text}`);
  return widget;
}

function wait(milliseconds) {
  return new Promise((resolve) => {
    GLib.timeout_add(GLib.PRIORITY_DEFAULT, milliseconds, () => {
      resolve();
      return GLib.SOURCE_REMOVE;
    });
  });
}

export async function run() {
  let Gtk;
  let Adw;
  try {
    Gtk = (await import("gi://Gtk?version=4.0")).default;
    Adw = (await import("gi://Adw?version=1")).default;
  } catch {
    return [{ name: "Mobile preferences", skipped: true, reason: "Gtk4 or Adw unavailable" }];
  }
  if (!Gtk.init_check()) {
    return [{ name: "Mobile preferences", skipped: true, reason: "no display" }];
  }
  Adw.init();
  const { MobilePage } = await import("../../dist/ui/prefs/mobile-page.js");
  const extensionPath = `${ROOT}/src`;
  const results = [];

  const test = async (name, body, discover = async () => [LAN, VPN], initialLan = false) => {
    let store;
    let fixture;
    let window;
    let page;
    try {
      fixture = remoteFixture((now) => ({
        monitors: new Map((store?.list() ?? []).map((monitor) => [monitor.id, monitor])),
        results: new Map(),
        lastRefreshAt: null,
        serverTime: now,
        fieldDefs: PROVIDER_FIELDS,
        locale: "en-US",
        t: (text) => text,
      }));
      fixture.prefs.set_boolean("mobile-server-enabled", false);
      fixture.prefs.set_string("mobile-bind", initialLan ? "lan" : "loopback");
      fixture.prefs.reset("mobile-port");
      fixture.prefs.set_strv("monitor-order", []);
      store = new MonitorStore(fixture.prefs, extensionPath);
      const id = store.add("codex");
      page = new MobilePage(fixture.prefs, extensionPath, discover);
      window = new Adw.PreferencesWindow();
      window.add(page);
      await body({ ...fixture, store, id, page });
      results.push({ name, passed: true });
    } catch (error) {
      results.push({ name, passed: false, error: String(error) });
    } finally {
      page?.cleanup();
      window?.destroy();
      for (const monitor of store?.list() ?? []) store.remove(monitor.id);
      store?.destroy();
      fixture?.prefs.reset("mobile-bind");
      fixture?.prefs.reset("mobile-port");
      fixture?.close();
    }
  };

  await test("Mobile preferences control the listener and pair from the selected address", async ({
    prefs,
    http,
    handoff,
    page,
    id,
    store,
  }) => {
    assertEqual(page.name, "mobile");
    const enabled = widgetNamed(page, Adw.SwitchRow, "Enable Mobile server");
    const status = widgetNamed(page, Adw.ActionRow, "Server status");
    const generate = widgetNamed(page, Gtk.Button, "Generate pairing QR");
    assertEqual(enabled.active, false);
    assertEqual(widgetNamed(page, Adw.ComboRow, "Network scope").selected, 0);
    for (const text of [
      "Monitor usage",
      "unencrypted HTTP",
      "all IPv4 interfaces",
      "trusted LAN",
      "VPN",
      "QR URL",
      "The Remote API never shares Provider credentials with phones.",
    ])
      assert(enabled.subtitle.includes(text), "expected exposure warning");
    widgetNamed(page, Adw.PreferencesGroup, "Monitors shared with all paired devices");
    assertEqual(generate.sensitive, false);
    assertEqual(status.subtitle, "Stopped");
    const hiddenId = store.add("claude");
    const hidden = widgetNamed(page, Adw.SwitchRow, "Claude");
    assertEqual(hidden.active, true);
    hidden.active = false;
    assertEqual(store.get(hiddenId).mobileVisible, false);
    enabled.active = true;
    assertEqual(prefs.get_boolean("mobile-server-enabled"), true);
    assertEqual(status.subtitle, "Listening at http://127.0.0.1:47821");

    widgetNamed(page, Adw.ComboRow, "Network scope").selected = 1;
    await wait(10);
    const selection = widgetNamed(page, Adw.ComboRow, "Pairing address");
    assertEqual(selection.model.get_n_items(), 2);
    selection.selected = 1;
    const port = widgetNamed(page, Adw.SpinRow, "Port");
    port.adjustment.value = 48123;
    assertEqual(prefs.get_int("mobile-port"), 48123);
    assertEqual(status.subtitle, `Listening at http://${VPN}:48123`);

    generate.emit("clicked");
    const first = handoff.read();
    assert(isCredential(first.code), "expected a short-lived QR code");
    assertEqual(first.address, `http://${VPN}:48123`);
    assert(first.expiresAt - Date.now() > 119_000, "expected a two-minute expiry");
    assert(
      find(page, (widget) => widget instanceof Gtk.DrawingArea),
      "expected a Cairo drawing area",
    );
    widgetNamed(page, Gtk.Button, "Regenerate").emit("clicked");
    const regenerated = handoff.read();
    assert(regenerated.code !== first.code, "regeneration must replace the code");
    widgetNamed(page, Gtk.Button, "Cancel").emit("clicked");
    assertEqual(handoff.read().code.length, 0);
    assert(
      !find(page, (widget) => widget instanceof Gtk.DrawingArea),
      "expected the QR to disappear",
    );

    generate.emit("clicked");
    const paired = await http({
      method: "POST",
      path: "/api/v1/pair",
      body: JSON.stringify({ ...DEVICE, code: handoff.read().code }),
    });
    assertEqual(paired.status, 200);
    assertEqual(handoff.read().code.length, 0);
    assert(
      !find(page, (widget) => widget instanceof Gtk.DrawingArea),
      "expected pairing to clear the QR",
    );
    const deviceRow = widgetNamed(page, Adw.ActionRow, DEVICE.deviceName);
    assert(deviceRow.subtitle.includes("Never connected"), "expected an initial last-seen state");
    const headers = { Authorization: `Bearer ${paired.body.deviceToken}` };
    const firstUsage = await http({ headers, path: "/api/v1/usage" });
    assertEqual(firstUsage.status, 200);
    assertDeepEqual(
      firstUsage.body.monitors.map((monitor) => monitor.id),
      [id],
    );
    const monitors = { headers, path: "/api/v1/monitors" };
    const initial = await http(monitors);
    assertEqual(initial.status, 200);
    assertDeepEqual(
      initial.body.monitors.map((monitor) => monitor.id),
      [id],
    );
    assert(!deviceRow.subtitle.includes("Never connected"), "expected last-seen to update");

    const visible = widgetNamed(page, Adw.SwitchRow, "Codex");
    assertEqual(visible.active, true);
    visible.active = false;
    assertEqual(store.get(id).mobileVisible, false);
    assertDeepEqual((await http(monitors)).body.monitors, []);
    assertEqual((await http({ headers, path: `/api/v1/monitors/${id}` })).status, 404);

    widgetNamed(deviceRow, Gtk.Button, "Revoke").emit("clicked");
    assert(
      !find(
        page,
        (widget) => widget instanceof Adw.ActionRow && widget.title === DEVICE.deviceName,
      ),
      "revoked device must disappear",
    );
    assertEqual((await http(monitors)).status, 401);
    prefs.set_string("mobile-server-status", "port-in-use");
    assertEqual(status.subtitle, "This port is already in use. Choose a different port.");
    assert(!generate.sensitive, "a bind error must disable QR generation");
  });

  await test("the eight-device limit and confirmation prevent accidental revoke all", async ({
    prefs,
    devices,
    page,
  }) => {
    prefs.set_boolean("mobile-server-enabled", true);
    for (let index = 1; index <= 8; index++) {
      const result = devices.register({ ...DEVICE, deviceName: `Phone ${index}` }, Date.now());
      assert(typeof result === "object", "expected a paired device");
    }
    assertEqual(widgetNamed(page, Adw.ActionRow, "Device limit").subtitle, "8 of 8 devices paired");
    const generate = widgetNamed(page, Gtk.Button, "Generate pairing QR");
    assertEqual(generate.sensitive, false);
    const revokeAll = widgetNamed(page, Gtk.Button, "Revoke all");
    const confirmation = () =>
      Gtk.Window.list_toplevels().find((candidate) => candidate instanceof Adw.MessageDialog);
    revokeAll.emit("clicked");
    const first = confirmation();
    assert(first, "expected a revoke-all confirmation");
    first.response("cancel");
    assertEqual(devices.list().length, 8);
    revokeAll.emit("clicked");
    const second = confirmation();
    assert(second, "expected a new revoke-all confirmation");
    second.response("revoke");
    assertEqual(devices.list().length, 0);
    assertEqual(generate.sensitive, true);
  });

  await test("an expired QR disappears and its code stays distinguishable from a replay", async ({
    prefs,
    http,
    handoff,
    page,
  }) => {
    prefs.set_boolean("mobile-server-enabled", true);
    const code = createCredential(credentialCrypto);
    handoff.write({ code, address: "http://127.0.0.1:47821", expiresAt: Date.now() + 100 });
    assert(
      find(page, (widget) => widget instanceof Gtk.DrawingArea),
      "expected the active QR",
    );
    await wait(160);
    assertEqual(handoff.read().code.length, 0);
    assert(
      !find(page, (widget) => widget instanceof Gtk.DrawingArea),
      "expected the expired QR to disappear",
    );
    const reply = await http({
      method: "POST",
      path: "/api/v1/pair",
      body: JSON.stringify({ ...DEVICE, code }),
    });
    assertEqual(reply.status, 410);
  });

  let complete;
  let pending;
  await test(
    "cleanup cancels an active address lookup before removing the page",
    async ({ page }) => {
      assert(pending && !pending.is_cancelled(), "expected a discovery request");
      page.cleanup();
      assert(pending.is_cancelled(), "expected address discovery cancellation");
      complete([LAN, VPN]);
      await wait(10);
      const row = widgetNamed(page, Adw.ComboRow, "Pairing address");
      assertEqual(row.model.get_n_items(), 0);
    },
    (cancellable) => {
      pending = cancellable;
      return new Promise((resolve) => {
        complete = resolve;
      });
    },
    true,
  );

  return results;
}
