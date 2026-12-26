import { readFileSync } from "node:fs";

export const LANGUAGE_SENTINEL = "LANGUAGE_NAME";

export function readLinguas(path) {
  return readFileSync(path, "utf8")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"));
}

export function readPoEntries(path) {
  const entries = new Map();
  let current = null;
  let field = null;
  let fuzzy = false;

  function flush() {
    if (!current) return;
    // msgfmt omits fuzzy entries. Keep the key for template and completeness checks.
    entries.set(current.msgid, fuzzy || !current.msgstr.trim() ? "" : current.msgstr);
    current = null;
    field = null;
    fuzzy = false;
  }

  for (const raw of readFileSync(path, "utf8").split("\n")) {
    const line = raw.trim();
    if (!line) {
      flush();
    } else if (line.startsWith("#,")) {
      flush();
      fuzzy ||= line
        .slice(2)
        .split(",")
        .some((flag) => flag.trim() === "fuzzy");
    } else if (line.startsWith('"') && current) {
      current[field] += JSON.parse(line);
    } else if (/^msgid\s/.test(line)) {
      flush();
      current = { msgid: JSON.parse(line.slice(5)), msgstr: "" };
      field = "msgid";
    } else if (/^msgstr\s/.test(line) && current) {
      current.msgstr = JSON.parse(line.slice(6));
      field = "msgstr";
    }
  }
  flush();
  return entries;
}
