import assert from "node:assert/strict";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

import { unknownCommands } from "../../scripts/doc-commands.mjs";
import { inspectMarkdown, parseLink } from "../../scripts/link-checks.mjs";
import { markdownFiles } from "../../scripts/markdown-files.mjs";
import { classifyRemote } from "../../scripts/remote-link-checks.mjs";

test("the command checker rejects an unknown script", () => {
  assert.deepEqual(
    unknownCommands("npm test\nnpm run typo\nnpm run toString", { test: "jasmine" }),
    ["toString", "typo"],
  );
});

test("a linked image contributes both URLs and reference links retain their destinations", () => {
  const input = [
    "## Fixture & heading",
    "## Fixture & heading",
    "[![CI badge](https://example.invalid/image.svg)](https://example.invalid/workflow)",
    "[License][license]",
    "",
    "[license]: <some file.md#fixture--heading-1>",
    "```text",
    "[Ignore example](nowhere.md)",
    "```",
  ].join("\n");
  const { destinations, headings } = inspectMarkdown(input);
  assert.deepEqual(destinations, [
    "https://example.invalid/workflow",
    "https://example.invalid/image.svg",
    "some%20file.md#fixture--heading-1",
  ]);
  assert.ok(headings.has("fixture--heading-1"));
  assert.deepEqual(parseLink(destinations[2]), {
    type: "local",
    path: "some file.md",
    anchor: "fixture--heading-1",
  });
});

test("remote validation confirms HEAD failures with GET and exempts the pending listing", () => {
  const missing = "https://example.invalid/missing";
  const pending = "https://extensions.gnome.org/extension/10340/provider-limits/";
  assert.deepEqual(classifyRemote(missing, 404, "HEAD"), { state: "retry" });
  assert.equal(classifyRemote(missing, 404, "GET").state, "broken");
  assert.equal(classifyRemote(pending, 404, "GET").state, "warning");
  assert.equal(classifyRemote(pending, 410, "GET").state, "broken");
});

test("public Mobile docs join the shared checks without generated Android output", (t) => {
  const root = mkdtempSync(path.join(tmpdir(), "mobile-docs-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const paths = ["api/guide", "android", "android/app/build", "android/.gradle"].map((name) => {
    const dir = path.join(root, name);
    mkdirSync(dir, { recursive: true });
    const file = path.join(dir, "new.md");
    writeFileSync(file, "[Local](missing.md)\nnpm run typo");
    return file;
  });
  assert.deepEqual(markdownFiles(root), paths.slice(0, 2));
});

const read = (file) => readFileSync(new URL("../../" + file, import.meta.url), "utf8");

test("Mobile setup instructions review sharing before enabling the server", () => {
  for (const file of [
    "README.md",
    "api/gnome-release.md",
    "api/remote-monitoring.md",
    "android/README.md",
    "android/RELEASE_NOTES.md",
  ]) {
    const guide = read(file);
    const visibility = guide.indexOf("**Show on mobile**");
    const enable = guide.indexOf("**Enable Mobile server**");
    assert.ok(visibility >= 0 && visibility < enable, file);
  }
});

test("both Mobile clients and the landing page link to the same versioned setup guide", () => {
  const desktop = read("src/ui/prefs/mobile-page.ts");
  const android = read(
    "android/app/src/main/java/com/franciscoknebel/providerlimits/ui/settings/SettingsScreen.kt",
  );
  const guidePath = /\/blob\/[0-9a-f]{40}\/api\/remote-monitoring\.md/;
  const guide = desktop.match(guidePath)?.[0];
  assert.ok(guide);
  assert.equal(android.match(guidePath)?.[0], guide);
  assert.equal(read("pages/index.html").match(guidePath)?.[0], guide);
});

test("the initialized docs submodule includes the Mobile design records", (t) => {
  if (!existsSync(new URL("../../docs/.git", import.meta.url))) {
    t.skip("Private docs submodule is not initialized");
    return;
  }
  const records = ["adr/0025-opt-in-read-only-http-api.md", "plans/mobile-remote-monitoring.md"];
  const missing = records.filter(
    (file) => !existsSync(new URL("../../docs/" + file, import.meta.url)),
  );
  assert.deepEqual(missing, [], "Missing Mobile design records in the docs submodule");
});
