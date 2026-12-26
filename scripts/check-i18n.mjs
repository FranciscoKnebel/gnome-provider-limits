#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { join, relative } from "node:path";
import { argv, exit } from "node:process";
import { fileURLToPath } from "node:url";

import { LANGUAGE_SENTINEL, readLinguas, readPoEntries } from "./po.mjs";

const SRC_DIR = fileURLToPath(new URL("../src", import.meta.url));
const PO_DIR = join(SRC_DIR, "po");
const LINGUAS_PATH = join(PO_DIR, "LINGUAS");
const TEMPLATE = "gnome-provider-limits.pot";

const VERBOSE = argv.slice(2).includes("-v") || argv.slice(2).includes("--verbose");

const MSGFMT_AVAILABLE = spawnSync("msgfmt", ["--version"], { encoding: "utf-8" }).status === 0;

function msgfmtErrors(file) {
  const result = spawnSync("msgfmt", ["--check", "-o", "/dev/null", "--", file], {
    encoding: "utf-8",
  });
  if (result.status === 0) return null;
  return (result.stderr || "").trim() || `msgfmt exited with status ${result.status}`;
}

function walk(dir) {
  const entries = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      if (name !== "node_modules") entries.push(...walk(full));
    } else if (name.endsWith(".ts") && !name.endsWith(".d.ts")) {
      entries.push(full);
    }
  }
  return entries;
}

const literal = String.raw`\s*(["'])((?:\\.|(?!\1)[^\\\r\n])+)\1`;
const translated = new RegExp(String.raw`\b(?:(?:_|tr|t)\s*\(|label\s*:)${literal}`, "g");
const healthLabels = new RegExp(
  String.raw`\b(?:(?:\w+_TAG|CACHED_LABEL)\s*=|(?:card|overview)\s*:)${literal}`,
  "g",
);

function decodeLiteral(text) {
  return text.replace(/\\(?:u([0-9a-fA-F]{4})|x([0-9a-fA-F]{2})|(.))/g, (_, unicode, hex, ch) => {
    if (unicode || hex) return String.fromCodePoint(parseInt(unicode ?? hex, 16));
    return { n: "\n", t: "\t", r: "\r", b: "\b", f: "\f", v: "\v", 0: "\0" }[ch] ?? ch;
  });
}

function extractStrings() {
  const source = new Map();
  for (const file of walk(SRC_DIR)) {
    const code = readFileSync(file, "utf8");
    const rel = relative(SRC_DIR, file);
    const patterns =
      rel === join("ui", "providerHealth.ts") ? [translated, healthLabels] : [translated];
    for (const pattern of patterns) {
      for (const match of code.matchAll(pattern)) {
        const key = decodeLiteral(match[2]);
        if (source.has(key) || (pattern === healthLabels && key === "…")) continue;
        const line = code.slice(0, match.index).split("\n").length;
        source.set(key, `"${match[2]}"  (${rel}:${line})`);
      }
    }
  }
  return source;
}

if (!existsSync(LINGUAS_PATH)) {
  console.error(
    `❌ ${relative("", LINGUAS_PATH)} not found. Create it with one locale code per line.`,
  );
  exit(1);
}
const linguas = readLinguas(LINGUAS_PATH);
const source = extractStrings();

function readAndroidLabels() {
  const result = spawnSync(
    "python3",
    [join(SRC_DIR, "../scripts/android-strings.py"), ...linguas],
    {
      encoding: "utf8",
    },
  );
  if (result.status !== 0) throw result.error ?? new Error(result.stderr);
  return JSON.parse(result.stdout);
}

const android = readAndroidLabels();

function checkAndroidLabels(entries, code, report) {
  for (const [name, label] of Object.entries(android.en)) {
    const translation = entries.get(label);
    if (
      !label.trim() ||
      !entries.has(label) ||
      (code && (!translation || translation !== android[code][name]))
    ) {
      report(
        `Android string "${name}" is missing or inconsistent in ${code ? code + ".po" : "the template"}`,
      );
    }
  }
}

function placeholders(text) {
  return (text.match(/%[sd]/g) ?? []).toSorted().join(" ");
}

function checkSource(entries, { template, draft }, report) {
  const missing = [];
  const empty = [];
  const mismatches = [];
  for (const [id, location] of source) {
    const text = entries.get(id);
    if (text === undefined) missing.push(location);
    else if (!template) {
      if (!text) empty.push(`"${id}"`);
      else if (placeholders(id) !== placeholders(text)) mismatches.push(`"${id}"`);
    }
  }

  const sentinelMissing = !template && !entries.get(LANGUAGE_SENTINEL);
  if (draft) {
    if (missing.length || empty.length || mismatches.length || sentinelMissing) {
      let line = `${missing.length} missing, ${empty.length} empty or fuzzy`;
      if (mismatches.length) line += `, ${mismatches.length} placeholder mismatches`;
      if (sentinelMissing) line += ", Language Sentinel missing, empty or fuzzy";
      report(line);
    }
    return;
  }

  const list = (items, reason) => {
    if (items.length) report(`${items.length} string(s) ${reason}:\n   • ${items.join("\n   • ")}`);
  };
  list(missing, template ? "drifted from source" : "missing");
  list(empty, "with empty or fuzzy msgstr");
  list(mismatches, "with mismatched placeholders");
  if (sentinelMissing)
    report(`missing, empty or fuzzy Language Sentinel (msgid "${LANGUAGE_SENTINEL}")`);
}

let exitCode = 0;

function checkCatalog(name, { code, draft = false } = {}) {
  const path = join(PO_DIR, name);
  const template = name === TEMPLATE;
  const label = draft ? `${name} (draft)` : name;
  let failed = false;
  function report(message) {
    failed = true;
    if (draft) {
      console.warn(`⚠ ${label}: ${message} (non-blocking)`);
    } else {
      console.error(`❌ ${label}: ${message}`);
      exitCode = 1;
    }
  }

  if (!existsSync(path)) {
    report(`file not found at ${path}`);
    return;
  }
  let entries;
  try {
    entries = readPoEntries(path);
  } catch (error) {
    report(`cannot parse catalog: ${error.message}`);
    return;
  }

  checkSource(entries, { template, draft }, report);
  if (!draft) checkAndroidLabels(entries, code, report);
  if (MSGFMT_AVAILABLE) {
    const errors = msgfmtErrors(path);
    if (errors) report(`msgfmt rejected the catalog:\n${errors}`);
  }

  if (VERBOSE && !failed) {
    if (!draft)
      console.log(`✓ ${name}: ${template ? "in sync" : "complete"} (${entries.size} msgids)`);
    if (MSGFMT_AVAILABLE) console.log(`✓ ${label}: msgfmt syntax/format check passed`);
  }
}

checkCatalog(TEMPLATE);
for (const code of linguas) checkCatalog(`${code}.po`, { code });

const active = new Set(linguas.map((code) => `${code}.po`));
for (const name of readdirSync(PO_DIR)) {
  if (name.endsWith(".po") && !active.has(name)) checkCatalog(name, { draft: true });
}

if (!MSGFMT_AVAILABLE) {
  console.warn("⚠ msgfmt not found; skipping catalog syntax/format validation (install gettext).");
}
if (exitCode === 0 && VERBOSE) {
  console.log(
    `\n✓ i18n check passed (${source.size} unique strings, ${linguas.length} language(s))`,
  );
}

exit(exitCode);
