import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";

import { PROVIDER_NAMES, SCHEMA_ID } from "../src/constants.js";
import { MONITOR_KEYS, MONITOR_SCHEMA_ID } from "../src/helpers/monitor-identity.js";
import { defaultValuesFor } from "../src/readers/fields.js";

const SRC_DIR = join(__dirname, "../../src");
const SCHEMA_PATH = join(
  SRC_DIR,
  "schemas/org.gnome.shell.extensions.gnome-provider-limits.gschema.xml",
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
  "mobile-server-status",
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

const DEVICE_SCHEMA_ID = `${SCHEMA_ID}.mobile-device`;
const DEVICE_KEYS = ["name", "platform", "app-version", "token-hash", "created-at", "last-seen-at"];

// The suffix scan also matches SQLite sidecar paths in helpers/sqlite.ts.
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

function readSchemas(xml: string) {
  const elements = xml.replace(/<!--.*?-->/gs, "").matchAll(/<schema\b([^>]*)>(.*?)<\/schema>/gs);
  return [...elements].map(([, attributes, body]) => ({
    id: attributes.match(/\bid="([^"]+)"/)?.[1] ?? "",
    hasPath: /\bpath\s*=/.test(attributes),
    keys: [...body.matchAll(/<key\b[^>]*\bname="([^"]+)"/g)].map(([, key]) => key),
    body,
  }));
}

function literalKeys(code: string): string[] {
  const accessor = /\b(?:get|set)_(?:string|boolean|int|int64|strv)\(\s*["']([^"']+)["']\s*[,)]/g;
  const changed = /changed::([a-z0-9-]+)["'`]/g;
  return [...code.matchAll(accessor), ...code.matchAll(changed)].map(([, key]) => key);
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
  const expected = [
    [SCHEMA_ID, [...GLOBAL_KEYS, ...providerKeys]],
    [MONITOR_SCHEMA_ID, MONITOR_KEYS],
    [DEVICE_SCHEMA_ID, DEVICE_KEYS],
  ] as const;
  const schemas = readSchemas(readFileSync(SCHEMA_PATH, "utf-8"));
  function schema(id: string) {
    const match = schemas.find((entry) => entry.id === id);
    if (!match) throw new Error(`Missing schema ${id}`);
    return match;
  }

  it("declares only the extension, Monitor and mobile device schemas", () => {
    expect(schemas.map(({ id }) => id).toSorted()).toEqual(expected.map(([id]) => id).toSorted());
  });

  for (const [id, keys] of expected) {
    it(`declares exactly the allowlisted keys in ${id}`, () => {
      expect(schema(id).keys.toSorted()).toEqual([...keys].toSorted());
    });
  }

  for (const id of [MONITOR_SCHEMA_ID, DEVICE_SCHEMA_ID]) {
    it(`keeps ${id} relocatable`, () => {
      expect(schema(id).hasPath).toBeFalse();
    });
  }

  it("declares every literal key used in src/", () => {
    const declaredKeys = new Set(schemas.flatMap(({ keys }) => keys));
    const used = new Set(
      walkTsFiles(SRC_DIR).flatMap((file) => literalKeys(readFileSync(file, "utf-8"))),
    );
    const undeclared = [...used].filter((key) => !declaredKeys.has(key)).toSorted();
    expect(undeclared)
      .withContext(`keys used in src/ but missing from the schema: ${undeclared.join(", ")}`)
      .toEqual([]);
  });

  it("detects misspelled write-only keys and both int64 accessors", () => {
    const keys = literalKeys(`
      settings.set_boolean("enabeld", true);
      settings.set_int64("mobile-pairing-expirs-at", now);
      settings.get_int64("last-seen-at");
    `);
    expect(keys).toEqual(["enabeld", "mobile-pairing-expirs-at", "last-seen-at"]);
  });

  it("uses only known provider key suffixes in template literals", () => {
    const known = new Set<string>([...PROVIDER_KEY_SUFFIXES, ...NON_KEY_TEMPLATE_SUFFIXES]);
    const unknown = templateKeySuffixesUsedInSource().filter(({ suffix }) => !known.has(suffix));
    const named = unknown.map(({ suffix, file }) => `${suffix} (${file})`);
    expect(named)
      .withContext(`template keys with unknown suffixes: ${named.join(", ")}`)
      .toEqual([]);
  });

  it("keeps legacy field defaults in parity with PROVIDER_DEFAULTS", () => {
    const xml = schema(SCHEMA_ID).body;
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
