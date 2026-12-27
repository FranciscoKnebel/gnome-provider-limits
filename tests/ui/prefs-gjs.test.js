import Gio from "gi://Gio";
import GLib from "gi://GLib";

import { SCHEMA_ID } from "../../dist/constants.js";
import { MonitorStore } from "../../dist/helpers/monitor-store.js";
import { defaultValuesFor } from "../../dist/readers/fields.js";
import { assertDeepEqual, assertEqual, assertNotNull } from "../helpers/assert.js";
import { MockSettings } from "../mocks/mock-settings.js";

const PROVIDER_DISPLAY_NAMES = {
  codex: "Codex Pro",
  claude: "Claude Max",
  opencode: "OpenCode Go",
  grok: "SuperGrok",
  cursor: "Cursor Pro",
  google: "Google AI Ultra",
};

function findAllWidgets(widget, predicate, acc = []) {
  if (predicate(widget)) acc.push(widget);

  let child = widget.get_first_child?.() ?? null;
  while (child) {
    findAllWidgets(child, predicate, acc);
    child = child.get_next_sibling();
  }

  return acc;
}

function skipResult(reason) {
  return [
    { name: "preferences page binds the status bar position setting", skipped: true, reason },
  ];
}

function messageOf(e) {
  return e instanceof Error ? (e.message ?? String(e)) : String(e);
}

function rowOptions(provider, displayName, shortDisplayName) {
  return {
    monitor: { id: provider, provider, displayName, shortDisplayName },
  };
}

function findWidget(widget, predicate) {
  if (predicate(widget)) return widget;

  let child = widget.get_first_child?.() ?? null;
  while (child) {
    const found = findWidget(child, predicate);
    if (found) return found;
    child = child.get_next_sibling();
  }

  return null;
}

function dropOn(row, Gtk, source) {
  const controllers = row.observe_controllers();
  for (let i = 0; i < controllers.get_n_items(); i++) {
    const controller = controllers.get_item(i);
    if (controller instanceof Gtk.DropTarget) return controller.emit("drop", source, 0, 0);
  }
  throw new Error("Missing drop target");
}

function testMonitorMoves(Gtk, MonitorsPage, MonitorExpanderRow) {
  const path = GLib.filename_from_uri(
    GLib.Uri.resolve_relative(import.meta.url, "../../src", GLib.UriFlags.NONE),
  )[0];
  const schemas = Gio.SettingsSchemaSource.new_from_directory(`${path}/schemas`, null, false);
  const settings = new Gio.Settings({ settings_schema: schemas.lookup(SCHEMA_ID, false) });
  settings.set_strv("monitor-order", []);
  const store = new MonitorStore(settings, path);
  const first = store.add("codex");
  const second = store.add("codex");
  const third = store.add("codex");
  store.settingsFor(first).set_string("display-name", "First");
  store.settingsFor(second).set_string("display-name", "Second");
  store.settingsFor(third).set_string("display-name", "Third");
  store.settingsFor(second).set_boolean("enabled", false);
  store.settingsFor(third).set_string("visibility", "panel-only");
  store.settingsFor(third).set_boolean("mobile-visible", false);
  const raw = [first, first, "bad/id", second, "overview", third];
  settings.set_strv("monitor-order", raw);
  const changes = [];
  const signal = settings.connect("changed::monitor-order", () =>
    changes.push(settings.get_strv("monitor-order")),
  );
  const page = new MonitorsPage(settings, store, "en");
  const rows = () => findAllWidgets(page, (widget) => widget instanceof MonitorExpanderRow);
  try {
    assertDeepEqual(
      rows().map((row) => row.title),
      ["First", "Second", "Third"],
    );
    assertDeepEqual(settings.get_strv("monitor-order"), raw, "rendering must not write settings");
    const down = findWidget(rows()[0], (widget) => widget.tooltip_text === "Move monitor down");
    down.emit("clicked");
    assertDeepEqual(changes, [[second, first, third]], "one normalized arrow move");
    assertDeepEqual(
      rows().map((row) => row.title),
      ["Second", "First", "Third"],
    );

    const external = [second, "overview", first, third, second];
    settings.set_strv("monitor-order", external);
    assertDeepEqual(settings.get_strv("monitor-order"), external, "a list rebuild is read-only");
    changes.length = 0;
    assertEqual(dropOn(rows()[0], Gtk, "missing"), false);
    assertEqual(dropOn(rows()[0], Gtk, second), false);
    assertEqual(dropOn(rows()[0], Gtk, third), true);
    assertDeepEqual(changes, [[third, second, first]], "one normalized drop");
    assertDeepEqual(
      rows().map((row) => row.title),
      ["Third", "Second", "First"],
    );
    assertEqual(store.get(second).enabled, false);
    assertEqual(store.get(third).visibility, "panel-only");
    assertEqual(store.get(third).mobileVisible, false);

    const fields = store.settingsFor(first);
    const selected = ["used_percent_primary", "unknown", "reset_at_primary"];
    fields.set_strv("status-fields", selected);
    fields.set_strv("panel-fields", selected);
    const status = findWidget(rows()[2], (widget) => widget.title === "Status bar fields");
    findWidget(status, (widget) => widget.tooltip_text === "Move field down").emit("clicked");
    assertDeepEqual(fields.get_strv("status-fields"), [
      "unknown",
      "reset_at_primary",
      "used_percent_primary",
    ]);
    const panel = findWidget(rows()[2], (widget) => widget.title === "Panel fields");
    const target = findWidget(panel, (widget) => widget.title === "Used % (primary)");
    assertEqual(dropOn(target, Gtk, "reset_at_primary"), true);
    assertDeepEqual(fields.get_strv("panel-fields"), [
      "reset_at_primary",
      "used_percent_primary",
      "unknown",
    ]);
    assertDeepEqual(changes, [[third, second, first]], "Field moves leave Monitor order alone");
  } finally {
    settings.disconnect(signal);
    page.cleanup();
    settings.reset("monitor-order");
  }
}

