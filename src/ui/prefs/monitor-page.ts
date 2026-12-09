import Adw from "gi://Adw";
import type Gio from "gi://Gio";
import GLib from "gi://GLib";
import GObject from "gi://GObject";
import Gtk from "gi://Gtk?version=4.0";

import { PROVIDER_NAMES, type ProviderName } from "../../constants.js";
import { formatField } from "../../formatters.js";
import { resolveLocale } from "../../helpers/locale.js";
import {
  asMonitorId,
  isValidMonitorId,
  type MonitorId,
  uniqueValidMonitorIds,
  type MonitorConfig,
} from "../../helpers/monitor-identity.js";
import { PROVIDER_META } from "../../helpers/monitor-source.js";
import type { MonitorStore } from "../../helpers/monitor-store.js";
import { moveAdjacentValue } from "../../helpers/reorder.js";
import { defaultValuesFor, PROVIDER_FIELDS } from "../../readers/fields.js";
import type { FieldDef, FieldType } from "../../readers/fieldTypes.js";
import type { FieldValue } from "../../readers/fieldValues.js";
import { gettext as _ } from "./gettext.js";
import {
  bindSetting,
  buildReorderableList,
  createMoveButtons,
  setupDragSource,
  setupDropTarget,
  unbindSettings,
} from "./shared.js";
import type { SettingsBinding } from "./shared.js";

const SAMPLE_VALUES: Record<Exclude<FieldType, "timestamp">, FieldValue> = {
  percent: 42,
  count: 109,
  tokens: 2500000,
  cost: 3.71,
  bool: true,
  text: "plus",
};

function sampleValue(type: FieldType): FieldValue {
  if (type === "timestamp") return Date.now() + 5400 * 1000;
  return SAMPLE_VALUES[type];
}

function formatPreview(def: FieldDef, zone: "status" | "panel", locale: string): string {
  return formatField({
    type: def.type,
    value: sampleValue(def.type),
    zone,
    locale,
    t: _,
  });
}

function stateDirectoryHint(provider: ProviderName): string {
  switch (provider) {
    case "codex":
      return _(
        "Directory with auth.json and logs_2.sqlite. Log in with CODEX_HOME=DIR codex login.",
      );
    case "claude":
      return _("Directory with .credentials.json. Log in with CLAUDE_CONFIG_DIR=DIR claude login.");
    case "opencode":
      return _("Directory with opencode.db and auth.json for this account.");
    case "grok":
    case "cursor":
    case "google":
      return "";
    default:
      return "";
  }
}

function buildFieldMatrixGroup(
  settings: Gio.Settings,
  provider: ProviderName,
  available: readonly FieldDef[],
  locale: string,
  destroyCallbacks: (() => void)[],
): Adw.PreferencesGroup {
  const group = new Adw.PreferencesGroup({
    title: _("Field Matrix"),
    description: _("Toggle which fields appear in the status bar and panel."),
  });

  const resetButton = new Gtk.Button({ label: _("Reset defaults"), valign: Gtk.Align.CENTER });
  resetButton.add_css_class("flat");
  resetButton.connect("clicked", () => {
    const defaults = defaultValuesFor(provider);
    settings.set_strv("status-fields", [...defaults.statusFields]);
    settings.set_strv("panel-fields", [...defaults.panelFields]);
  });
  group.set_header_suffix(resetButton);

  const listBox = new Gtk.ListBox({
    selection_mode: Gtk.SelectionMode.NONE,
    show_separators: false,
    accessible_role: Gtk.AccessibleRole.LIST,
  });
  listBox.add_css_class("boxed-list");

  const pairs: {
    fieldName: string;
    topBarToggle: Gtk.ToggleButton;
    panelToggle: Gtk.ToggleButton;
  }[] = [];
  let syncing = false;

  const setFieldInZone = (key: string, fieldName: string, enabled: boolean) => {
    const values = settings.get_strv(key);
    const present = values.includes(fieldName);
    if (enabled && !present) settings.set_strv(key, [...values, fieldName]);
    if (!enabled && present)
      settings.set_strv(
        key,
        values.filter((name) => name !== fieldName),
      );
  };

  for (const def of available) {
    const row = new Adw.ActionRow({
      title: _(def.label),
      subtitle: formatPreview(def, "panel", locale),
      activatable: false,
    });
    const controls = new Gtk.Box({ spacing: 6, valign: Gtk.Align.CENTER });
    const topBarToggle = new Gtk.ToggleButton({ label: _("Status bar"), valign: Gtk.Align.CENTER });
    const panelToggle = new Gtk.ToggleButton({ label: _("Panel"), valign: Gtk.Align.CENTER });
    topBarToggle.connect("toggled", (button: Gtk.ToggleButton) => {
      if (syncing) return;
      setFieldInZone("status-fields", def.name, button.active);
    });
    panelToggle.connect("toggled", (button: Gtk.ToggleButton) => {
      if (syncing) return;
      setFieldInZone("panel-fields", def.name, button.active);
    });
    controls.append(topBarToggle);
    controls.append(panelToggle);
    row.add_suffix(controls);
    listBox.append(row);
    pairs.push({ fieldName: def.name, topBarToggle, panelToggle });
  }

  const sync = () => {
    if (syncing) return;
    syncing = true;
    try {
      const statusValues: readonly string[] = settings.get_strv("status-fields");
      const panelValues: readonly string[] = settings.get_strv("panel-fields");
      for (const pair of pairs) {
        pair.topBarToggle.active = statusValues.includes(pair.fieldName);
        pair.panelToggle.active = panelValues.includes(pair.fieldName);
      }
    } finally {
      syncing = false;
    }
  };
  const statusChangedId = settings.connect("changed::status-fields", sync);
  const panelChangedId = settings.connect("changed::panel-fields", sync);
  destroyCallbacks.push(() => {
    settings.disconnect(statusChangedId);
    settings.disconnect(panelChangedId);
  });
  sync();
  group.add(listBox);
  return group;
}

