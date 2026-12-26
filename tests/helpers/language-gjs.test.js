import Gettext from "gettext";
import GLib from "gi://GLib";

import { assertEqual, collectResults } from "./assert.js";

export async function run() {
  const { configureTranslations, gettext } = await import("../../dist/helpers/gettext.js");
  const path = GLib.get_current_dir() + "/dist";
  const environment = GLib.getenv("LANGUAGE");
  const defaultLookup = Gettext.gettext("Settings");
  const unrelated = Gettext.dgettext("gnome-shell", "Settings");
  const { results, test } = collectResults();
  await test("Language selection preserves shared gettext and environment", async () => {
    await configureTranslations(path, "pt_BR");
    assertEqual(gettext("Settings"), "Configurações");
    assertEqual(GLib.getenv("LANGUAGE"), environment);
    assertEqual(Gettext.gettext("Settings"), defaultLookup);
    assertEqual(Gettext.dgettext("gnome-shell", "Settings"), unrelated);
    await configureTranslations(path, "");
    assertEqual(GLib.getenv("LANGUAGE"), environment);
    assertEqual(Gettext.gettext("Settings"), defaultLookup);
    assertEqual(Gettext.dgettext("gnome-shell", "Settings"), unrelated);
  });
  return results;
}
