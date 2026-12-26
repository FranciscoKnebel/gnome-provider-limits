import { readFile } from "node:fs/promises";
import { test } from "node:test";

import { assert, load } from "./node-harness.mjs";

function StubClass() {}

test("Language override selects the catalog, falls back to system and resets a missing selection", async () => {
  const translations = load("src/helpers/gettext.ts", {
    GLib: {
      get_language_names: () => ["de", "en"],
      build_filenamev: (parts) => parts.join("/"),
    },
    Gio: {
      _promisify() {},
      File: {
        prototype: {},
        new_for_path: (path) => ({ load_contents_async: async () => [await readFile(path)] }),
      },
    },
  });
  await translations.configureTranslations("dist", "pt_BR");
  assert.equal(translations.gettext("Settings"), "Configurações");
  await translations.configureTranslations("dist", "");
  assert.equal(translations.gettext("Settings"), "Einstellungen");
  const { default: K } = load("src/extension.ts", {
    Extension: StubClass,
    GLib: {
      build_filenamev: (parts) => parts.join("/"),
      file_test: () => false,
      FileTest: { EXISTS: 1 },
    },
    clearSqliteCache() {},
  });
  const extension = new K();
  let selected = "missing";
  extension.getSettings = () => ({
    get_string: () => selected,
    set_string: (_key, value) => {
      selected = value;
    },
  });
  extension._selfHealLanguage(extension.getSettings());
  extension.disable();
  assert.equal(selected, "");
});
