import Gio from "gi://Gio";
import GLib from "gi://GLib";

import { SCHEMA_ID } from "../../dist/constants.js";
import { MONITOR_SCHEMA_ID, monitorPath } from "../../dist/helpers/monitor-identity.js";
import { MonitorStore } from "../../dist/helpers/monitor-store.js";
import { assertDeepEqual, assertEqual, assertNotNull, collectResults } from "../helpers/assert.js";
import { findWidget, initGtk } from "./gtk.js";

const extensionPath = GLib.filename_from_uri(
  GLib.Uri.resolve_relative(import.meta.url, "../../src", GLib.UriFlags.NONE),
)[0];

function createSettings(schemaId = SCHEMA_ID, path = null) {
  const schemas = Gio.SettingsSchemaSource.new_from_directory(
    `${extensionPath}/schemas`,
    null,
    false,
  );
  return Gio.Settings.new_full(
    schemas.lookup(schemaId, false),
    Gio.memory_settings_backend_new(),
    path,
  );
}

const PROVIDER_DISPLAY_NAMES = {
  codex: "Codex Pro",
  claude: "Claude Max",
  opencode: "OpenCode Go",
  grok: "SuperGrok",
  cursor: "Cursor Pro",
  google: "A & B",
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

function dropOn(row, Gtk, source) {
  const controllers = row.observe_controllers();
  for (let i = 0; i < controllers.get_n_items(); i++) {
    const controller = controllers.get_item(i);
    if (controller instanceof Gtk.DropTarget) return controller.emit("drop", source, 0, 0);
  }
  throw new Error("Missing drop target");
}

function testMonitorMoves(Gtk, MonitorsPage, MonitorExpanderRow) {
  const settings = createSettings();
  const store = new MonitorStore(settings, extensionPath);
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
    const target = findWidget(panel, (widget) => widget.title === "Used % (5h window)");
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
  }
}

