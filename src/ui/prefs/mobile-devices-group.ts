import Adw from "gi://Adw";
import type Gio from "gi://Gio";
import GLib from "gi://GLib";
import Gtk from "gi://Gtk";

import { formatAbsoluteTimestamp } from "../../formatters.js";
import { gettext as _ } from "../../helpers/gettext.js";
import { DEVICE_LIMIT, DeviceStore, type PairedDevice } from "../../server/device-store.js";
import { credentialCrypto } from "../../server/gjs-credentials.js";
import { GSettingsDevices } from "../../server/gsettings-devices.js";

export class MobileDevicesGroup {
  readonly group: Adw.PreferencesGroup;
  private readonly _store: DeviceStore;
  private readonly _persistence: GSettingsDevices;
  private readonly _status: Adw.ActionRow;
  private readonly _revokeAll: Gtk.Button;
  private readonly _error: Gtk.Label;
  private readonly _changedId: number;
  private readonly _rows: Array<{ row: Adw.ActionRow; disconnect: () => void }> = [];
  private _dialog: Adw.MessageDialog | null = null;
  private _count = 0;

  constructor(
    private readonly _settings: Gio.Settings,
    extensionPath: string,
    private readonly _locale: string,
    private readonly _onChange: () => void,
  ) {
    this._persistence = new GSettingsDevices(_settings, extensionPath);
    this._store = new DeviceStore(this._persistence, credentialCrypto, () =>
      GLib.uuid_string_random(),
    );
    this.group = new Adw.PreferencesGroup({
      title: _("Paired devices"),
      description: _("Revoked devices must scan a new pairing QR to reconnect."),
    });
    this._status = new Adw.ActionRow({ title: _("Device limit"), use_markup: false });
    this._revokeAll = new Gtk.Button({ label: _("Revoke all"), valign: Gtk.Align.CENTER });
    this._status.add_suffix(this._revokeAll);
    this.group.add(this._status);
    this._error = new Gtk.Label({ wrap: true, xalign: 0, visible: false });
    this.group.add(this._error);
    this._revokeAll.connect("clicked", () => this._confirmRevokeAll());
    this._changedId = _settings.connect("changed::mobile-device-order", () => this._render());
    this._render();
  }

  get full(): boolean {
    return this._count >= DEVICE_LIMIT;
  }

  cleanup(): void {
    this._settings.disconnect(this._changedId);
    this._dialog?.destroy();
    this._dialog = null;
    this._clearRows();
  }

  private _render(): void {
    this._clearRows();
    const devices = this._store.list();
    this._count = devices.length;
    this._status.subtitle = _("%d of %d devices paired")
      .replace("%d", String(devices.length))
      .replace("%d", String(DEVICE_LIMIT));
    this._revokeAll.sensitive = devices.length > 0;
    for (const device of devices) this._addDevice(device);
    this._onChange();
  }

  private _addDevice(device: PairedDevice): void {
    const row = new Adw.ActionRow({ title: device.deviceName, use_markup: false });
    const button = new Gtk.Button({ label: _("Revoke"), valign: Gtk.Align.CENTER });
    button.connect("clicked", () => this._reportRevocation(this._store.revoke(device.id)));
    row.add_suffix(button);
    const paired = _("Paired %s").replace(
      "%s",
      formatAbsoluteTimestamp(device.createdAt, this._locale),
    );
    const platform = _("Android");
    const disconnect = this._persistence.watchLastSeen(device.id, (lastSeenAt) => {
      const lastSeen = lastSeenAt
        ? _("Last seen %s").replace("%s", formatAbsoluteTimestamp(lastSeenAt, this._locale))
        : _("Never connected");
      row.subtitle = `${platform} · ${paired} · ${lastSeen}`;
    });
    this.group.add(row);
    this._rows.push({ row, disconnect });
  }

  private _clearRows(): void {
    for (const { row, disconnect } of this._rows.splice(0)) {
      disconnect();
      this.group.remove(row);
    }
  }

  private _reportRevocation(success: boolean): void {
    if (success) this._render();
    this._error.label = success ? "" : _("Could not revoke the selected devices.");
    this._error.visible = !success;
  }

  private _confirmRevokeAll(): void {
    const parent = this.group.get_root();
    if (!(parent instanceof Gtk.Window) || this._dialog) return;
    const dialog = new Adw.MessageDialog({
      transient_for: parent,
      modal: true,
      heading: _("Revoke all paired devices?"),
      body: _("Each phone must scan a new pairing QR to reconnect."),
    });
    dialog.add_response("cancel", _("Cancel"));
    dialog.add_response("revoke", _("Revoke all"));
    dialog.close_response = "cancel";
    dialog.default_response = "cancel";
    dialog.set_response_appearance("revoke", Adw.ResponseAppearance.DESTRUCTIVE);
    dialog.connect("response", (_dialog, response) => {
      this._dialog = null;
      if (response === "revoke") this._reportRevocation(this._store.revokeAll());
    });
    this._dialog = dialog;
    dialog.present();
  }
}
