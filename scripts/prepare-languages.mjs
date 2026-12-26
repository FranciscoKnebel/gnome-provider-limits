import { execFileSync } from "node:child_process";
import { writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

import { LANGUAGE_SENTINEL, readLinguas, readPoEntries } from "./po.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");
const PO_DIR = join(ROOT, "src", "po");
const DIST_LOCALE = join(ROOT, "dist", "locale");
const LINGUAS_PATH = join(PO_DIR, "LINGUAS");
const DOMAIN = "gnome-provider-limits";

const linguas = readLinguas(LINGUAS_PATH);
const languages = [];

for (const code of linguas) {
  const poPath = join(PO_DIR, `${code}.po`);
  const moPath = join(DIST_LOCALE, code, "LC_MESSAGES", `${DOMAIN}.mo`);
  if (!existsSync(poPath)) {
    console.error(`✗ ${code}.po not found in LINGUAS`);
    process.exit(1);
  }
  const entries = readPoEntries(poPath);
  const name = entries.get(LANGUAGE_SENTINEL);
  if (!name) {
    console.error(
      `✗ ${code}.po missing Language Sentinel (msgid "${LANGUAGE_SENTINEL}" must be non-blank and not fuzzy)`,
    );
    process.exit(1);
  }
  execFileSync(process.execPath, ["scripts/compile-mo.mjs", poPath, moPath], {
    stdio: "inherit",
    cwd: ROOT,
  });
  languages.push({ code, name });
}

const outPath = join(DIST_LOCALE, "languages.json");
mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, JSON.stringify(languages, null, 2) + "\n");
console.log(
  `✓ ${languages.length} language(s): ${languages.map((l) => l.code).join(", ")} → ${outPath}`,
);