export async function run() {
  const { results, test } = collectResults();
  GLib.setenv("GSETTINGS_BACKEND", "memory", true);
  await test("GJS imports the scroll helper", () => import("../../dist/helpers/scroll.js"));

  const { Gtk, Adw, reason } = await initGtk();
  if (reason) {
    results.push({
      name: "preferences page binds the status bar position setting",
      skipped: true,
      reason,
    });
    return results;
  }

  const { ProviderLimitsPreferencesPage } = await import("../../dist/ui/prefs/main-page.js");
  const { MonitorExpanderRow, MonitorsPage } = await import("../../dist/ui/prefs/monitor-page.js");
  const { configureTranslations } = await import("../../dist/helpers/gettext.js");
  await configureTranslations("/nonexistent-locale-path", "en");

  const testRow = (name, options, body) =>
    test(name, () => {
      const { provider = "codex", displayName = "Codex", shortDisplayName = "CX" } = options;
      const settings = createSettings(MONITOR_SCHEMA_ID, monitorPath(provider));
      settings.set_string("provider", provider);
      settings.set_string("display-name", displayName);
      settings.set_string("display-name-short", shortDisplayName);
      if (options.visibility) settings.set_string("visibility", options.visibility);
      if (options.statusFields) settings.set_strv("status-fields", options.statusFields);
      if (options.panelFields) settings.set_strv("panel-fields", options.panelFields);
      const row = new MonitorExpanderRow(settings, {
        monitor: { id: provider, provider, displayName, shortDisplayName },
      });
      try {
        body(row, settings);
      } finally {
        row.cleanup();
      }
    });

  await test("Monitor arrows and drops persist one normalized move each", () =>
    testMonitorMoves(Gtk, MonitorsPage, MonitorExpanderRow));

  await test("Status bar position preference binds to settings", () => {
    const settings = createSettings();
    settings.set_string("status-bar-position", "left");
    settings.set_int("refresh-short-interval-seconds", 42);
    const page = new ProviderLimitsPreferencesPage(settings, [{ code: "en", name: "English" }]);
    try {
      const interval = findWidget(
        page,
        (widget) => widget instanceof Adw.SpinRow && widget.title === "Short interval",
      );
      assertEqual(interval.adjustment.value, 42);
      interval.adjustment.value = 102;
      assertEqual(settings.get_int("refresh-short-interval-seconds"), 102);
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
    } finally {
      page.cleanup();
    }
  });

  for (const [provider, displayName] of Object.entries(PROVIDER_DISPLAY_NAMES)) {
    await testRow(
      `MonitorExpanderRow is constructable for ${provider}`,
      {
        provider,
        displayName,
        shortDisplayName: provider,
        statusFields: provider === "google" ? ["used_percent_3p_session"] : [],
        panelFields: provider === "google" ? ["used_percent_3p_weekly"] : [],
      },
      (row) => {
        assertNotNull(row, "MonitorExpanderRow should be created");
        assertEqual(row.title, displayName, "row title should match the display name setting");
        const labels = findAllWidgets(row, (widget) => widget instanceof Gtk.Label).map((label) =>
          label.get_text(),
        );
        assertEqual(labels.includes(displayName), true, "Monitor name should render literally");
        if (provider === "google") {
          for (const window of ["5h", "weekly"]) {
            const title = `Used % (Claude & GPT ${window})`;
            assertEqual(labels.filter((text) => text === title).length, 2, "Matrix and order rows");
          }
        }
      },
    );
  }

  await testRow(
    "Monitor bindings propagate once and detach after repeated cleanup",
    {
      statusFields: ["used_percent_primary"],
    },
    (row, settings) => {
      const entry = findWidget(
        row,
        (widget) => widget instanceof Adw.EntryRow && widget.title === "Display name",
      );
      assertEqual(entry.text, "Codex");
      assertEqual(row.enable_expansion, true);
      row.enable_expansion = false;
      assertEqual(settings.get_boolean("enabled"), false);
      settings.set_boolean("enabled", true);
      assertEqual(row.enable_expansion, true);

      let titleChanges = 0;
      row.connect("notify::title", () => titleChanges++);
      const changes = [];
      settings.connect("changed::display-name", () =>
        changes.push(settings.get_string("display-name")),
      );
      assertEqual(settings.get_string("display-name"), "Codex");
      settings.set_string("display-name", "New Name");
      assertEqual(row.title, "New Name");
      assertEqual(titleChanges, 1);
      assertEqual(entry.text, "New Name");
      assertDeepEqual(changes, ["New Name"], "a settings push must not echo");

      entry.text = "Edited";
      assertEqual(settings.get_string("display-name"), "Edited");
      assertEqual(row.title, "Edited");
      assertDeepEqual(changes, ["New Name", "Edited"], "one settings change per edit");

      row.cleanup();
      row.cleanup();
      settings.set_string("display-name", "Detached");
      assertEqual(row.title, "Edited", "the title handler should be disconnected");
      assertEqual(entry.text, "Edited", "the entry should no longer receive changes");
      entry.text = "Local";
      assertEqual(
        settings.get_string("display-name"),
        "Detached",
        "the entry should no longer write back",
      );
    },
  );

  await testRow(
    "Visibility combo binds to monitor settings",
    { visibility: "panel-only" },
    (row, settings) => {
      const combo = findWidget(row, (widget) => widget instanceof Adw.ComboRow);
      assertNotNull(combo, "visibility combo should exist");
      assertEqual(combo.selected, 1, "panel-only should be selected from settings");

      combo.selected = 0;
      assertEqual(settings.get_string("visibility"), "both", "selection should update settings");
      settings.set_string("visibility", "panel-only");
      assertEqual(combo.selected, 1, "selection should follow external setting changes");
    },
  );

  await testRow(
    "Status field changes update the Monitor order list once",
    {
      statusFields: ["used_percent_primary"],
    },
    (row, settings) => {
      const changes = [];
      settings.connect("changed::status-fields", () =>
        changes.push(settings.get_strv("status-fields")),
      );
      assertDeepEqual(settings.get_strv("status-fields"), ["used_percent_primary"]);
      const status = findWidget(row, (widget) => widget.title === "Status bar fields");
      const entries = () => findAllWidgets(status, (widget) => widget instanceof Adw.ActionRow);
      assertEqual(entries().length, 1);
      const selected = ["used_percent_primary", "reset_at_primary"];
      settings.set_strv("status-fields", selected);
      assertDeepEqual(changes, [selected]);
      assertDeepEqual(settings.get_strv("status-fields"), selected);
      assertEqual(entries().length, 2);
    },
  );

  await testRow(
    "Field Matrix toggles visibility and separate lists reorder",
    {
      statusFields: ["used_percent_primary", "reset_at_primary"],
    },
    (row, settings) => {
      const titled = findAllWidgets(
        row,
        (w) => w instanceof Adw.ActionRow && w.title === "Used % (5h window)",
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
        (w) => w instanceof Adw.ActionRow && w.title === "Used % (5h window)" && w !== matrixRow,
      );
      assertEqual(orderRows.length >= 1, true, "a separate order row should exist");
      const downButtons = findAllWidgets(
        orderRows[0],
        (w) => w instanceof Gtk.Button && w.icon_name === "go-down-symbolic",
      );
      assertEqual(downButtons.length, 1, "order row should have a down button");
      downButtons[0].emit("clicked");
      assertDeepEqual(
        settings.get_strv("status-fields"),
        ["reset_at_primary", "used_percent_primary"],
        "order list down button should reorder status fields",
      );
    },
  );

  return results;
}
