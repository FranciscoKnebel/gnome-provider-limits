import Adw from "gi://Adw";
import type Gio from "gi://Gio";
import GLib from "gi://GLib";
import GObject from "gi://GObject";
import Gtk from "gi://Gtk?version=4.0";

import { PROVIDER_NAMES, type ProviderName } from "../../constants.js";
import { formatField } from "../../formatters.js";
import { resolveLocale } from "../../helpers/locale.js";
import { type MonitorConfig, USAGE_MODES, usageMode } from "../../helpers/monitor-identity.js";
import { PROVIDER_META } from "../../helpers/monitor-source.js";
import type { MonitorStore } from "../../helpers/monitor-store.js";
import { moveAdjacentValue, reorderValue } from "../../helpers/reorder.js";
import { defaultValuesFor, PROVIDER_FIELDS } from "../../readers/fields.js";
import type { FieldDef, FieldType } from "../../readers/fieldTypes.js";
import type { FieldValue } from "../../readers/fieldValues.js";
import { addCollectorSetup } from "./collector-setup.js";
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
      return _("Codex home directory for the official Codex CLI.");
    case "claude":
      return _("Directory for claude-usage.json from the Claude Code status line.");
    case "opencode":
      return _(
        "Leave empty to use PROVIDER_LIMITS_GO_API_KEY. Custom directories provide local telemetry only.",
      );
    case "grok":
    case "cursor":
      return _(
        "Use the same directory as provider-telemetry.py for SDK, Enterprise or file import.",
      );
    case "google":
      return "";
    default:
      return "";
  }
}

function usageModeRow(
  settings: Gio.Settings,
  provider: ProviderName,
  signalIds: number[],
): Adw.ComboRow {
  const row = new Adw.ComboRow({
    title: _("Usage source"),
    model: Gtk.StringList.new([
      _("Manual"),
      _("Agent SDK"),
      _("Enterprise API"),
      _("CSV / JSON import"),
    ]),
  });
  const current = () => usageMode(settings.get_string("usage-mode"));
  const sync = () => {
    row.selected = USAGE_MODES.indexOf(current());
  };
  sync();
  signalIds.push(settings.connect("changed::usage-mode", sync));
  row.connect("notify::selected", () => {
    const next = USAGE_MODES[row.selected];
    const previous = current();
    if (!next || next === previous) return;
    const before = defaultValuesFor(provider, previous);
    const after = defaultValuesFor(provider, next);
    settings.set_string("usage-mode", next);
    for (const [key, zone] of [
      ["status-fields", "statusFields"],
      ["panel-fields", "panelFields"],
    ] as const) {
      const selected = settings.get_strv(key);
      if (
        selected.length === before[zone].length &&
        selected.every((field, i) => field === before[zone][i])
      )
        settings.set_strv(key, [...after[zone]]);
    }
  });
  return row;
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
    const defaults = defaultValuesFor(provider, usageMode(settings.get_string("usage-mode")));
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
      use_markup: false,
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

  const fields = new Map(available.map((field) => [field.name, field]));
  const save = (next: string[] | null) => next !== null && settings.set_strv(key, next);
  const { listBox, destroy } = buildReorderableList(
    settings,
    key,
    () => settings.get_strv(key).flatMap((name) => fields.get(name) ?? []),
    (def, { index, visibleValues }) => {
      const { name } = def;
      const row = new Adw.ActionRow({
        use_markup: false,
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
        index,
        total: visibleValues.length,
        onMove: (offset) => {
          const visible = visibleValues.map((field) => field.name);
          save(moveAdjacentValue(settings.get_strv(key), visible, name, offset));
        },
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
      setupDropTarget(row, (source) => save(reorderValue(settings.get_strv(key), source, name)));
      return row;
    },
    _("No fields selected."),
  );
  destroyCallbacks.push(destroy);
  group.add(listBox);
  return group;
}

export interface MonitorRowOptions {
  readonly monitor: MonitorConfig;
  readonly onDrop?: (source: string) => boolean;
  readonly index?: number;
  readonly total?: number;
  readonly onMove?: (offset: -1 | 1) => void;
  readonly onRemove?: () => boolean | void;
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
      const { monitor, onDrop, onMove, onRemove, language = "" } = options;
      const provider = monitor.provider;
      super._init({
        title: monitor.displayName || provider,
        subtitle: monitor.shortDisplayName || provider,
        show_enable_switch: provider !== "grok" && provider !== "cursor",
      });

      this._settings = settings;
      this._provider = provider;
      this._language = language;
      this._signalIds = [];
      this._destroyCallbacks = [];
      this._bindings = [];

      if (provider === "grok" || provider === "cursor") {
        const enabled = new Gtk.Switch({
          valign: Gtk.Align.CENTER,
          tooltip_text: _("Enable monitor"),
        });
        bindSetting(this._settings, "enabled", enabled, "active", this._bindings);
        this.add_suffix(enabled);
      } else {
        bindSetting(this._settings, "enabled", this, "enable-expansion", this._bindings);
      }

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
      if (onDrop) setupDropTarget(this, onDrop);

      if (onMove && options.index !== undefined && options.total !== undefined) {
        this.add_suffix(
          createMoveButtons({
            index: options.index,
            total: options.total,
            onMove,
            moveUpLabel: _("Move monitor up"),
            moveDownLabel: _("Move monitor down"),
          }),
        );
      }

      if (onRemove) {
        const removeButton = new Gtk.Button({
          icon_name: "user-trash-symbolic",
          valign: Gtk.Align.CENTER,
          tooltip_text: _("Remove monitor"),
        });
        removeButton.add_css_class("flat");
        removeButton.connect("clicked", () => {
          if (onRemove() === false)
            this.subtitle = _("Could not remove this Monitor. Check permissions and try again.");
        });
        this.add_suffix(removeButton);
      }

      this._buildContent(monitor);
      this.connect("destroy", () => this.cleanup());
    }

    cleanup(): void {
      for (const id of this._signalIds) this._settings.disconnect(id);
      this._signalIds = [];
      for (const destroy of this._destroyCallbacks) destroy();
      this._destroyCallbacks = [];
      unbindSettings(this._bindings);
    }

    private _buildContent(monitor: MonitorConfig): void {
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
      if (this._provider === "grok" || this._provider === "cursor")
        this.add_row(usageModeRow(this._settings, this._provider, this._signalIds));
      if (meta.stateDir) {
        const stateRow = new Adw.EntryRow({
          title: _("State directory"),
          text: this._settings.get_string("state-dir") ?? "",
        });
        stateRow.add_suffix(
          new Gtk.Label({ label: stateDirectoryHint(this._provider), wrap: true }),
        );
        bindSetting(this._settings, "state-dir", stateRow, "text", this._bindings);
        if (this._provider === "grok" || this._provider === "cursor")
          this._destroyCallbacks.push(addCollectorSetup(this, this._settings, monitor, stateRow));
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
      const { listBox, destroy } = buildReorderableList(
        this._settings,
        "monitor-order",
        () => this._store.list(),
        (monitor, { index, visibleValues }) =>
          new MonitorExpanderRow(this._store.settingsFor(monitor.id), {
            monitor,
            index,
            total: visibleValues.length,
            language: this._language,
            onMove: (offset) => {
              const target = visibleValues[index + offset];
              if (target) this._store.move(monitor.id, target.id);
            },
            onDrop: (source) => this._store.move(source, monitor.id),
            onRemove: () => this._store.remove(monitor.id),
          }),
        _("No monitors configured."),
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
