import { test } from "node:test";

import { assert, load } from "../helpers/node-harness.mjs";
import { Clutter, PanelActor } from "./panel-actor.mjs";

class FocusStage {
  constructor() {
    this.current = null;
  }
  set(actor) {
    if (this.current === actor) return;
    const previous = this.current;
    this.current = actor;
    previous?.fire("key-focus-out");
    actor?.fire("key-focus-in");
  }
}

class Actor extends PanelActor {
  constructor(stage, props = {}) {
    super(props);
    this.stage = stage;
    this.destroyed = false;
    this.clutter_text = { line_wrap: false };
  }
  grab_key_focus() {
    this.stage.set(this);
  }
  has_key_focus() {
    if (this.destroyed) throw new Error("Actor has been disposed");
    return this.stage.current === this;
  }
  queue_repaint() {}
  destroy() {
    if (this.destroyed) return;
    if (this.stage.current === this) this.stage.set(null);
    if (this.parent) {
      this.parent.children = this.parent.children.filter((child) => child !== this);
      this.parent = null;
    }
    this.destroyed = true;
  }
}

const { clearChildren } = load("src/helpers/children.ts");

function overviewModel(provider) {
  return {
    monitorId: provider,
    provider,
    displayName: provider,
    badgeText: "badge",
    badgeKind: "ok",
    primaryText: "primary",
    secondaryText: null,
    tone: "ok",
    meter: {},
    accessibleText: provider,
  };
}

function compactModel(provider) {
  return {
    monitorId: provider,
    provider,
    displayName: provider,
    facts: {
      health: { displayStatus: "ok" },
      badges: { status: "" },
      usage: { header: { fillRatio: 0.5, tone: "ok", summaryText: "50%" } },
      diagnostic: { kind: null },
      lastUpdatedText: null,
    },
    panelViews: [],
  };
}

function PopupMenuSection() {}

function PanelStyleSection(shell) {
  this.shell = shell;
}

function loadOverview() {
  const stage = new FocusStage();
  const headerItems = [];
  const bodyItems = [];
  const arrows = [];
  let activeTab = "overview";
  const host = {
    shell: {
      addHeaderItem: (item) => headerItems.push(item),
      addBodyItem: (item) => bodyItems.push(item),
      clearBody: () => {
        for (const item of bodyItems.splice(0)) item.destroy();
      },
      scrollView: {},
    },
    t: (text) => text,
    selectTab: (tab) => {
      activeTab = tab;
    },
    handleArrowNavigation: (event) => {
      arrows.push(event.get_key_symbol());
      return Clutter.EVENT_STOP;
    },
    getActiveTab: () => activeTab,
  };
  class StageActor extends Actor {
    constructor(props = {}) {
      super(stage, props);
    }
  }
  const St = {
    BoxLayout: StageActor,
    Label: StageActor,
    Button: StageActor,
    Widget: StageActor,
    DrawingArea: StageActor,
  };
  const { bindActivation } = load("src/helpers/keyboard.ts", { Clutter, St });
  const { OverviewRenderer } = load("src/ui/panelGaugesOverview.ts", {
    Clutter,
    St,
    PopupMenu: { PopupBaseMenuItem: StageActor },
    boxLayoutOrientation: () => ({}),
    clearChildren,
    bindActivation,
    getAvailableTabs: (enabledProviders) => ["overview", ...enabledProviders],
    buildOverviewRowModel: (model) => overviewModel(model.monitorId),
    loadingOverviewRow: (monitorId, name) => ({ ...overviewModel(monitorId), displayName: name }),
    applyHealthToneClass: () => {},
    applyToneClass: () => {},
    connectRepaint: () => {},
    drawMiniCapsule: () => {},
    ensureActorVisibleInScrollView: () => {},
  });
  return { stage, host, headerItems, bodyItems, arrows, OverviewRenderer };
}

function tabButtons(headerItems) {
  return headerItems[0].children[0].children;
}

test("gauges tab bar restores focus to the same tab after every rebuild", () => {
  const { stage, host, headerItems, arrows, OverviewRenderer } = loadOverview();
  const renderer = new OverviewRenderer(host);
  const models = ["codex", "claude"].map((provider) => ({
    provider,
    displayName: provider,
    facts: { health: { tone: "idle" } },
  }));
  renderer.syncTabHeader(
    ["codex", "claude"],
    models,
    new Map([
      ["codex", "codex"],
      ["claude", "claude"],
    ]),
  );

  assert.deepEqual(
    tabButtons(headerItems).map((button) => button.accessible_name),
    ["Overview", "codex", "claude"],
  );

  const overviewButton = tabButtons(headerItems)[0];
  overviewButton.grab_key_focus();
  renderer.syncTabHeader(
    ["codex", "claude"],
    models,
    new Map([
      ["codex", "codex"],
      ["claude", "claude"],
    ]),
  );
  assert.notEqual(tabButtons(headerItems)[0], overviewButton, "the tab bar was rebuilt");
  assert.equal(stage.current, tabButtons(headerItems)[0], "focus follows the Overview tab");

  renderer.focusTabButton("claude");
  assert.equal(stage.current.accessible_name, "claude");
  renderer.syncTabHeader(
    ["codex", "claude"],
    models,
    new Map([
      ["codex", "codex"],
      ["claude", "claude"],
    ]),
  );
  assert.equal(stage.current, tabButtons(headerItems)[2], "focus follows the Claude tab");

  const event = { get_key_symbol: () => Clutter.KEY_Right };
  stage.current.fire("key-press-event", stage.current, event);
  assert.deepEqual(arrows, [Clutter.KEY_Right], "arrow navigation still reaches the host");
});

