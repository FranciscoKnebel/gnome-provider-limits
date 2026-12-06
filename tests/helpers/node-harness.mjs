import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import Module, { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

import ts from "typescript";

export { assert };

const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL("../../", import.meta.url));
const sourceRoot = path.join(root, "src");
const generatedRoot = path.join(root, ".node-harness");

const generic = new Proxy(function HarnessStub() {}, {
  get(target, property) {
    if (property === "prototype") return target.prototype;
    if (property === "name" || property === "length") return target[property];
    return generic;
  },
  apply() {
    return generic;
  },
  construct() {
    return {};
  },
});

const gjsStub = new Proxy(Object.create(null), {
  get(target, property) {
    if (property === "__esModule") return true;
    return generic;
  },
});

function baseName(specifier) {
  if (specifier.startsWith("gi://")) {
    return specifier.slice("gi://".length).split("?")[0];
  }
  const file = specifier.split("/").pop() ?? specifier;
  const stem = file.replace(/\.js$/, "");
  return stem.charAt(0).toUpperCase() + stem.slice(1);
}

function isGjsBoundary(specifier) {
  return specifier.startsWith("gi://") || specifier.startsWith("resource:///");
}

function isGenerated(filename) {
  return typeof filename === "string" && filename.startsWith(generatedRoot + path.sep);
}

function wrapModule(real, specifier, registry) {
  const target = real && typeof real === "object" ? real : {};
  const moduleName = baseName(specifier);
  const injectedModule = registry[moduleName];
  const moduleStub =
    injectedModule && typeof injectedModule === "object"
      ? new Proxy(injectedModule, {
          get(object, property) {
            return property in object ? object[property] : generic;
          },
        })
      : null;
  return new Proxy(target, {
    get(object, property) {
      if (property === "__esModule") return true;
      if (property === "default") return moduleStub ?? object.default ?? generic;
      if (property in registry) return registry[property];
      if (moduleStub && property in moduleStub) return moduleStub[property];
      if (property in object) return object[property];
      return generic;
    },
  });
}

function topLevelNames(sourceText) {
  const sourceFile = ts.createSourceFile(
    "source.ts",
    sourceText,
    ts.ScriptTarget.ES2022,
    true,
    ts.ScriptKind.TS,
  );
  const names = [];
  for (const statement of sourceFile.statements) {
    const modifiers = statement.modifiers ?? [];
    const isExport = modifiers.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword);
    const isDefault = modifiers.some((modifier) => modifier.kind === ts.SyntaxKind.DefaultKeyword);
    if (modifiers.some((modifier) => modifier.kind === ts.SyntaxKind.DeclareKeyword)) continue;
    if (isExport && !isDefault) continue;
    if (
      (ts.isClassDeclaration(statement) ||
        ts.isFunctionDeclaration(statement) ||
        ts.isEnumDeclaration(statement)) &&
      statement.name
    ) {
      names.push(statement.name.text);
    } else if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name)) names.push(declaration.name.text);
      }
    }
  }
  return names;
}

function writeIfChanged(output, content) {
  if (existsSync(output) && readFileSync(output, "utf8") === content) return;
  const temporary = `${output}.${process.pid}.tmp`;
  writeFileSync(temporary, content);
  renameSync(temporary, output);
}

const inlineMap = /sourceMappingURL=data:application\/json;base64,([A-Za-z0-9+/=]+)/;

function withAbsoluteSources(compiled, source) {
  const match = inlineMap.exec(compiled);
  if (!match) return compiled;
  const map = JSON.parse(Buffer.from(match[1], "base64").toString("utf8"));
  map.sources = [source];
  const encoded = Buffer.from(JSON.stringify(map)).toString("base64");
  return compiled.replace(match[0], `sourceMappingURL=data:application/json;base64,${encoded}`);
}

const gjsGlobals = ["log", "logError", "print", "printerr"];
const nativeConsole = globalThis.console;
const noop = () => {};
const defaultGlobals = {
  console: nativeConsole,
  log: globalThis.log ?? noop,
  logError: globalThis.logError ?? noop,
  print: globalThis.print ?? noop,
  printerr: globalThis.printerr ?? noop,
};
for (const name of gjsGlobals) {
  if (!(name in globalThis)) globalThis[name] = noop;
}
globalThis.__harnessGlobals = defaultGlobals;

function declaredNames(sourceText) {
  const sourceFile = ts.createSourceFile(
    "source.ts",
    sourceText,
    ts.ScriptTarget.ES2022,
    true,
    ts.ScriptKind.TS,
  );
  const names = [];
  for (const statement of sourceFile.statements) {
    if (
      (ts.isClassDeclaration(statement) ||
        ts.isFunctionDeclaration(statement) ||
        ts.isEnumDeclaration(statement)) &&
      statement.name
    ) {
      names.push(statement.name.text);
    } else if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name)) names.push(declaration.name.text);
      }
    }
  }
  return names;
}

