import Adw from "gi://Adw";
import Gio from "gi://Gio";
import Gtk from "gi://Gtk";

import { localIpv4Addresses } from "../../helpers/mobile-addresses.js";
import { gettext as _ } from "./gettext.js";
import { bindSetting, unbindSettings, type SettingsBinding } from "./shared.js";

const SERVER_KEYS = [
  "mobile-server-enabled",
  "mobile-bind",
  "mobile-port",
  "mobile-server-status",
] as const;
const BIND_VALUES = ["loopback", "lan"] as const;

export type DiscoverAddresses = (cancellable: Gio.Cancellable) => Promise<string[]>;

export async function discoverLocalAddresses(cancellable: Gio.Cancellable): Promise<string[]> {
  // The kernel lists local IPv4 addresses here, including interfaces outside NetworkManager.
  const [contents] =
    await Gio.File.new_for_path("/proc/net/fib_trie").load_contents_async(cancellable);
  return localIpv4Addresses(new TextDecoder().decode(contents));
}

export class MobileServerGroup {
  readonly group: Adw.PreferencesGroup;
  private readonly _bindings: SettingsBinding[] = [];
  private readonly _signalIds: number[] = [];
  private readonly _network = Gio.NetworkMonitor.get_default();
  private readonly _networkId: number;
  private readonly _scope: Adw.ComboRow;
  private readonly _status: Adw.ActionRow;
  private readonly _loopback: Adw.ActionRow;
  private readonly _lan: Adw.ComboRow;
  private readonly _addressModel = new Gtk.StringList();
  private _addresses: string[] = [];
  private _selectedAddress: string | undefined;
  private _addressRequest: Gio.Cancellable | null = null;
  private _syncing = false;

  constructor(
    private readonly _settings: Gio.Settings,
    private readonly _onChange: () => void,
    private readonly _discover: DiscoverAddresses,
  ) {
    this.group = new Adw.PreferencesGroup({ title: _("Server") });
    const enabled = new Adw.SwitchRow({
      title: _("Enable Mobile server"),
      subtitle: _(
        "Local network shares Monitor usage over unencrypted HTTP on all IPv4 interfaces. Use a trusted LAN or restrict access to a VPN. The pairing address only sets the QR URL. The Remote API never shares Provider credentials with phones.",
      ),
    });
    bindSetting(_settings, "mobile-server-enabled", enabled, "active", this._bindings);
    this._scope = new Adw.ComboRow({
      title: _("Network scope"),
      model: Gtk.StringList.new([_("This computer only"), _("Local network")]),
    });
    const adjustment = new Gtk.Adjustment({
      lower: 1024,
      upper: 65535,
      step_increment: 1,
      page_increment: 100,
      value: _settings.get_int("mobile-port"),
    });
    const port = new Adw.SpinRow({ title: _("Port"), adjustment });
    bindSetting(_settings, "mobile-port", adjustment, "value", this._bindings);

    this._status = new Adw.ActionRow({ title: _("Server status"), use_markup: false });
    this._loopback = new Adw.ActionRow({ title: _("Loopback address"), use_markup: false });
    this._lan = new Adw.ComboRow({
      title: _("Pairing address"),
      model: this._addressModel,
      use_markup: false,
    });
    for (const row of [enabled, this._scope, port, this._status, this._loopback, this._lan]) {
      this.group.add(row);
    }

    this._scope.connect("notify::selected", () => {
      const bind = BIND_VALUES[this._scope.selected];
      if (!this._syncing && bind && !_settings.set_string("mobile-bind", bind)) this._sync();
    });
    this._lan.connect("notify::selected", () => {
      if (this._syncing) return;
      this._selectedAddress = this._addresses[this._lan.selected];
      this._renderStatus();
      this._onChange();
    });
    for (const key of SERVER_KEYS) {
      this._signalIds.push(
        _settings.connect(`changed::${key}`, () => {
          this._sync();
          if (key === "mobile-bind") void this._refreshAddresses();
        }),
      );
    }
    // @ts-expect-error The Gio NetworkMonitor interface signal is missing from the generated types.
    this._networkId = this._network.connect("network-changed", () => void this._refreshAddresses());
    this._sync();
    void this._refreshAddresses();
  }

  get listening(): boolean {
    return (
      this._settings.get_boolean("mobile-server-enabled") &&
      this._settings.get_string("mobile-server-status") === "listening"
    );
  }

  get address(): string | null {
    return this._settings.get_string("mobile-bind") === "lan"
      ? this._selectedAddress
        ? this._url(this._selectedAddress)
        : null
      : this._url("127.0.0.1");
  }

  get addressesPending(): boolean {
    return this._settings.get_string("mobile-bind") === "lan" && this._addressRequest !== null;
  }

  cleanup(): void {
    this._addressRequest?.cancel();
    this._addressRequest = null;
    this._network.disconnect(this._networkId);
    for (const id of this._signalIds.splice(0)) this._settings.disconnect(id);
    unbindSettings(this._bindings);
  }

  private _url(address: string): string {
    return `http://${address}:${this._settings.get_int("mobile-port")}`;
  }

  private _sync(): void {
    this._syncing = true;
    const lan = this._settings.get_string("mobile-bind") === "lan";
    this._scope.selected = lan ? 1 : 0;
    this._loopback.subtitle = this._url("127.0.0.1");
    this._lan.visible = lan;
    this._addressModel.splice(0, this._addressModel.get_n_items(), this._addresses);
    const selected = this._addresses.findIndex((address) => address === this._selectedAddress);
    this._lan.selected = selected < 0 ? Gtk.INVALID_LIST_POSITION : selected;
    this._lan.sensitive = this._addresses.length > 0;
    this._syncing = false;
    this._renderStatus();
    this._onChange();
  }

  private _renderStatus(): void {
    const status = this._settings.get_string("mobile-server-status");
    const address = this.address;
    this._lan.subtitle =
      this._addresses.length === 0
        ? _("No LAN or VPN address detected.")
        : status === "listening"
          ? ""
          : (address ?? "");
    switch (status) {
      case "listening": {
        this._status.subtitle = address
          ? _("Listening at %s").replace("%s", address)
          : _("Listening on port %d").replace("%d", String(this._settings.get_int("mobile-port")));
        break;
      }
      case "port-in-use":
        this._status.subtitle = _("This port is already in use. Choose a different port.");
        break;
      case "bind-failed":
        this._status.subtitle = _("Could not start the server. Check the network scope and port.");
        break;
      default:
        this._status.subtitle = _("Stopped");
    }
  }

  private async _refreshAddresses(): Promise<void> {
    this._addressRequest?.cancel();
    this._addressRequest = null;
    if (this._settings.get_string("mobile-bind") !== "lan") return;
    const request = new Gio.Cancellable();
    this._addressRequest = request;
    let addresses: string[];
    try {
      addresses = await this._discover(request);
    } catch {
      addresses = [];
    }
    if (this._addressRequest !== request) return;
    this._addressRequest = null;
    const activeQrAddress = this._settings.get_string("mobile-pairing-address");
    const qrAddress = addresses.find((address) => this._url(address) === activeQrAddress);
    if (!this._selectedAddress || !addresses.includes(this._selectedAddress)) {
      this._selectedAddress = qrAddress ?? addresses[0];
    }
    this._addresses = addresses;
    this._sync();
  }
}
