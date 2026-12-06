import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

import { PROVIDER_NAMES, SCHEMA_ID } from "../src/constants.js";
import { MONITOR_KEYS } from "../src/helpers/monitor-identity.js";
import { defaultValuesFor } from "../src/readers/fields.js";

const SRC_DIR = fileURLToPath(new URL("../../src", import.meta.url));
const SCHEMA_PATH = fileURLToPath(
  new URL(
    "../../src/schemas/org.gnome.shell.extensions.gnome-provider-limits.gschema.xml",
    import.meta.url,
  ),
);

const PROVIDER_KEY_SUFFIXES = [
  "enabled",
  "display-name",
  "display-name-short",
  "cli-path",
  "status-fields",
  "panel-fields",
] as const;

const GLOBAL_KEYS = [
  "settings-version",
  "monitor-order",
  "mobile-server-enabled",
  "mobile-bind",
  "mobile-port",
  "mobile-server-id",
  "mobile-pairing-code",
  "mobile-pairing-expires-at",
  "mobile-pairing-address",
  "mobile-device-order",
  "providers-order",
  "language",
  "status-bar-position",
  "status-bar-style",
  "panel-style",
  "refresh-short-interval-seconds",
  "refresh-long-interval-seconds",
  "refresh-stable-reads-threshold",
] as const;

// The suffix scan also matches non-key template literals, such as the SQLite
// sidecar paths in helpers/sqlite.ts. Those spell file names, not schema keys,
// so they are accepted here; any other suffix must be a provider key suffix.
const DEVICE_KEYS = ["name", "platform", "app-version", "token-hash", "created-at", "last-seen-at"];

const NON_KEY_TEMPLATE_SUFFIXES = ["wal", "shm", "journal"] as const;

function walkTsFiles(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...walkTsFiles(full));
    } else if (entry.name.endsWith(".ts") && !entry.name.endsWith(".d.ts")) {
      files.push(full);
    }
  }
  return files;
}

function readSchema(): { xml: string; keys: Set<string> } {
  const xml = readFileSync(SCHEMA_PATH, "utf-8");
  const keys = new Set<string>();
  for (const match of xml.matchAll(/<key\s+name="([^"]+)"/g)) keys.add(match[1]);
  return { xml, keys };
}

function literalKeysUsedInSource(): Set<string> {
  const keys = new Set<string>();
  const accessor = /\b(?:get|set)_(?:string|boolean|int|strv)\(\s*"([^"]+)"\s*\)/g;
  const changed = /changed::([a-z0-9-]+)["'`]/g;
  for (const file of walkTsFiles(SRC_DIR)) {
    const code = readFileSync(file, "utf-8");
    for (const match of code.matchAll(accessor)) keys.add(match[1]);
    for (const match of code.matchAll(changed)) keys.add(match[1]);
  }
  return keys;
}

function templateKeySuffixesUsedInSource(): { suffix: string; file: string }[] {
  const found: { suffix: string; file: string }[] = [];
  const template = /\$\{[^}]*\}-([a-z0-9][a-z0-9-]*)/g;
  for (const file of walkTsFiles(SRC_DIR)) {
    const code = readFileSync(file, "utf-8");
    for (const match of code.matchAll(template)) {
      found.push({ suffix: match[1], file: relative(SRC_DIR, file) });
    }
  }
  return found;
}

function schemaDefaultArray(xml: string, key: string): string[] {
  const match = xml.match(
    new RegExp(`<key name="${key}"[^>]*>\\s*<default>(\\[[^\\]]*\\])</default>`),
  );
  if (!match?.[1]) throw new Error(`missing default for ${key}`);
  const parsed: unknown = JSON.parse(match[1].replace(/'/g, '"'));
  if (!Array.isArray(parsed) || parsed.some((value) => typeof value !== "string")) {
    throw new Error(`invalid default array for ${key}`);
  }
  return parsed;
}

describe("GSettings schema keys", () => {
  const providerKeys = PROVIDER_NAMES.flatMap((name) =>
    PROVIDER_KEY_SUFFIXES.map((suffix) => `${name}-${suffix}`),
  );
  const allowedKeys = new Set<string>([
    ...providerKeys,
    ...MONITOR_KEYS,
    ...GLOBAL_KEYS,
    ...DEVICE_KEYS,
  ]);
  const { xml, keys: declaredKeys } = readSchema();

  it("reads the schema for the extension id", () => {
    expect(xml).toContain(`id="${SCHEMA_ID}"`);
  });

  it("declares a pathless relocatable monitor schema", () => {
    expect(xml).toContain(`<schema id="${SCHEMA_ID}.monitor">`);
    const monitorSchema = xml.slice(xml.indexOf(`${SCHEMA_ID}.monitor`));
    expect(monitorSchema).not.toContain("path=");
  });

  it("declares every per-provider key", () => {
    const missing = providerKeys.filter((key) => !declaredKeys.has(key));
    expect(missing)
      .withContext(`missing provider keys: ${missing.join(", ")}`)
      .toEqual([]);
  });

  it("declares every literal key used in src/", () => {
    const undeclared = [...literalKeysUsedInSource()]
      .filter((key) => !declaredKeys.has(key))
      .toSorted();
    expect(undeclared)
      .withContext(`keys used in src/ but missing from the schema: ${undeclared.join(", ")}`)
      .toEqual([]);
  });

  it("uses only known provider key suffixes in template literals", () => {
    const known = new Set<string>([...PROVIDER_KEY_SUFFIXES, ...NON_KEY_TEMPLATE_SUFFIXES]);
    const unknown = templateKeySuffixesUsedInSource().filter(({ suffix }) => !known.has(suffix));
    const named = unknown.map(({ suffix, file }) => `${suffix} (${file})`);
    expect(named)
      .withContext(`template keys with unknown suffixes: ${named.join(", ")}`)
      .toEqual([]);
  });

  it("declares no keys outside the settings allowlist", () => {
    const unexpected = [...declaredKeys].filter((key) => !allowedKeys.has(key)).toSorted();
    expect(unexpected)
      .withContext(`schema keys outside the provider/global allowlist: ${unexpected.join(", ")}`)
      .toEqual([]);
  });

  it("declares every allowlisted key", () => {
    const missing = [...allowedKeys].filter((key) => !declaredKeys.has(key)).toSorted();
    expect(missing)
      .withContext(`allowlisted keys missing from the schema: ${missing.join(", ")}`)
      .toEqual([]);
  });

  it("keeps legacy field defaults in parity with PROVIDER_DEFAULTS", () => {
    for (const provider of PROVIDER_NAMES) {
      const values = defaultValuesFor(provider);
      expect(schemaDefaultArray(xml, `${provider}-status-fields`))
        .withContext(`${provider} status fields`)
        .toEqual([...values.statusFields]);
      expect(schemaDefaultArray(xml, `${provider}-panel-fields`))
        .withContext(`${provider} panel fields`)
        .toEqual([...values.panelFields]);
    }
  });
});