function harnessLocals(declared) {
  const names = ["console", ...gjsGlobals].filter((name) => !declared.includes(name));
  return `const __harness = globalThis.__harnessGlobals;${names
    .map((name) => `const ${name} = __harness.${name};`)
    .join("")}`;
}

function emitGeneratedModules() {
  const files = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir)) {
      const full = path.join(dir, entry);
      if (statSync(full).isDirectory()) walk(full);
      else if (entry.endsWith(".ts") && !entry.endsWith(".d.ts")) files.push(full);
    }
  };
  walk(sourceRoot);
  for (const source of files) {
    const relative = path.relative(root, source);
    const output = path.join(generatedRoot, relative.replace(/\.ts$/, ".cjs"));
    mkdirSync(path.dirname(output), { recursive: true });
    const sourceText = readFileSync(source, "utf8");
    const rawCompiled = ts.transpileModule(sourceText, {
      fileName: source,
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.CommonJS,
        esModuleInterop: false,
        inlineSourceMap: true,
        inlineSources: true,
        verbatimModuleSyntax: false,
      },
    }).outputText;
    const names = topLevelNames(sourceText);
    const compiled = withAbsoluteSources(rawCompiled, source).replace(
      /^"use strict";/,
      `"use strict";${harnessLocals(declaredNames(sourceText))}`,
    );
    const locals = `Object.assign(exports, { ${names.join(", ")} });\n`;
    const marker = "//# sourceMappingURL=";
    const markerAt = compiled.lastIndexOf(marker);
    const head = markerAt < 0 ? compiled : compiled.slice(0, markerAt);
    const tail = markerAt < 0 ? "" : compiled.slice(markerAt);
    writeIfChanged(output, `${head}${locals}${tail}`);
  }
}

emitGeneratedModules();

const originalLoad = Module._load;
let activeRegistry = {};

Module._load = function harnessLoad(request, parent, isMain) {
  if (!isGenerated(parent?.filename)) {
    return originalLoad.call(this, request, parent, isMain);
  }
  if (isGjsBoundary(request)) {
    return wrapModule(gjsStub, request, activeRegistry);
  }
  const mapped =
    request.startsWith(".") && request.endsWith(".js")
      ? `${request.slice(0, -".js".length)}.cjs`
      : request;
  const real = originalLoad.call(this, mapped, parent, isMain);
  return wrapModule(real, mapped, activeRegistry);
};

function clearGeneratedCache() {
  for (const key of Object.keys(require.cache)) {
    if (key.startsWith(generatedRoot + path.sep)) delete require.cache[key];
  }
}

export function load(source, globals = {}) {
  const injected = { ...defaultGlobals };
  for (const name of gjsGlobals) {
    if (name in globals) injected[name] = globals[name];
  }
  injected.console = globals.console
    ? Object.assign(Object.create(nativeConsole), globals.console)
    : nativeConsole;
  globalThis.__harnessGlobals = injected;
  activeRegistry = { ...globals };
  try {
    clearGeneratedCache();
    const generated = path.join(
      generatedRoot,
      path.relative(root, source).replace(/\.ts$/, ".cjs"),
    );
    const exports = require(generated);
    return { ...globals, ...exports };
  } finally {
    globalThis.__harnessGlobals = defaultGlobals;
    activeRegistry = {};
  }
}

export function timers() {
  let next = 1;
  const sources = new Map();
  return {
    sources,
    timeout_add: (_p, _ms, fn) => {
      const id = next++;
      sources.set(id, fn);
      return id;
    },
    timeout_add_seconds: (_p, _s, fn) => {
      const id = next++;
      sources.set(id, fn);
      return id;
    },
    idle_add: (_p, fn) => {
      const id = next++;
      sources.set(id, fn);
      return id;
    },
    Source: {
      remove(id) {
        assert.ok(sources.delete(id), `removing expired timer ${id}`);
      },
    },
    fire(id) {
      const fn = sources.get(id);
      assert.ok(fn);
      sources.delete(id);
      fn();
    },
    SOURCE_REMOVE: false,
  };
}

export class Cancellable {
  handlers = new Map();
  cancelled = false;
  next = 1;
  connect(fn) {
    const id = this.next++;
    this.handlers.set(id, fn);
    if (this.cancelled) fn();
    return id;
  }
  disconnect(id) {
    this.handlers.delete(id);
  }
  is_cancelled() {
    return this.cancelled;
  }
  cancel() {
    if (this.cancelled) return;
    this.cancelled = true;
    for (const fn of this.handlers.values()) fn();
  }
}

export const gio = { Cancellable, _promisify() {}, File: { prototype: {} } };
