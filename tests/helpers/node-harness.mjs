import assert from "node:assert/strict";
import { createRequire, registerHooks } from "node:module";
import { fileURLToPath } from "node:url";

export { assert };

const require = createRequire(import.meta.url);
const output = new URL("../../dist-test/", import.meta.url);
const sourceRoot = new URL("src/", output);
const mockRoot = new URL("mocks/", output);
const bridge = Symbol.for("provider-limits.test-mocks");
const requireMock = 'globalThis[Symbol.for("provider-limits.test-mocks")]';

const gjsModules = new Set([
  "Adw",
  "Clutter",
  "GLib",
  "GObject",
  "Gdk",
  "Gio",
  "Gtk",
  "Soup",
  "St",
  "Animation",
  "AnimationUtils",
  "Extension",
  "Main",
  "PanelMenu",
  "PopupMenu",
  "Prefs",
]);

function StubClass() {}
const generic = new Proxy(StubClass, {
  get(target, property) {
    if (property in target) return Reflect.get(target, property);
    return generic;
  },
  apply() {
    return generic;
  },
});

const noOp = () => {};
globalThis.log ??= noOp;

function boundaryMock(specifier, stubs) {
  const name = specifier.split("?")[0].split("/").at(-1).replace(/\.js$/, "");
  const key = name.charAt(0).toUpperCase() + name.slice(1);
  if (!gjsModules.has(key)) throw new Error(`Unknown GJS module ${specifier}`);
  const stub = stubs[key];
  const members = stub && typeof stub === "object" ? stub : {};
  return new Proxy(members, {
    get(target, property) {
      if (property === "__esModule") return true;
      if (property === "default") return key === "Gio" ? { ...gio, ...stub } : (stub ?? generic);
      return target[property] ?? stubs[property] ?? generic;
    },
  });
}

function clearModuleCache() {
  const root = fileURLToPath(output);
  for (const key of Object.keys(require.cache)) {
    if (key.startsWith(root)) delete require.cache[key];
  }
}

export function load(source, stubs = {}) {
  const virtual = new Map();
  const target = fileURLToPath(new URL(source.replace(/\.ts$/, ".js"), output));
  clearModuleCache();
  globalThis[bridge] = (specifier) => boundaryMock(specifier, stubs);

  const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
      if (!context.parentURL?.startsWith(sourceRoot.href)) return nextResolve(specifier, context);
      const boundary = specifier.startsWith("gi://") || specifier.startsWith("resource:///");
      const resolved = boundary ? null : nextResolve(specifier, context);
      if (resolved && !resolved.url.startsWith(sourceRoot.href)) return resolved;
      const key = boundary ? specifier : resolved.url;
      const url = new URL(`${Buffer.from(key).toString("base64url")}.cjs`, mockRoot).href;
      virtual.set(url, { specifier, resolved });
      return { url, format: "commonjs", shortCircuit: true };
    },
    load(url, context, nextLoad) {
      const mock = virtual.get(url);
      if (!mock) return nextLoad(url, context);
      const moduleSource = mock.resolved
        ? `const actual = require(${JSON.stringify(fileURLToPath(mock.resolved.url))});
module.exports = ${requireMock}("internal", actual);`
        : `module.exports = ${requireMock}(${JSON.stringify(mock.specifier)});`;
      return { format: "commonjs", source: moduleSource, shortCircuit: true };
    },
  });

  const makeBoundaryMock = globalThis[bridge];
  globalThis[bridge] = (specifier, actual) =>
    specifier === "internal"
      ? new Proxy(actual, {
          get(module, name) {
            return name in module && name in stubs ? stubs[name] : module[name];
          },
        })
      : makeBoundaryMock(specifier);

  try {
    return require(target);
  } finally {
    hooks.deregister();
    delete globalThis[bridge];
  }
}

export function timers() {
  let next = 1;
  const sources = new Map();
  return {
    sources,
    get_monotonic_time: () => Date.now() * 1000,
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

export const gio = {
  Cancellable,
  _promisify() {},
  File: { prototype: {} },
  Subprocess: StubClass,
  SubprocessLauncher: StubClass,
  InputStream: StubClass,
  OutputStream: StubClass,
};
