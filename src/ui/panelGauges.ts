import Clutter from "gi://Clutter";
import type Gio from "gi://Gio";

import { gettext as _ } from "../helpers/gettext.js";
import type { MonitorId } from "../helpers/monitors.js";
import type { ReaderResult } from "../readers/base.js";
import { cycleTab, resolveActiveTab } from "./cockpitModel.js";
import type { CockpitTab } from "./cockpitModel.js";
import type { DetailHost } from "./panelGaugesDetail.js";
import { DetailRenderer } from "./panelGaugesDetail.js";
import type { OverviewHost } from "./panelGaugesOverview.js";
import { OverviewRenderer } from "./panelGaugesOverview.js";
import {
  addPlaceholderIfNeeded,
  PanelStyleSection,
  type PanelRenderContext,
  type PanelShell,
} from "./panelShell.js";
import { emptyViewContext, type ProviderViewContext, type ViewPhase } from "./viewContext.js";
import { cockpitMessages } from "./viewMessages.js";

type BodyState =
  | { kind: "empty"; phase: ViewPhase }
  | { kind: "overview" }
  | { kind: "detail"; monitorId: MonitorId };

/** Thin coordinator: owns tab state and delegates rendering to focused renderers. */
export class GaugesPanelSection extends PanelStyleSection {
  private readonly _overview: OverviewRenderer;
  private readonly _detail: DetailRenderer;
  private _activeTab: CockpitTab = "overview";
  private _enabledMonitors: MonitorId[] = [];
  private _lastContext: PanelRenderContext;

  constructor(settings: Gio.Settings, shell: PanelShell) {
    super(shell);
    this._lastContext = {
      lastRefreshAt: null,
      view: emptyViewContext("", _),
    };

    const host: OverviewHost & DetailHost = {
      settings,
      shell,
      t: _,
      selectTab: (tab, focusTabButton) => this.selectTab(tab, focusTabButton),
      handleArrowNavigation: (event) => this._handleArrowNavigation(event),
      getActiveTab: () => this._activeTab,
      getEnabledMonitors: () => this._enabledMonitors,
    };
    this._overview = new OverviewRenderer(host);
    this._detail = new DetailRenderer(host);
    this.shell.setBodyKeyHandler((event) => this._handleArrowNavigation(event));
    this.shell.setFooterKeyHandler((event) => this._handleArrowNavigation(event));
  }

  get activeTab(): CockpitTab {
    return this._activeTab;
  }

  selectTab(tab: CockpitTab, focusTabButton = false): void {
    const resolved = resolveActiveTab(tab, this._enabledMonitors);
    if (resolved === this._activeTab && !focusTabButton) return;
    this._activeTab = resolved;
    this.render(this._lastContext);
    if (focusTabButton) this._overview.focusTabButton(resolved);
  }

  override render(context: PanelRenderContext): void {
    this._lastContext = context;
    const results = context.view.results;
    const locale = context.view.locale;
    const enabledMonitors = [...context.view.activeMonitors];

    this._enabledMonitors = enabledMonitors;
    this._activeTab = resolveActiveTab(this._activeTab, enabledMonitors);
    this._overview.syncTabHeader(enabledMonitors, context.view.models, context.view.displayNames);

    const nextState = this._resolveBodyState(context.view.phase, results);
    const view: ProviderViewContext =
      nextState.kind === "empty" ? { ...context.view, phase: nextState.phase } : context.view;
    if (addPlaceholderIfNeeded(this.shell, view, cockpitMessages)) return;

    if (nextState.kind === "overview") {
      this._overview.render({
        models: context.view.models,
        enabledMonitors,
        displayNames: context.view.displayNames,
      });
      return;
    }

    if (nextState.kind === "detail") {
      const model = context.view.models.find(
        (candidate) => candidate.monitorId === nextState.monitorId,
      );
      if (model) this._detail.render({ model, locale });
    }
  }

  private _resolveBodyState(
    phase: ViewPhase,
    results: ReadonlyMap<MonitorId, ReaderResult>,
  ): BodyState {
    if (phase === "empty" || phase === "loading") return { kind: "empty", phase };

    if (this._activeTab === "overview") return { kind: "overview" };

    const result = results.get(this._activeTab);
    if (!result) return { kind: "empty", phase: "loading" };

    return { kind: "detail", monitorId: this._activeTab };
  }

  private _handleArrowNavigation(event: Clutter.Event): boolean {
    if (this._enabledMonitors.length === 0) return Clutter.EVENT_PROPAGATE;
    const symbol = event.get_key_symbol();
    if (symbol === Clutter.KEY_Left || symbol === Clutter.KEY_KP_Left) {
      const prev = cycleTab(this._activeTab, this._enabledMonitors, -1);
      this.selectTab(prev, true);
      return Clutter.EVENT_STOP;
    }
    if (symbol === Clutter.KEY_Right || symbol === Clutter.KEY_KP_Right) {
      const next = cycleTab(this._activeTab, this._enabledMonitors, 1);
      this.selectTab(next, true);
      return Clutter.EVENT_STOP;
    }
    return Clutter.EVENT_PROPAGATE;
  }
}
