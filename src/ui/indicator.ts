import Clutter from "gi://Clutter";
import Gio from "gi://Gio";
import GLib from "gi://GLib";
import St from "gi://St";
import * as Main from "resource:///org/gnome/shell/ui/main.js";
import * as PanelMenu from "resource:///org/gnome/shell/ui/panelMenu.js";

import { gettext as _ } from "../helpers/gettext.js";
import { PanelWidget } from "./panel.js";
import { StatusBarWidget } from "./statusBar.js";

const PROVIDER_LIMITS_UUID = "gnome-provider-limits@franciscoknebel.com";

export class ProviderLimitsIndicator {
  private readonly _button = new PanelMenu.Button(0.5, _("Provider Limits"));
  readonly statusBar: InstanceType<typeof StatusBarWidget>;
  readonly panel: PanelWidget;

  constructor(
    readonly box: "left" | "right",
    settings: Gio.Settings,
    extensionPath: string,
    openPreferences: () => void,
    onRefresh: () => void,
  ) {
    try {
      const layout = new St.BoxLayout({ style_class: "provider-limits-status-bar" });
      const icon = new St.Icon({
        gicon: Gio.icon_new_for_string(
          GLib.build_filenamev([extensionPath, "icons", "provider-limits-symbolic.svg"]),
        ),
        icon_size: 16,
        style_class: "system-status-icon",
        y_align: Clutter.ActorAlign.CENTER,
      });
      layout.add_child(icon);
      this.statusBar = new StatusBarWidget(settings);
      layout.add_child(this.statusBar);
      this._button.add_child(layout);

      const menu = this._button.menu;
      if (!("addMenuItem" in menu)) throw new Error("PanelWidget requires a PopupMenu");
      this.panel = new PanelWidget(settings, openPreferences, onRefresh, () => menu.close());
      menu.addMenuItem(this.panel);
      Main.panel.addToStatusArea(PROVIDER_LIMITS_UUID, this._button, 0, box);
    } catch (error) {
      this._button.destroy();
      throw error;
    }
  }

  destroy(): void {
    this._button.destroy();
  }
}