function buildFieldOrderGroup(
  settings: Gio.Settings,
  key: "status-fields" | "panel-fields",
  title: string,
  available: readonly FieldDef[],
  locale: string,
  destroyCallbacks: (() => void)[],
): Adw.PreferencesGroup {
  const zone = key === "status-fields" ? "status" : "panel";

  const group = new Adw.PreferencesGroup({
    title,
    description: _("Reorder active fields with the arrow buttons or by dragging."),
  });

  const { listBox, destroy } = buildReorderableList(
    settings,
    key,
    (name, context) => {
      const def = available.find((field) => field.name === name);
      if (!def) return null;

      const row = new Adw.ActionRow({
        title: _(def.label),
        subtitle: formatPreview(def, zone, locale),
        activatable: false,
      });
      const dragHandle = new Gtk.Image({
        icon_name: "list-drag-handle-symbolic",
        valign: Gtk.Align.CENTER,
      });
      row.add_prefix(dragHandle);

      const moveButtons = createMoveButtons({
        settings,
        key,
        visibleValues: context.visibleValues,
        index: context.index,
        moveUpLabel: _("Move field up"),
        moveDownLabel: _("Move field down"),
      });
      row.add_suffix(moveButtons);

      const removeButton = new Gtk.Button({
        icon_name: "list-remove-symbolic",
        valign: Gtk.Align.CENTER,
        tooltip_text: _("Remove"),
      });
      removeButton.add_css_class("flat");
      removeButton.connect("clicked", () => {
        settings.set_strv(
          key,
          settings.get_strv(key).filter((value) => value !== name),
        );
      });
      row.add_suffix(removeButton);

      setupDragSource(row, name);
      setupDropTarget(row, settings, key, name);
      return row;
    },
    {
      isRenderable: (name) => available.some((field) => field.name === name),
      emptyText: _("No fields selected."),
    },
  );
  destroyCallbacks.push(destroy);
  group.add(listBox);
  return group;
}

export interface MonitorRowOptions {
  readonly monitor: MonitorConfig;
  readonly orderSettings: Gio.Settings;
  readonly index?: number;
  readonly total?: number;
  readonly onMove?: (offset: -1 | 1) => void;
  readonly onRemove?: () => void;
  readonly language?: string;
}

