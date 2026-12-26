import Adw from "gi://Adw";
import type Gio from "gi://Gio";
import GLib from "gi://GLib";
import Gtk from "gi://Gtk";

import { gettext as _ } from "../../helpers/gettext.js";
import { createQrDrawingArea } from "../../qr/drawing-area.js";
import { encodeQr, type QrMatrix } from "../../qr/encode.js";
import { isCredential } from "../../server/credentials.js";
import { credentialCrypto } from "../../server/gjs-credentials.js";
import { GSettingsPairingHandoff, PAIRING_KEYS } from "../../server/mobile-settings.js";
import { pairingUri } from "../../server/pairing-uri.js";
import { createPairingHandoff, PAIRING_TTL_MS, type PairingHandoff } from "../../server/pairing.js";

interface PairingAvailability {
  readonly address: string | null;
  readonly listening: boolean;
  readonly addressesPending: boolean;
  readonly full: boolean;
}

interface RenderedCode {
  readonly code: string;
  readonly matrix: QrMatrix;
}

export class MobilePairingGroup {
  readonly group: Adw.PreferencesGroup;
  private readonly _handoff: GSettingsPairingHandoff;
  private readonly _signals: number[];
  private readonly _generate: Gtk.Button;
  private readonly _regenerate: Gtk.Button;
  private readonly _qrBox: Gtk.Box;
  private readonly _countdown: Gtk.Label;
  private readonly _status: Gtk.Label;
  private _drawing: Gtk.DrawingArea | null = null;
  private _renderedCode: string | null = null;
  private _timer: number | null = null;
  private _busy = false;
  private _error = "";

  constructor(
    private readonly _settings: Gio.Settings,
    private readonly _availability: () => PairingAvailability,
  ) {
    this._handoff = new GSettingsPairingHandoff(_settings);
    this.group = new Adw.PreferencesGroup({
      title: _("Pair a device"),
      description: _("Anyone who scans the QR before it expires can pair a device."),
    });
    this._generate = new Gtk.Button({
      label: _("Generate pairing QR"),
      halign: Gtk.Align.START,
      css_classes: ["suggested-action"],
    });
    this._status = new Gtk.Label({ wrap: true, xalign: 0, visible: false, margin_top: 6 });
    this._countdown = new Gtk.Label({ xalign: 0.5 });
    this._qrBox = new Gtk.Box({
      orientation: Gtk.Orientation.VERTICAL,
      spacing: 10,
      visible: false,
      margin_top: 8,
    });
    this._regenerate = new Gtk.Button({ label: _("Regenerate") });
    const cancel = new Gtk.Button({ label: _("Cancel") });
    const actions = new Gtk.Box({ spacing: 8, halign: Gtk.Align.CENTER });
    actions.append(this._regenerate);
    actions.append(cancel);
    this._qrBox.append(this._countdown);
    this._qrBox.append(actions);
    this.group.add(this._generate);
    this.group.add(this._qrBox);
    this.group.add(this._status);

    this._generate.connect("clicked", () => this._generateCode());
    this._regenerate.connect("clicked", () => this._generateCode());
    cancel.connect("clicked", () => {
      this._error = "";
      if (!this._handoff.clear()) this._error = _("Could not cancel the pairing QR.");
      this.sync();
    });
    this._signals = PAIRING_KEYS.map((key) =>
      _settings.connect(`changed::${key}`, () => this.sync()),
    );
    this.sync();
  }

  sync(prepared?: RenderedCode): void {
    if (this._busy) return;
    const availability = this._availability();
    const canGenerate =
      availability.listening && availability.address !== null && !availability.full;
    this._generate.sensitive = canGenerate;
    this._regenerate.sensitive = canGenerate;
    this._renderStatus(availability);
    this._stopTimer();

    const handoff = this._handoff.read();
    if (!handoff.code) {
      this._hideQr();
      return;
    }
    if (availability.addressesPending && availability.address === null) {
      this._hideQr();
      return;
    }
    const now = Date.now();
    const remaining = handoff.expiresAt - now;
    if (
      !availability.listening ||
      handoff.address !== availability.address ||
      !isCredential(handoff.code) ||
      remaining <= 0 ||
      remaining > PAIRING_TTL_MS
    ) {
      this._hideQr();
      this._handoff.clear();
      return;
    }

    if (this._renderedCode !== handoff.code) {
      try {
        const matrix =
          prepared?.code === handoff.code ? prepared.matrix : encodeQr(this._uri(handoff));
        this._showQr(handoff.code, matrix);
      } catch {
        this._hideQr();
        this._error = _("Could not generate a pairing QR for this address and desktop name.");
        this._handoff.clear();
        this._renderStatus(availability);
        return;
      }
    }
    const seconds = Math.ceil(remaining / 1000);
    const countdown = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
    this._countdown.label = _("QR expires in %s").replace("%s", countdown);
    this._timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, Math.min(1000, remaining), () => {
      this._timer = null;
      this.sync();
      return GLib.SOURCE_REMOVE;
    });
  }

  cleanup(): void {
    for (const id of this._signals.splice(0)) this._settings.disconnect(id);
    this._stopTimer();
    this._hideQr();
  }

  private _generateCode(): void {
    const { address, listening, full } = this._availability();
    if (!address || !listening || full || this._busy) return;
    this._busy = true;
    this._error = "";
    this._generate.sensitive = false;
    this._regenerate.sensitive = false;

    let prepared: RenderedCode | undefined;
    try {
      const handoff = createPairingHandoff(credentialCrypto, address, Date.now());
      const matrix = encodeQr(this._uri(handoff));
      if (this._handoff.write(handoff)) prepared = { code: handoff.code, matrix };
      else this._error = _("Could not save the pairing QR.");
    } catch {
      this._error = _("Could not generate a pairing QR for this address and desktop name.");
    } finally {
      this._busy = false;
      this.sync(prepared);
    }
  }

  private _uri(handoff: PairingHandoff): string {
    return pairingUri(
      handoff.address,
      handoff.code,
      this._settings.get_string("mobile-server-id"),
      GLib.get_host_name(),
    );
  }

  private _renderStatus({ address, listening, full }: PairingAvailability): void {
    const hint =
      this._error ||
      (full
        ? _("Device limit reached. Revoke a device to pair another.")
        : listening && address?.startsWith("http://127.")
          ? _("Select Local network to pair a phone.")
          : "");
    this._status.label = hint;
    this._status.visible = Boolean(hint);
  }

  private _showQr(code: string, matrix: QrMatrix): void {
    this._hideQr();
    const drawing = createQrDrawingArea(matrix);
    drawing.halign = Gtk.Align.CENTER;
    this._qrBox.prepend(drawing);
    this._drawing = drawing;
    this._renderedCode = code;
    this._generate.visible = false;
    this._qrBox.visible = true;
  }

  private _hideQr(): void {
    if (this._drawing) {
      this._drawing.set_draw_func(null);
      this._qrBox.remove(this._drawing);
      this._drawing = null;
    }
    this._renderedCode = null;
    this._generate.visible = true;
    this._qrBox.visible = false;
  }

  private _stopTimer(): void {
    if (this._timer === null) return;
    GLib.Source.remove(this._timer);
    this._timer = null;
  }
}
