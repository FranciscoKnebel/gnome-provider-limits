import Adw from "gi://Adw";
import type Gio from "gi://Gio";

import { gettext as _ } from "../../helpers/gettext.js";
import type { MonitorId } from "../../helpers/monitor-identity.js";
import { MonitorStore } from "../../helpers/monitor-store.js";
import { bindSetting, unbindSettings, type SettingsBinding } from "./shared.js";

export class MobileMonitorsGroup {
  readonly group: Adw.PreferencesGroup;
  private readonly _store: MonitorStore;
  private readonly _rows = new Map<MonitorId, Adw.SwitchRow>();
  private readonly _bindings: SettingsBinding[] = [];
  private readonly _changedId: number;
  private readonly _empty: Adw.ActionRow;

  constructor(
    private readonly _settings: Gio.Settings,
    extensionPath: string,
  ) {
    this._store = new MonitorStore(_settings, extensionPath);
    this.group = new Adw.PreferencesGroup({ title: _("Monitors shared with all paired devices") });
    this._empty = new Adw.ActionRow({ title: _("No monitors configured.") });
    this.group.add(this._empty);
    this._store.onChange((id, key) => {
      if (key !== "display-name" && key !== "provider") return;
      const row = this._rows.get(id);
      const monitor = this._store.get(id);
      if (row && monitor) row.title = monitor.displayName || monitor.provider;
    });
    this._changedId = _settings.connect("changed::monitor-order", () => this._render());
    this._render();
  }

  cleanup(): void {
    this._settings.disconnect(this._changedId);
    this._clearRows();
    this._store.destroy();
  }

  private _render(): void {
    const previous = [...this._rows.keys()];
    this._clearRows();
    const monitors = this._store.list();
    this._empty.visible = monitors.length === 0;
    for (const monitor of monitors) {
      const row = new Adw.SwitchRow({
        title: monitor.displayName || monitor.provider,
        subtitle: _("Show on mobile"),
        use_markup: false,
      });
      bindSetting(
        this._store.settingsFor(monitor.id),
        "mobile-visible",
        row,
        "active",
        this._bindings,
      );
      this._store.watch(monitor.id);
      this._rows.set(monitor.id, row);
      this.group.add(row);
    }
    for (const id of previous) {
      if (!this._rows.has(id)) this._store.release(id);
    }
  }

  private _clearRows(): void {
    unbindSettings(this._bindings);
    for (const row of this._rows.values()) this.group.remove(row);
    this._rows.clear();
  }
}