export const MonitorExpanderRow = GObject.registerClass(
  class MonitorExpanderRow extends Adw.ExpanderRow {
    declare _settings: Gio.Settings;
    declare _provider: ProviderName;
    declare _language: string;
    declare _signalIds: number[];
    declare _destroyCallbacks: (() => void)[];
    declare _bindings: SettingsBinding[];

    override _init(settings: Gio.Settings, options: MonitorRowOptions) {
      const { monitor, orderSettings, onMove, onRemove, language = "" } = options;
      const provider = monitor.provider;
      super._init({
        title: monitor.displayName || provider,
        subtitle: monitor.shortDisplayName || provider,
        show_enable_switch: true,
      });

      this._settings = settings;
      this._provider = provider;
      this._language = language;
      this._signalIds = [];
      this._destroyCallbacks = [];
      this._bindings = [];

      bindSetting(this._settings, "enabled", this, "enable-expansion", this._bindings);

      this._signalIds.push(
        settings.connect("changed::display-name", () => {
          const next = settings.get_string("display-name");
          if (this.title !== next) this.title = next || provider;
        }),
        settings.connect("changed::display-name-short", () => {
          const next = settings.get_string("display-name-short");
          if (this.subtitle !== next) this.subtitle = next || provider;
        }),
      );

      const dragHandle = new Gtk.Image({ icon_name: "list-drag-handle-symbolic" });
      this.add_prefix(dragHandle);
      setupDragSource(this, monitor.id);
      setupDropTarget(this, orderSettings, "monitor-order", monitor.id);

      if (onMove && options.index !== undefined && options.total !== undefined) {
        const upButton = new Gtk.Button({
          icon_name: "go-up-symbolic",
          valign: Gtk.Align.CENTER,
          tooltip_text: _("Move monitor up"),
          sensitive: options.index > 0,
        });
        upButton.add_css_class("flat");
        upButton.connect("clicked", () => onMove(-1));
        this.add_suffix(upButton);

        const downButton = new Gtk.Button({
          icon_name: "go-down-symbolic",
          valign: Gtk.Align.CENTER,
          tooltip_text: _("Move monitor down"),
          sensitive: options.index < options.total - 1,
        });
        downButton.add_css_class("flat");
        downButton.connect("clicked", () => onMove(1));
        this.add_suffix(downButton);
      }

      if (onRemove) {
        const removeButton = new Gtk.Button({
          icon_name: "user-trash-symbolic",
          valign: Gtk.Align.CENTER,
          tooltip_text: _("Remove monitor"),
        });
        removeButton.add_css_class("flat");
        removeButton.connect("clicked", () => onRemove());
        this.add_suffix(removeButton);
      }

      this._buildContent();
      this.connect("destroy", () => this.cleanup());
    }

    cleanup(): void {
      for (const id of this._signalIds) this._settings.disconnect(id);
      this._signalIds = [];
      for (const destroy of this._destroyCallbacks) destroy();
      this._destroyCallbacks = [];
      unbindSettings(this._bindings);
    }

    private _buildContent(): void {
      const locale = resolveLocale(this._language, GLib.getenv("LC_MESSAGES"), GLib.getenv("LANG"));
      const available = PROVIDER_FIELDS[this._provider];

      const displayNameRow = new Adw.EntryRow({
        title: _("Display name"),
        text: this._settings.get_string("display-name") ?? "",
      });
      bindSetting(this._settings, "display-name", displayNameRow, "text", this._bindings);
      this.add_row(displayNameRow);

      const shortNameRow = new Adw.EntryRow({
        title: _("Short display name"),
        text: this._settings.get_string("display-name-short") ?? "",
      });
      bindSetting(this._settings, "display-name-short", shortNameRow, "text", this._bindings);
      this.add_row(shortNameRow);

      const meta = PROVIDER_META[this._provider];
      if (meta.authPath) {
        const authRow = new Adw.EntryRow({
          title: _("Authentication file"),
          text: this._settings.get_string("auth-path") ?? "",
        });
        authRow.add_suffix(
          new Gtk.Label({
            label: _("Use a different file for each monitor of the same provider."),
            wrap: true,
          }),
        );
        bindSetting(this._settings, "auth-path", authRow, "text", this._bindings);
        this.add_row(authRow);
      }
      if (meta.stateDir) {
        const stateRow = new Adw.EntryRow({
          title: _("State directory"),
          text: this._settings.get_string("state-dir") ?? "",
        });
        stateRow.add_suffix(
          new Gtk.Label({ label: stateDirectoryHint(this._provider), wrap: true }),
        );
        bindSetting(this._settings, "state-dir", stateRow, "text", this._bindings);
        this.add_row(stateRow);
      }

      if (meta.cliPath) {
        const cliRow = new Adw.EntryRow({
          title: _("CLI path"),
          text: this._settings.get_string("cli-path") ?? "",
        });
        if (this._provider === "google") {
          cliRow.add_suffix(
            new Gtk.Label({
              label: _("Leave empty to find agy automatically. Sign in through Antigravity CLI."),
              wrap: true,
            }),
          );
        }
        bindSetting(this._settings, "cli-path", cliRow, "text", this._bindings);
        this.add_row(cliRow);
      }

      const visibilityRow = new Adw.ComboRow({
        title: _("Visibility"),
        model: Gtk.StringList.new([_("Status bar and panel"), _("Panel only")]),
      });
      let syncingVisibility = false;
      const syncVisibility = () => {
        if (syncingVisibility) return;
        syncingVisibility = true;
        try {
          visibilityRow.selected = this._settings.get_string("visibility") === "panel-only" ? 1 : 0;
        } finally {
          syncingVisibility = false;
        }
      };
      visibilityRow.connect("notify::selected", () => {
        if (syncingVisibility) return;
        const value = visibilityRow.selected === 1 ? "panel-only" : "both";
        if (this._settings.get_string("visibility") !== value) {
          this._settings.set_string("visibility", value);
        }
      });
      this._signalIds.push(this._settings.connect("changed::visibility", syncVisibility));
      syncVisibility();
      this.add_row(visibilityRow);

      this.add_row(
        buildFieldMatrixGroup(
          this._settings,
          this._provider,
          available,
          locale,
          this._destroyCallbacks,
        ),
      );
      this.add_row(
        buildFieldOrderGroup(
          this._settings,
          "status-fields",
          _("Status bar fields"),
          available,
          locale,
          this._destroyCallbacks,
        ),
      );
      this.add_row(
        buildFieldOrderGroup(
          this._settings,
          "panel-fields",
          _("Panel fields"),
          available,
          locale,
          this._destroyCallbacks,
        ),
      );
    }
  },
);