test("gauges tab bar does not steal focus from actors outside the tab bar", () => {
  const { stage, host, OverviewRenderer } = loadOverview();
  const renderer = new OverviewRenderer(host);
  renderer.syncTabHeader(
    ["codex"],
    [],
    new Map([
      ["codex", "codex"],
      ["claude", "claude"],
    ]),
  );

  const footer = new Actor(stage, { accessible_name: "footer" });
  footer.grab_key_focus();
  renderer.syncTabHeader(
    ["codex"],
    [],
    new Map([
      ["codex", "codex"],
      ["claude", "claude"],
    ]),
  );
  assert.equal(stage.current, footer, "an unfocused tab bar stays unfocused after a rebuild");
});

test("gauges overview captures focus before body clear without touching disposed actors", () => {
  const { stage, host, bodyItems, OverviewRenderer } = loadOverview();
  const renderer = new OverviewRenderer(host);
  const models = [{ monitorId: "codex" }];
  const displayNames = new Map([["codex", "Codex"]]);
  renderer.render({ models, enabledMonitors: ["codex"], displayNames });
  const firstRow = bodyItems[0];
  firstRow.grab_key_focus();

  renderer.render({ models, enabledMonitors: ["codex"], displayNames });
  assert.equal(firstRow.destroyed, true);
  assert.notEqual(bodyItems[0], firstRow);
  assert.equal(stage.current, bodyItems[0], "focus is restored after clearBody destroys old rows");

  host.shell.clearBody();
  renderer.render({ models, enabledMonitors: ["codex"], displayNames });
  assert.equal(
    stage.current,
    null,
    "clearing the body for another view drops overview focus so later renders do not steal focus",
  );
});

function loadCompact() {
  const stage = new FocusStage();
  class StageActor extends Actor {
    constructor(props = {}) {
      super(stage, props);
    }
  }
  const activations = new Map();
  const { addPlaceholderIfNeeded } = load("src/ui/panelShell.ts", {
    PopupMenu: { PopupMenuSection },
    phaseResult: () => ({ kind: "ready" }),
  });
  const { CompactPanelSection, createExpandAllControl } = load("src/ui/panelCompact.ts", {
    Clutter,
    St: { BoxLayout: StageActor, Label: StageActor, Widget: StageActor, Button: StageActor },
    boxLayoutOrientation: (vertical) => ({ vertical }),
    _: (text) => text,
    bindActivation: (target, callback, options) => {
      activations.set(target, { callback, options });
    },
    ReaderStatus: { PARTIAL: "partial" },
    createErrorLabel: (text) => new Actor(stage, { text }),
    PanelStyleSection,
    applyToneClass: () => {},
    emptyViewContext: () => ({ activeMonitors: [], models: [], t: (text) => text }),
    addPlaceholderIfNeeded,
    matrixMessages: () => ({}),
  });
  const body = [];
  const shell = {
    clearBody() {
      for (const item of body) item.destroy();
      body.length = 0;
    },
    addEmptyStateRow() {},
    addStaticRow: () => new Actor(stage),
    addBodyItem: (item) => body.push(item),
  };
  return { stage, shell, body, activations, CompactPanelSection, createExpandAllControl };
}

function headers(body) {
  return body.filter((item) => item.styleClasses.has("provider-limits-matrix-header"));
}

function compactContext(activeMonitors = ["codex", "claude"]) {
  return {
    view: {
      activeMonitors,
      models: [compactModel("codex"), compactModel("claude")],
      t: (text) => text,
    },
  };
}

test("compact panel uses all active Monitors for defaults and only rendered Monitors for the toolbar", () => {
  const { shell, body, activations, CompactPanelSection, createExpandAllControl } = loadCompact();
  const expandAll = createExpandAllControl();
  const section = new CompactPanelSection(shell, expandAll);
  section.render(compactContext(["codex", "claude", "opencode"]));

  const chevrons = () =>
    headers(body).map((row) => {
      const stack = row.children[0];
      const topLine = stack.children[0];
      return topLine.children[0].children[0].text;
    });
  assert.deepEqual(chevrons(), ["▸", "▸"]);

  activations.get(headers(body)[0]).callback();
  assert.deepEqual(chevrons(), ["▾", "▸"]);

  activations.get(expandAll.button).callback();
  assert.deepEqual(chevrons(), ["▾", "▾"]);
  assert.equal(expandAll.button.accessible_name, "Collapse all");
  assert.equal(expandAll.label.text, "▴");

  activations.get(expandAll.button).callback();
  assert.deepEqual(chevrons(), ["▸", "▸"]);
  assert.equal(expandAll.button.accessible_name, "Expand all");
  assert.equal(expandAll.label.text, "▾");
});

test("compact headers restore focus after refresh and expansion rebuilds", () => {
  const { stage, shell, body, activations, CompactPanelSection, createExpandAllControl } =
    loadCompact();
  const section = new CompactPanelSection(shell, createExpandAllControl());
  const context = compactContext();
  section.render(context);

  headers(body)[1].grab_key_focus();
  const focused = headers(body)[1];
  assert.equal(stage.current, focused);

  section.render(context);
  assert.notEqual(headers(body)[1], focused, "the header was rebuilt");
  assert.equal(stage.current, headers(body)[1], "focus follows the Claude header");

  activations.get(headers(body)[1]).callback();
  assert.equal(stage.current, headers(body)[1], "focus survives an expansion rebuild");

  const footer = new Actor(stage, { accessible_name: "footer" });
  footer.grab_key_focus();
  section.render(context);
  assert.equal(stage.current, footer, "an unfocused header does not steal focus");
});
