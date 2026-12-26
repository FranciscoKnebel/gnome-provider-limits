import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { catalogFixture } from "./i18n-fixture.mjs";

const header = 'msgid ""\nmsgstr ""\n"Content-Type: text/plain; charset=UTF-8\\n"\n\n';
const template = "src/po/gnome-provider-limits.pot";
const active = "src/po/en.po";
const entry = (id, text = id) => `msgid ${JSON.stringify(id)}\nmsgstr ${JSON.stringify(text)}\n`;
const sentinel = entry("LANGUAGE_NAME", "English");
const hasMsgfmt = spawnSync("msgfmt", ["--version"]).status === 0;

test("a malformed draft is advisory while the same active translation is fatal", (t) => {
  const { write, check } = catalogFixture(t);
  const broken = header + sentinel + 'msgid "Label"\nmsgstr "unfinished';
  write(template, header);
  write(active, header + sentinel);
  write("src/po/it.po", broken);
  const draft = check();
  assert.equal(draft.status, 0, draft.stderr);
  assert.match(draft.stderr, /it\.po \(draft\).*non-blocking/);

  write(active, broken);
  const invalid = check("-v");
  assert.equal(invalid.status, 1);
  assert.match(invalid.stderr, /en\.po/);
  assert.doesNotMatch(invalid.stdout, /en\.po: complete/);
});

test("Provider health tags and badge labels are required in the template and active catalogs", (t) => {
  const { write, check } = catalogFixture(t);
  const source = "src/ui/providerHealth.ts";
  write(source, readFileSync(new URL("../../" + source, import.meta.url)));
  write(template, header);
  write(active, header + sentinel);
  const result = check("--verbose");
  assert.equal(result.status, 1);
  assert.match(result.stderr, /\.pot: .*drifted from source/);
  assert.match(result.stderr, /en\.po: .*missing/);
  assert.doesNotMatch(result.stderr, /draft|non-blocking/);
  assert.doesNotMatch(result.stdout, /en\.po: complete|\.pot: in sync/);
  for (const key of ["(partial)", "(error)", "(unavailable)", "Live", "OK"]) {
    assert.equal(result.stderr.split(`"${key}"  (ui/providerHealth.ts:`).length - 1, 2, key);
  }
});

test("fuzzy and blank translations fail for active languages and warn for drafts", (t) => {
  const { write, check } = catalogFixture(t);
  write("src/ui.ts", 't("Display language"); tr("Settings"); _("Next");');
  write(
    template,
    header + entry("Display language", "") + entry("Settings", "") + entry("Next", ""),
  );
  const catalog =
    header +
    sentinel +
    "#, no-c-format, fuzzy\n" +
    entry("Display language") +
    entry("Settings", "   ") +
    entry("Next", " Next ");
  write(active, catalog);
  write("src/po/it.po", catalog);
  const result = check("-v");
  assert.equal(result.status, 1);
  assert.match(result.stderr, /"Display language"/);
  assert.match(result.stderr, /"Settings"/);
  assert.doesNotMatch(result.stderr, /"Next"|Language Sentinel/);
  assert.match(result.stderr, /it\.po \(draft\)/);
  assert.doesNotMatch(result.stdout, /en\.po: complete/);
});

test("both commands reject blank or fuzzy Language Sentinels", (t) => {
  const { write, check, prepare } = catalogFixture(t);
  write(template, header);
  for (const invalid of [entry("LANGUAGE_NAME", "   "), "#, fuzzy\n" + sentinel]) {
    write(active, header + invalid);
    for (const run of [check, prepare]) {
      const result = run();
      assert.equal(result.status, 1);
      assert.match(result.stderr, /en\.po.*Language Sentinel/);
    }
  }
});

test("extension placeholders must keep their types and counts", (t) => {
  const { write, check } = catalogFixture(t);
  const cases = [
    ["QR expires in %s", "QR expires soon"],
    ["%d of %d devices paired", "%d devices paired"],
    ["Listening on port %d", "Listening on port %s"],
    ["Paired %s", "Paired %s %s"],
  ];
  write("src/ui.ts", cases.map(([id]) => `_(${JSON.stringify(id)});`).join("\n"));
  write(template, header + cases.map(([id]) => entry(id, "")).join(""));
  write(active, header + sentinel + cases.map(([id, text]) => entry(id, text)).join(""));
  const result = check();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /placeholder/);
  for (const [id] of cases) assert.ok(result.stderr.includes(id), id);
});

test("escaped source literals and literal Field percentages work in a path containing spaces", (t) => {
  const { write, check } = catalogFixture(t, "provider i18n ");
  write(
    "src/ui.ts",
    String.raw`
    _("Use \"this\"");
    tr('It\'s here');
    t("literal \\n and \\u0061");
    const field = { label: "Used % (5h window)" };
  `,
  );
  const strings = [
    'Use "this"',
    "It's here",
    "literal \\n and \\u0061",
    "Used % (5h window)",
    "%1$s left",
  ];
  write(template, header + strings.map((id) => entry(id, "")).join(""));
  write(active, header + sentinel + strings.map((id) => entry(id)).join(""));
  write(
    "android/app/src/main/res/values/strings.xml",
    '<resources><string name="remaining">%1$s left</string></resources>',
  );
  const result = check("-v");
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /4 unique strings/);
});

test("msgfmt errors suppress the complete message", { skip: !hasMsgfmt }, (t) => {
  const { write, check } = catalogFixture(t);
  write(template, header);
  write(active, header + sentinel + sentinel);
  const result = check("-v");
  assert.equal(result.status, 1);
  assert.match(result.stderr, /en\.po: msgfmt rejected/);
  assert.doesNotMatch(result.stdout, /en\.po: complete/);
});

test("a multiline Language Sentinel is decoded exactly once at EOF", { skip: !hasMsgfmt }, (t) => {
  const { cwd, write, prepare } = catalogFixture(t);
  write(active, header + 'msgid ""\n"LANGUAGE_"\n"NAME"\nmsgstr ""\n" Example"\n"\\\\nName "');
  const result = prepare();
  assert.equal(result.status, 0, result.stderr);
  const manifest = JSON.parse(readFileSync(join(cwd, "dist/locale/languages.json"), "utf8"));
  assert.deepEqual(manifest, [{ code: "en", name: " Example\\nName " }]);
});
