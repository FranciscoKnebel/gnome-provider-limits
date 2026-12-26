import { setImmediate } from "node:timers/promises";

import { load, timers } from "./node-harness.mjs";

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
    RemoteApiController: class {
      constructor(_settings, _path, source) {
        snapshot = source.readSnapshot;
      }
      start() {}
      destroy() {}
    },
    GLib: { ...glib, getenv: () => null, build_filenamev: (parts) => parts.join("/") },
    ProviderLimitsIndicator: class {
      constructor(box, indicatorSettings, _path, openPreferences, refresh) {
        this.box = box;
        this.panel = stubs.PanelWidget
          ? new stubs.PanelWidget(indicatorSettings, openPreferences, refresh)
          : { setRunning() {}, render() {} };
        this.statusBar = stubs.StatusBarWidget
          ? new stubs.StatusBarWidget(indicatorSettings)
          : { render() {} };
      }
      destroy() {}
    },
    ...stubs,
  });
  const extension = new ExtensionClass();
  extension.enable();
  t.after(() => extension.disable());
  await setImmediate();

  return snapshot;
}
