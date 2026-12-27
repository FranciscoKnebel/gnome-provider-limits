import Adw from "gi://Adw";
import Gio from "gi://Gio";
import GLib from "gi://GLib";
import Gtk from "gi://Gtk?version=4.0";

import { removeProfile, saveProfile } from "../../helpers/collector-profile.js";
import { usageMode, type MonitorConfig } from "../../helpers/monitor-identity.js";
import { expandHomePath } from "../../helpers/paths.js";
import { gettext as _ } from "./gettext.js";

function pathRow(title: string, folder: boolean, cancellable: Gio.Cancellable): Adw.EntryRow {
  const row = new Adw.EntryRow({ title });
  const choose = new Gtk.Button({
    icon_name: "folder-open-symbolic",
    tooltip_text: title,
    valign: Gtk.Align.CENTER,
  });
  choose.add_css_class("flat");
  choose.connect("clicked", () => {
    const parent = row.get_root();
    if (!(parent instanceof Gtk.Window)) return;
    const dialog = new Gtk.FileDialog({ title });
    const selected = (_dialog: Gtk.FileDialog | null, result: Gio.AsyncResult) => {
      try {
        const file = folder ? dialog.select_folder_finish(result) : dialog.open_finish(result);
        if (!cancellable.is_cancelled() && row.visible) row.text = file.get_path() ?? "";
      } catch {
        // Closing the chooser keeps the current entry.
      }
    };
    if (folder) dialog.select_folder(parent, cancellable, selected);
    else dialog.open(parent, cancellable, selected);
  });
  row.add_suffix(choose);
  return row;
}

function localPath(row: Adw.EntryRow): string {
  return expandHomePath(row.text.trim(), GLib.get_home_dir());
}

function button(label: string) {
  return new Gtk.Button({ label, valign: Gtk.Align.CENTER });
}

