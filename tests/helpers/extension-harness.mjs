import { setImmediate } from "node:timers/promises";

import { load, timers } from "./node-harness.mjs";

class Actor {
  add_child() {}
}

export async function enableExtension(t, { settings, glib = timers(), ...stubs }) {
  let snapshot;
  const { default: ExtensionClass } = load("src/extension.ts", {
    Extension: class {
      path = "/test";
      metadata = { version: 1 };
      getSettings() {
        return settings;
      }
    },
    configureTranslations: async () => {},
    Main: { panel: { addToStatusArea() {} } },
    RemoteApiController: class {
      constructor(_settings, _path, source) {
        snapshot = source.readSnapshot;
      }
      start() {}
      destroy() {}
    },
    GObject: { registerClass: (klass) => klass },
    Gio: { icon_new_for_string: () => null },
    GLib: { ...glib, getenv: () => null, build_filenamev: (parts) => parts.join("/") },
    St: { Icon: Actor, BoxLayout: Actor },
    PanelMenu: {
      Button: class extends Actor {
        constructor(...args) {
          super();
          this._init(...args);
        }
        _init() {
          this.menu = { addMenuItem() {} };
        }
        destroy() {}
      },
    },
    PanelWidget: class {
      setRunning() {}
      render() {}
    },
    StatusBarWidget: class {
      render() {}
    },
    ...stubs,
  });
  const extension = new ExtensionClass();
  extension.enable();
  t.after(() => extension.disable());
  await setImmediate();

  return snapshot;
}
