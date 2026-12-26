import Adw from "gi://Adw";
import type Gio from "gi://Gio";
import GLib from "gi://GLib";
import GObject from "gi://GObject";
import Gtk from "gi://Gtk";

import { gettext as _ } from "../../helpers/gettext.js";
import { resolveLocale } from "../../helpers/locale.js";
import { MobileDevicesGroup } from "./mobile-devices-group.js";
import { MobileMonitorsGroup } from "./mobile-monitors-group.js";
import { MobilePairingGroup } from "./mobile-pairing-group.js";
import {
  discoverLocalAddresses,
  MobileServerGroup,
  type DiscoverAddresses,
} from "./mobile-server-group.js";

const GUIDE =
  "https://github.com/FranciscoKnebel/gnome-provider-limits/blob/18a347af756667cfe0669915481ba1269d7512cc/api/remote-monitoring.md";

export const MobilePage = GObject.registerClass(
  { GTypeName: "ProviderLimitsMobilePage" },
  class MobilePage extends Adw.PreferencesPage {
    declare private _server: MobileServerGroup;
    declare private _pairing: MobilePairingGroup;
    declare private _devices: MobileDevicesGroup;
    declare private _monitors: MobileMonitorsGroup;
    declare private _disposed: boolean;

    override _init(
      settings: Gio.Settings,
      extensionPath: string,
      discoverAddresses: DiscoverAddresses = discoverLocalAddresses,
    ): void {
      super._init({ name: "mobile", title: _("Mobile"), icon_name: "phone-symbolic" });
      this._disposed = false;
      const sync = () => this._pairing?.sync();
      this._server = new MobileServerGroup(settings, sync, discoverAddresses);
      const locale = resolveLocale(
        settings.get_string("language"),
        GLib.getenv("LC_MESSAGES"),
        GLib.getenv("LANG"),
      );
      this._devices = new MobileDevicesGroup(settings, extensionPath, locale, sync);
      this._pairing = new MobilePairingGroup(settings, () => ({
        address: this._server.address,
        listening: this._server.listening,
        addressesPending: this._server.addressesPending,
        full: this._devices.full,
      }));
      this._monitors = new MobileMonitorsGroup(settings, extensionPath);

      this.add(this._server.group);
      this.add(this._pairing.group);
      this.add(this._devices.group);
      this.add(this._monitors.group);
      this.add(this._helpGroup());
      this.connect("destroy", () => this.cleanup());
    }

    cleanup(): void {
      if (this._disposed) return;
      this._disposed = true;
      this._pairing.cleanup();
      this._server.cleanup();
      this._devices.cleanup();
      this._monitors.cleanup();
    }

    private _helpGroup(): Adw.PreferencesGroup {
      const group = new Adw.PreferencesGroup({ title: _("Help") });
      const row = new Adw.ActionRow({
        title: _("Mobile setup and troubleshooting"),
        subtitle: _("Find firewall, VPN, and privacy guidance in the user guide."),
      });
      const link = new Gtk.LinkButton({
        uri: GUIDE,
        label: _("Open guide"),
        valign: Gtk.Align.CENTER,
      });
      row.add_suffix(link);
      row.activatable_widget = link;
      group.add(row);
      return group;
    }
  },
);
