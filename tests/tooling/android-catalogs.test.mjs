import assert from "node:assert/strict";
import { test } from "node:test";

import { catalogFixture } from "./i18n-fixture.mjs";

const label = (text) => `<resources><string name="next">${text}</string></resources>`;
const catalog = (text) =>
  'msgid ""\nmsgstr "Content-Type: text/plain; charset=UTF-8\\n"\n\n' +
  'msgid "LANGUAGE_NAME"\nmsgstr "Example"\n\n' +
  `msgid "Next & last"\nmsgstr "${text}"\n`;

test("Android labels must match the template and each active translation", (t) => {
  const { write, check } = catalogFixture(t);
  write("src/po/LINGUAS", "en\npt_BR\n");
  write("src/po/en.po", catalog("Next & last"));
  write("src/po/pt_BR.po", catalog("Próximo e último"));
  write("src/po/gnome-provider-limits.pot", catalog(""));
  write("android/app/src/main/res/values/strings.xml", label("Next &amp; last"));
  const translated = "android/app/src/main/res/values-pt-rBR/strings.xml";
  write(translated, label("Próximo e último"));
  const valid = check();
  assert.equal(valid.status, 0, valid.stderr);

  for (const blank of ["", "   "]) {
    write(translated, label(blank));
    write("src/po/pt_BR.po", catalog(blank));
    const empty = check();
    assert.equal(empty.status, 1);
    assert.match(empty.stderr, /"next".*pt_BR\.po/);
  }

  write("src/po/pt_BR.po", catalog("Próximo e último"));
  write(translated, label("Próximo"));
  write("src/po/gnome-provider-limits.pot", catalog("").replace("Next & last", "Old label"));
  const drift = check("--verbose");
  assert.equal(drift.status, 1);
  assert.match(drift.stdout, /en\.po: complete/);
  assert.doesNotMatch(drift.stdout, /pt_BR\.po: complete|\.pot: in sync/);
  assert.match(drift.stderr, /"next".*pt_BR\.po/);
  assert.match(drift.stderr, /"next".*template/);
});
