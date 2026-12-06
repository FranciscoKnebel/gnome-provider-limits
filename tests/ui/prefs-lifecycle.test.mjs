import { test } from "node:test";

import { assert, load, timers } from "../helpers/node-harness.mjs";

function StubExtensionPreferences() {}

function prefsWindow(signals) {
  return { connect: (name, fn) => signals.set(name, fn), remove() {} };
}

test("preferences close disconnects bindings/pages and cancels pending rebuild; reopening is safe", async () => {
  const glib = timers();
  const { ProviderLimitsPreferences: K } = load("src/prefs.ts", {
    ExtensionPreferences: StubExtensionPreferences,
    Gio: { _promisify() {}, File: { prototype: {} } },
    GLib: glib,
    isDisposablePage: (p) => typeof p.cleanup === "function",
    log: () => {},
  });
  const prefs = new K();
  const subscriptions = new Map();
  let next = 0;
  const settings = {
    connect: (_name, fn) => {
      subscriptions.set(++next, fn);
      return next;
    },
    disconnect: (id) => {
      assert.ok(subscriptions.delete(id));
    },
  };
  prefs.getSettings = () => settings;
  let cleanups = 0;
  let state;
  prefs._buildWindow = (_window, _settings, windowState) => {
    state = windowState;
    state.pages.push({ cleanup: () => cleanups++ });
  };
  for (let round = 0; round < 2; round++) {
    const signals = new Map();
    const window = { connect: (name, fn) => signals.set(name, fn), remove() {} };
    await prefs.fillPreferencesWindow(window);
    prefs._scheduleWindowRebuild(window, settings, state);
    signals.get("close-request")();
    signals.get("destroy")();
    assert.equal(subscriptions.size, 0);
    assert.equal(glib.sources.size, 0);
    assert.equal(state.pages.length, 0);
  }
  assert.equal(cleanups, 2);
});

test("late destruction of an old preferences window cannot tear down a reopened window", async () => {
  const { ProviderLimitsPreferences: K } = load("src/prefs.ts", {
    ExtensionPreferences: StubExtensionPreferences,
    Gio: { _promisify() {}, File: { prototype: {} } },
    GLib: timers(),
    isDisposablePage: () => true,
  });
  const prefs = new K();
  let id = 0;
  let cleaned = 0;
  const active = new Set();
  const settings = {
    connect: () => {
      active.add(++id);
      return id;
    },
    disconnect: (key) => active.delete(key),
  };
  prefs.getSettings = () => settings;
  const states = [];
  prefs._buildWindow = (_window, _settings, state) => {
    states.push(state);
    state.pages.push({ cleanup: () => cleaned++ });
  };
  const firstSignals = new Map(),
    secondSignals = new Map();
  await prefs.fillPreferencesWindow(prefsWindow(firstSignals));
  firstSignals.get("close-request")();
  await prefs.fillPreferencesWindow(prefsWindow(secondSignals));
  firstSignals.get("destroy")();
  assert.equal(states[0].pages.length, 0);
  assert.equal(states[1].pages.length, 1);
  assert.equal(active.size, 1);
  secondSignals.get("close-request")();
  assert.equal(cleaned, 2);
  assert.equal(active.size, 0);
});

test("failed _buildWindow resets state.building in both initial fill and rebuild", async () => {
  const glib = timers();
  const { ProviderLimitsPreferences: K } = load("src/prefs.ts", {
    ExtensionPreferences: StubExtensionPreferences,
    Gio: { _promisify() {}, File: { prototype: {} } },
    GLib: glib,
    isDisposablePage: (p) => typeof p.cleanup === "function",
    log: () => {},
  });
  const prefs = new K();
  let languageHandler = null;
  const settings = {
    connect: (signal, fn) => {
      if (signal === "changed::language") languageHandler = fn;
      return 1;
    },
    disconnect() {},
  };
  prefs.getSettings = () => settings;
  let attempts = 0;
  let capturedState = null;
  prefs._buildWindow = async (_window, _settings, state) => {
    capturedState = state;
    attempts++;
    if (attempts === 1) {
      languageHandler();
      throw new Error("boom-1");
    }
    if (attempts === 2) throw new Error("boom-2");
  };

  const signals = new Map();
  const window = prefsWindow(signals);
  await assert.rejects(() => prefs.fillPreferencesWindow(window), /boom-1/);
  assert.equal(capturedState.building, false, "initial build failure resets state.building");
  assert.equal(
    capturedState.languageChangedDuringBuild,
    false,
    "pending language change during failed build is consumed and scheduled",
  );
  assert.equal(glib.sources.size, 1, "language change during failed build schedules a rebuild");

  const firstRebuild = [...glib.sources.values()][0];
  glib.sources.clear();
  firstRebuild();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(capturedState.building, false, "rebuild failure resets state.building");

  languageHandler();
  assert.equal(
    glib.sources.size,
    1,
    "language change after failed rebuild still schedules rebuild",
  );
  const secondRebuild = [...glib.sources.values()][0];
  glib.sources.clear();
  secondRebuild();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(attempts, 3);
  assert.equal(capturedState.building, false);
});
