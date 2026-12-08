import assert from "node:assert/strict";
import { test } from "node:test";

import { unknownCommands } from "../../scripts/doc-commands.mjs";
import { inspectMarkdown, parseLink } from "../../scripts/link-checks.mjs";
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