export function addCollectorSetup(
  parent: Adw.ExpanderRow,
  settings: Gio.Settings,
  monitor: MonitorConfig,
  stateRow: Adw.EntryRow,
): () => void {
  const { id, provider } = monitor;
  const lifetime = new Gio.Cancellable();
  const heading = new Adw.ActionRow({ title: _("Automatic collection"), use_markup: false });
  const setup = button(_("Set up"));
  const remove = button(_("Remove setup"));
  heading.add_suffix(setup);
  heading.add_suffix(remove);
  const file = pathRow(_("CSV or JSON file"), false, lifetime);
  const project = pathRow(_("Trusted project with @cursor/sdk"), true, lifetime);
  const node = pathRow(_("Node.js executable"), false, lifetime);
  const agent = new Adw.EntryRow({ title: _("Agent ID") });
  const email = new Adw.EntryRow({ title: _("Team member email") });
  const key = new Adw.PasswordEntryRow({ title: _("API key") });
  const action = new Adw.ActionRow();
  const apply = button(_("Save and enable"));
  apply.add_css_class("suggested-action");
  action.add_suffix(apply);
  const entries = [file, project, node, agent, email, key];
  for (const row of [heading, ...entries, action]) parent.add_row(row);
  let pending: Gio.Cancellable | null = null;
  let editing = false;
  const mode = () => usageMode(settings.get_string("usage-mode"));

  function render(edit = false) {
    pending?.cancel();
    pending = null;
    editing = edit;
    const source = mode();
    const value = source === "manual" ? "" : settings.get_string("collector-" + source);
    stateRow.visible = !edit && !value;
    heading.visible = source !== "manual";
    setup.label = edit ? _("Cancel") : value ? _("Replace") : _("Set up");
    remove.visible = !!value && !edit;
    action.visible = edit;
    apply.sensitive = true;
    apply.label = settings.get_boolean("enabled") ? _("Save and enable") : _("Save setup");
    for (const entry of entries) entry.text = "";
    file.visible = edit && source === "export";
    project.visible = node.visible = agent.visible = edit && source === "sdk";
    email.visible = edit && source === "enterprise";
    key.visible = edit && source !== "export";
    if (file.visible) file.text = value;
    if (node.visible) node.text = GLib.find_program_in_path("node") ?? "";
    heading.subtitle = value
      ? _("Configured. Collection runs while this Monitor and the extension are enabled.")
      : _("Set up automatic collection or use a separately started collector.");
    if (edit)
      heading.subtitle =
        source === "export"
          ? _("Only this local file will be watched.")
          : _(
              "Requires systemd 256 or later. Only use trusted software. The configuration is encrypted for this user.",
            );
    action.title = source === "export" ? _("Check every 10 seconds") : _("Check every 5 minutes");
  }

  async function save() {
    const source = mode();
    if (source === "manual" || pending) return;
    const setting = "collector-" + source;
    if (source === "export") {
      const path = localPath(file);
      if (!GLib.path_is_absolute(path) || !/\.(csv|json)$/i.test(path)) {
        heading.subtitle = _("Choose a local CSV or JSON file.");
        return;
      }
      if (settings.get_string(setting) === path) render();
      else settings.set_string(setting, path);
      return;
    }

    const account = (source === "sdk" ? agent : email).text.trim();
    if (
      !account ||
      /\s/.test(account) ||
      !key.text.trim() ||
      /\s/.test(key.text.trim()) ||
      (source === "enterprise" && !account.includes("@"))
    ) {
      heading.subtitle = _("Check the account details and API key.");
      return;
    }
    const config: Record<string, string> = { provider };
    if (source === "sdk") {
      config.project = localPath(project);
      config.node = localPath(node);
      if (
        !GLib.path_is_absolute(config.project) ||
        !GLib.file_test(
          config.project + "/node_modules/@cursor/sdk/package.json",
          GLib.FileTest.IS_REGULAR,
        ) ||
        !GLib.path_is_absolute(config.node) ||
        !GLib.file_test(config.node, GLib.FileTest.IS_REGULAR) ||
        !GLib.file_test(config.node, GLib.FileTest.IS_EXECUTABLE)
      ) {
        heading.subtitle = _("Check the SDK project and Node.js executable.");
        return;
      }
      config.PROVIDER_LIMITS_AGENT_ID = account;
      config.PROVIDER_LIMITS_SDK_KEY = key.text.trim();
    } else {
      config.PROVIDER_LIMITS_MEMBER_EMAIL = account;
      config.PROVIDER_LIMITS_ADMIN_KEY = key.text.trim();
    }
    key.text = "";
    const previous = settings.get_string(setting);
    const request = new Gio.Cancellable();
    pending = request;
    apply.sensitive = false;
    try {
      const uuid = await saveProfile(id, source, config, request);
      if (request.is_cancelled() || !settings.set_string(setting, uuid)) {
        removeProfile(id, source, uuid);
        if (!request.is_cancelled()) throw new Error("Cannot save profile");
        return;
      }
      if (!removeProfile(id, source, previous))
        heading.subtitle = _("Could not delete the previous encrypted configuration.");
    } catch {
      if (!request.is_cancelled())
        heading.subtitle = _("Could not save the configuration. Check systemd user credentials.");
    } finally {
      if (pending === request) {
        pending = null;
        apply.sensitive = true;
      }
    }
  }

  setup.connect("clicked", () => render(!editing));
  remove.connect("clicked", () => {
    const source = mode();
    if (source === "manual") return;
    const setting = "collector-" + source;
    const previous = settings.get_string(setting);
    if (source !== "export" && !removeProfile(id, source, previous)) {
      heading.subtitle = _("Could not delete the previous encrypted configuration.");
      return;
    }
    settings.set_string(setting, "");
  });
  apply.connect("clicked", () => {
    void save();
  });
  const signals = ["usage-mode", "collector-export", "collector-sdk", "collector-enterprise"].map(
    (name) => settings.connect(`changed::${name}`, () => render()),
  );
  signals.push(
    settings.connect("changed::enabled", () => {
      apply.label = settings.get_boolean("enabled") ? _("Save and enable") : _("Save setup");
    }),
  );
  render();
  return () => {
    lifetime.cancel();
    pending?.cancel();
    key.text = "";
    for (const signal of signals) settings.disconnect(signal);
  };
}