export async function run() {
  const results = [];
  GLib.setenv("GSETTINGS_BACKEND", "memory", true);

  // Test 0: the scroll helper supports legacy ScrollViews without set_child.
  try {
    const scrollUrl = GLib.Uri.resolve_relative(
      import.meta.url,
      "../../dist/helpers/scroll.js",
      GLib.UriFlags.NONE,
    );
    const { setScrollViewChild } = await import(scrollUrl);
    const actor = {};

    const legacyCalls = [];
    const legacyScrollView = { add_actor: (child) => legacyCalls.push(["add_actor", child]) };
    setScrollViewChild(legacyScrollView, actor);
    assertEqual(legacyCalls.length, 1, "legacy ScrollView receives one child");
    assertEqual(legacyCalls[0][0], "add_actor", "legacy ScrollView uses add_actor");
    assertEqual(legacyCalls[0][1], actor, "the original actor is added");

    const modernCalls = [];
    const modernScrollView = { set_child: (child) => modernCalls.push(child) };
    setScrollViewChild(modernScrollView, actor);
    assertEqual(modernCalls.length, 1, "modern ScrollView receives one child");
    assertEqual(modernCalls[0], actor, "the original actor becomes the child");
    results.push({
      name: "setScrollViewChild supports legacy and modern ScrollView",
      passed: true,
    });
  } catch (e) {
    results.push({
      name: "setScrollViewChild supports legacy and modern ScrollView",
      passed: false,
      error: messageOf(e),
    });
  }

  let Gtk;
  let Adw;
  try {
    Gtk = (await import("gi://Gtk?version=4.0")).default;
    Adw = (await import("gi://Adw?version=1")).default;
  } catch (e) {
    return [...results, ...skipResult(`Gtk/Adw typelibs unavailable: ${messageOf(e)}`)];
  }

  if (!Gtk.init_check()) {
    return [...results, ...skipResult("Gtk.init_check() failed (no display available)")];
  }
  Adw.init();

  const mainPageUrl = GLib.Uri.resolve_relative(
    import.meta.url,
    "../../dist/ui/prefs/main-page.js",
    GLib.UriFlags.NONE,
  );
  const monitorPageUrl = GLib.Uri.resolve_relative(
    import.meta.url,
    "../../dist/ui/prefs/monitor-page.js",
    GLib.UriFlags.NONE,
  );
  const { ProviderLimitsPreferencesPage } = await import(mainPageUrl);
  const { MonitorExpanderRow, MonitorsPage } = await import(monitorPageUrl);
  const gettextUrl = GLib.Uri.resolve_relative(
    import.meta.url,
    "../../dist/helpers/gettext.js",
    GLib.UriFlags.NONE,
  );
  const { configureTranslations } = await import(gettextUrl);
  await configureTranslations("/nonexistent-locale-path", "en");

  const moves = "Monitor arrows and drops persist one normalized move each";
  try {
    testMonitorMoves(Gtk, MonitorsPage, MonitorExpanderRow);
    results.push({ name: moves, passed: true });
  } catch (error) {
    results.push({ name: moves, passed: false, error: String(error) });
  }

  // Test 1: ProviderLimitsPreferencesPage can be constructed
  try {
    const settings = new MockSettings({
      "monitor-order": [],
      "refresh-short-interval-seconds": 10,
      "refresh-long-interval-seconds": 120,
      "refresh-stable-reads-threshold": 3,
      language: "",
      "status-bar-position": "left",
    });
    const page = new ProviderLimitsPreferencesPage(settings, [{ code: "en", name: "English" }]);
    assertNotNull(page, "page should be created");
    const positionRow = findWidget(
      page,
      (widget) => widget instanceof Adw.ComboRow && widget.title === "Status bar position",
    );
    assertNotNull(positionRow, "status bar position row should exist");
    assertEqual(positionRow.selected, 0, "left should be selected from settings");
    positionRow.selected = 1;
    assertEqual(
      settings.get_string("status-bar-position"),
      "right",
      "selection should update settings",
    );
    settings.set_string("status-bar-position", "left");
    assertEqual(positionRow.selected, 0, "selection should follow external setting changes");
    results.push({ name: "Status bar position preference binds to settings", passed: true });
  } catch (e) {
    results.push({
      name: "Status bar position preference binds to settings",
      passed: false,
      error: String(e),
    });
  }

  // Test 2: MonitorExpanderRow can be constructed for each provider with the configured title
  for (const provider of Object.keys(PROVIDER_DISPLAY_NAMES)) {
    const name = `MonitorExpanderRow is constructable for ${provider}`;
    try {
      const displayName = PROVIDER_DISPLAY_NAMES[provider];
      const settings = new MockSettings({
        [`enabled`]: true,
        [`display-name`]: displayName,
        [`display-name-short`]: provider,
        [`cli-path`]: "",
        [`status-fields`]: [],
        [`panel-fields`]: [],
        language: "en",
      });
      const row = new MonitorExpanderRow(settings, rowOptions(provider, displayName, provider));
      assertNotNull(row, "MonitorExpanderRow should be created");
      assertEqual(row.title, displayName, "row title should match the display name setting");
      results.push({ name, passed: true });
    } catch (e) {
      results.push({ name, passed: false, error: String(e) });
    }
  }

  // Test 3: Settings bindings propagate to the row title
  try {
    const settings = new MockSettings({
      enabled: true,
      "display-name": "Codex",
      "display-name-short": "CX",
      "cli-path": "",
      "status-fields": ["used_percent_primary"],
      "panel-fields": [],
      language: "",
    });

    const row = new MonitorExpanderRow(settings, rowOptions("codex", "Codex", "CX"));
    assertNotNull(row, "row should exist");

    let titleChanged = false;
    row.connect("notify::title", () => {
      titleChanged = true;
    });

    settings.set_string("display-name", "New Name");

    assertEqual(row.title, "New Name", "title should follow the display name setting");
    assertEqual(titleChanged, true, "changing the setting should notify the title");
    results.push({ name: "Settings binding triggers title change", passed: true });
  } catch (e) {
    results.push({
      name: "Settings binding triggers title change",
      passed: false,
      error: String(e),
    });
  }

  for (const provider of ["grok", "cursor"]) {
    const name = provider + " usage source keeps custom field selections and follows settings";
    try {
      const defaults = defaultValuesFor(provider);
      const settings = new MockSettings({
        "usage-mode": "manual",
        "status-fields": defaults.statusFields,
        "panel-fields": ["plan_type"],
      });
      const row = new MonitorExpanderRow(settings, rowOptions(provider, provider, provider));
      const combo = findWidget(
        row,
        (widget) => widget instanceof Adw.ComboRow && widget.get_model()?.get_n_items() === 4,
      );
      const toggle = findWidget(
        row,
        (w) => w instanceof Gtk.Switch && w.tooltip_text === "Enable monitor",
      );
      assertNotNull(toggle, "independent Monitor switch");
      settings.set_boolean("enabled", false);
      row.expanded = true;
      assertEqual(row.expanded, true);
      assertEqual(toggle.active, false);
      assertNotNull(combo, "usage source");
      assertEqual(combo.selected, 0);
      combo.selected = 1;
      assertEqual(settings.get_string("usage-mode"), "sdk");
      assertDeepEqual(settings.get_strv("status-fields"), ["total_tokens"]);
      assertDeepEqual(settings.get_strv("panel-fields"), ["plan_type"]);
      combo.selected = 2;
      assertEqual(settings.get_string("usage-mode"), "enterprise");
      assertDeepEqual(settings.get_strv("status-fields"), [
        "used_percent_credits",
        "spend_limit_used",
      ]);
      settings.set_string("usage-mode", "export");
      assertEqual(combo.selected, 3);
      const click = (label) =>
        findWidget(row, (w) => w instanceof Gtk.Button && w.label === label).emit("clicked");
      const entry = (title) =>
        findWidget(row, (w) => w instanceof Adw.EntryRow && w.title === title);
      click("Set up");
      assertEqual(entry("CSV or JSON file").visible, true);
      assertEqual(entry("API key").visible, false);
      entry("CSV or JSON file").text = "/tmp/disallowed.txt";
      click("Save setup");
      assertEqual(settings.get_string("collector-export"), "");
      entry("CSV or JSON file").text = "/tmp/example.csv";
      click("Save setup");
      assertEqual(settings.get_string("collector-export"), "/tmp/example.csv");
      assertEqual(entry("State directory").visible, false);
      combo.selected = 1;
      click("Set up");
      assertEqual(entry("Agent ID").visible, true);
      assertEqual(entry("API key") instanceof Adw.PasswordEntryRow, true);
      entry("API key").text = "synthetic";
      combo.selected = 2;
      click("Set up");
      assertEqual(entry("API key").text, "");
      assertEqual(entry("Team member email").visible, true);
      click("Cancel");
      combo.selected = 3;
      click("Remove setup");
      assertEqual(settings.get_string("collector-export"), "");
      assertEqual(entry("State directory").visible, true);
      assertEqual(settings.get_boolean("enabled"), false);
      toggle.active = true;
      assertEqual(settings.get_boolean("enabled"), true);
      row.cleanup();
      results.push({ name, passed: true });
    } catch (e) {
      results.push({ name, passed: false, error: String(e) + " " + e.stack });
    }
  }

  // Test 3b: Visibility combo reflects and writes the monitor setting
  try {
    const settings = new MockSettings({ visibility: "panel-only" });
    const row = new MonitorExpanderRow(settings, rowOptions("codex", "Codex", "CX"));
    const combo = findWidget(row, (widget) => widget instanceof Adw.ComboRow);
    assertNotNull(combo, "visibility combo should exist");
    assertEqual(combo.selected, 1, "panel-only should be selected from settings");

    combo.selected = 0;
    assertEqual(settings.get_string("visibility"), "both", "selection should update settings");
    settings.set_string("visibility", "panel-only");
    assertEqual(combo.selected, 1, "selection should follow external setting changes");
    results.push({ name: "Visibility combo binds to monitor settings", passed: true });
  } catch (e) {
    results.push({
      name: "Visibility combo binds to monitor settings",
      passed: false,
      error: String(e),
    });
  }

  // Test 4: MockSettings.set_strv emits changed:: signal
  try {
    const settings = new MockSettings({
      "status-fields": ["used_percent_primary"],
    });

    let signalFired = false;
    settings.connect("changed::status-fields", () => {
      signalFired = true;
    });

    settings.set_strv("status-fields", ["used_percent_primary", "reset_at_primary"]);
    assertEqual(signalFired, true, "signal should fire on set_strv");
    assertEqual(settings.get_strv("status-fields").length, 2, "should have 2 fields");
    results.push({ name: "MockSettings.set_strv emits signal", passed: true });
  } catch (e) {
    results.push({ name: "MockSettings.set_strv emits signal", passed: false, error: String(e) });
  }

  // Test 5: Field Matrix toggles visibility; ordering lives in separate lists
  try {
    const settings = new MockSettings({
      enabled: true,
      "display-name": "Codex",
      "display-name-short": "CX",
      "cli-path": "",
      "status-fields": ["used_percent_primary", "reset_at_primary"],
      "panel-fields": [],
      language: "en",
    });
    const row = new MonitorExpanderRow(settings, rowOptions("codex", "Codex", "CX"));
    const titled = findAllWidgets(
      row,
      (w) => w instanceof Adw.ActionRow && w.title === "Used % (primary)",
    );
    const matrixRow = titled.find((candidate) =>
      findWidget(candidate, (w) => w instanceof Gtk.ToggleButton && w.label === "Panel"),
    );
    assertNotNull(matrixRow, "matrix row should exist for the field");

    const panelToggle = findWidget(
      matrixRow,
      (w) => w instanceof Gtk.ToggleButton && w.label === "Panel",
    );
    panelToggle.active = true;
    assertEqual(
      settings.get_strv("panel-fields").includes("used_percent_primary"),
      true,
      "toggling Panel should add the field to panel fields",
    );

    const orderRows = findAllWidgets(
      row,
      (w) => w instanceof Adw.ActionRow && w.title === "Used % (primary)" && w !== matrixRow,
    );
    assertEqual(orderRows.length >= 1, true, "a separate order row should exist");
    const downButtons = findAllWidgets(
      orderRows[0],
      (w) => w instanceof Gtk.Button && w.icon_name === "go-down-symbolic",
    );
    assertEqual(downButtons.length, 1, "order row should have a down button");
    downButtons[0].emit("clicked");
    assertEqual(
      JSON.stringify(settings.get_strv("status-fields")),
      JSON.stringify(["reset_at_primary", "used_percent_primary"]),
      "order list down button should reorder status fields",
    );
    results.push({
      name: "Field Matrix toggles visibility and separate lists reorder",
      passed: true,
    });
  } catch (e) {
    results.push({
      name: "Field Matrix toggles visibility and separate lists reorder",
      passed: false,
      error: String(e),
    });
  }

  return results;
}