export const MonitorsPage = GObject.registerClass(
  class MonitorsPage extends Adw.PreferencesPage {
    declare _settings: Gio.Settings;
    declare _store: MonitorStore;
    declare _language: string;
    declare _destroyCallbacks: (() => void)[];

    override _init(settings: Gio.Settings, store: MonitorStore, language: string) {
      super._init({
        title: _("Monitors"),
        icon_name: "preferences-system-symbolic",
      });

      this._settings = settings;
      this._store = store;
      this._language = language;
      this._destroyCallbacks = [];

      const addGroup = new Adw.PreferencesGroup({
        title: _("Add monitor"),
        description: _("Configure another account of the same provider."),
      });
      const providerDropDown = new Gtk.DropDown({
        model: Gtk.StringList.new([...PROVIDER_NAMES]),
      });
      const addButton = new Gtk.Button({ label: _("Add"), valign: Gtk.Align.CENTER });
      addButton.add_css_class("suggested-action");
      addButton.connect("clicked", () => {
        const selected = providerDropDown.get_selected();
        const provider = PROVIDER_NAMES[selected] ?? "codex";
        this._store.add(provider);
      });
      const addRow = new Adw.ActionRow({
        title: _("Provider"),
        activatable: false,
      });
      addRow.add_suffix(providerDropDown);
      addRow.add_suffix(addButton);
      addGroup.add(addRow);
      this.add(addGroup);

      const group = new Adw.PreferencesGroup({
        title: _("Active monitors"),
        description: _(
          "Enable, configure, and reorder monitors. Expand one to edit its source and fields.",
        ),
      });
      const monitors = new Map<MonitorId, MonitorConfig>();
      const { listBox, destroy } = buildReorderableList(
        this._settings,
        "monitor-order",
        (id, context) => {
          const monitor = monitors.get(asMonitorId(id));
          if (!monitor) return null;
          return new MonitorExpanderRow(this._store.settingsFor(monitor.id), {
            monitor,
            orderSettings: this._settings,
            index: context.index,
            total: context.visibleValues.length,
            language: this._language,
            onMove: (offset) => {
              const current = this._settings.get_strv("monitor-order");
              const reordered = moveAdjacentValue(
                current,
                context.visibleValues,
                monitor.id,
                offset,
              );
              if (reordered) this._settings.set_strv("monitor-order", reordered);
            },
            onRemove: () => this._store.remove(monitor.id),
          });
        },
        {
          beforeRender: () => {
            monitors.clear();
            for (const config of this._store.list()) monitors.set(config.id, config);
          },
          normalizeValues: uniqueValidMonitorIds,
          isRenderable: isValidMonitorId,
          emptyText: _("No monitors configured."),
        },
      );
      this._destroyCallbacks.push(destroy);
      group.add(listBox);
      this.add(group);
      this.connect("destroy", () => this.cleanup());
    }

    cleanup(): void {
      for (const destroy of this._destroyCallbacks) destroy();
      this._destroyCallbacks = [];
      this._store.destroy();
    }
  },
);
