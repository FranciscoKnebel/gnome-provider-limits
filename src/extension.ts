import Clutter from "gi://Clutter";
import Gio from "gi://Gio";
import GLib from "gi://GLib";
import GObject from "gi://GObject";
import St from "gi://St";
import { Extension } from "resource:///org/gnome/shell/extensions/extension.js";
import * as Main from "resource:///org/gnome/shell/ui/main.js";
import * as PanelMenu from "resource:///org/gnome/shell/ui/panelMenu.js";
import type * as PopupMenu from "resource:///org/gnome/shell/ui/popupMenu.js";

import { DEFAULT_REFRESH_SHORT_INTERVAL_SECONDS, GETTEXT_DOMAIN } from "./constants.js";
import { configureTranslations, gettext as _ } from "./helpers/gettext.js";
import { resolveLocale } from "./helpers/locale.js";
import { logError } from "./helpers/log.js";
import { MonitorStore } from "./helpers/monitor-store.js";
import { normalizeMonitorOrder, type MonitorConfig, type MonitorId } from "./helpers/monitors.js";
import { readerResultsEqual } from "./helpers/reader.js";
import { currentRefreshInterval } from "./helpers/refresh.js";
import { type BaseReader, type ReaderResult, ReaderStatus } from "./readers/base.js";
import { ClaudeReader } from "./readers/claude.js";
import { CodexReader } from "./readers/codex.js";
import { CursorReader } from "./readers/cursor.js";
import { PROVIDER_FIELDS } from "./readers/fields.js";
import { GoogleReader } from "./readers/google.js";
import { GrokReader } from "./readers/grok.js";
import { OpenCodeReader } from "./readers/opencode.js";
import { PanelWidget } from "./ui/panel.js";
import { StatusBarWidget } from "./ui/statusBar.js";
import { viewContextFor } from "./ui/viewContext.js";

const PROVIDER_LIMITS_UUID = "gnome-provider-limits@franciscoknebel.com";
const MIN_REFRESH_INDICATOR_MS = 2000;
const RENDER_DEBOUNCE_MS = 150;
const READER_SOURCE_KEYS = new Set(["provider", "auth-path", "cli-path", "state-dir"]);

function assertNever(value: never): never {
  throw new Error(`Unexpected provider: ${String(value)}`);
}

function isRealMenu(menu: PanelMenu.Button["menu"]): menu is PopupMenu.PopupMenu {
  return "addMenuItem" in menu;
}

const ProviderLimitsIndicator = GObject.registerClass(
  class ProviderLimitsIndicator extends PanelMenu.Button {
    declare _extension: Extension;
    declare _settings: Gio.Settings;
    declare _store: MonitorStore;
    declare _monitors: Map<MonitorId, MonitorConfig>;
    declare _readers: Map<MonitorId, BaseReader>;
    declare _results: Map<MonitorId, ReaderResult>;
    declare _refreshSourceId: number | null;
    declare _refreshStopSourceId: number | null;
    declare _stableReads: number;
    declare _icon: St.Icon;
    declare _statusBar: InstanceType<typeof StatusBarWidget>;
    declare _panel: PanelWidget;
    declare _settingsChangedIds: number[];
    declare _refreshGeneration: number;
    declare _pendingRefreshes: number;
    declare _lastRefreshAt: number | null;
    declare _destroyed: boolean;
    declare _renderDebounceId: number | null;

    // @ts-expect-error GJS registerClass allows custom _init signatures at runtime;
    //    TypeScript cannot model the union of inherited base overloads with an
    //    additional custom argument, so property assignability with Button fails.
    _init(extension: Extension) {
      this._extension = extension;
      this._settings = extension.getSettings();
      this._store = new MonitorStore(this._settings);
      this._store.migrate();

      super._init(0.5, _("Provider Limits"));

      this._monitors = new Map();
      this._readers = new Map();
      this._results = new Map();
      this._refreshSourceId = null;
      this._refreshStopSourceId = null;
      this._stableReads = 0;
      this._settingsChangedIds = [];
      this._refreshGeneration = 0;
      this._pendingRefreshes = 0;
      this._lastRefreshAt = null;
      this._destroyed = false;
      this._renderDebounceId = null;

      const box = new St.BoxLayout({
        style_class: "provider-limits-status-bar",
      });

      this._icon = new St.Icon({
        gicon: Gio.icon_new_for_string(
          GLib.build_filenamev([extension.path, "icons", "provider-limits-symbolic.svg"]),
        ),
        icon_size: 16,
        style_class: "system-status-icon",
        y_align: Clutter.ActorAlign.CENTER,
      });
      box.add_child(this._icon);

      this._statusBar = new StatusBarWidget(this._settings);
      box.add_child(this._statusBar);
      this.add_child(box);

      // PanelMenu.Button always creates a real PopupMenu (only PopupDummyMenu when
      // dontCreateMenu=true, which we never pass). The type is a union though, so
      // narrow it before using addMenuItem.
      const menu = this.menu;
      if (!isRealMenu(menu)) throw new Error("PanelWidget requires a PopupMenu");
      this._panel = new PanelWidget(
        this._settings,
        () => {
          this._extension.openPreferences();
        },
        () => {
          void this.refresh({ force: true });
        },
        () => menu.close(),
      );
      menu.addMenuItem(this._panel);

      this._reconcileMonitors();
      this._connectSettingsSignals();
      this._restartRefreshTimer();
      void this.refresh();
    }

    private _reconcileMonitors(): void {
      const configs = this._store.list();
      const next = new Map<MonitorId, MonitorConfig>();

      for (const config of configs) {
        next.set(config.id, config);
        this._store.watch(config.id);
        const reader = this._readers.get(config.id);

        if (!config.enabled) {
          if (!reader) continue;
          reader.destroy();
          this._readers.delete(config.id);
          this._results.delete(config.id);
          continue;
        }
        if (reader) continue;

        const created = this._createReader(config);
        if (created) this._readers.set(config.id, created);
      }

      for (const [id, reader] of this._readers) {
        if (next.has(id)) continue;
        reader.destroy();
        this._readers.delete(id);
        this._results.delete(id);
        this._store.unwatch(id);
      }

      this._monitors = next;
    }

    private _connectSettingsSignals(): void {
      const onRender = () => this._scheduleRender();

      this._store.onChange((id, key) => {
        if (key === "enabled" || READER_SOURCE_KEYS.has(key)) {
          this._refreshGeneration++;
          const reader = this._readers.get(id);
          if (reader) {
            reader.destroy();
            this._readers.delete(id);
            this._results.delete(id);
          }
          this._reconcileMonitors();
          void this.refresh();
          return;
        }
        this._reconcileMonitors();
        onRender();
      });

      this._settingsChangedIds.push(
        this._settings.connect(`changed::monitor-order`, () => {
          this._refreshGeneration++;
          this._reconcileMonitors();
          void this.refresh();
        }),
      );
      for (const key of ["status-bar-style", "panel-style"]) {
        this._settingsChangedIds.push(this._settings.connect(`changed::${key}`, onRender));
      }
      this._settingsChangedIds.push(
        this._settings.connect(`changed::language`, () => {
          void this._applyLanguageOverride()
            .then(onRender)
            .catch((error: unknown) => logError("failed to update extension language", error));
        }),
      );
    }

    private _applyLanguageOverride(): Promise<void> {
      return configureTranslations(this._extension.path, this._settings.get_string("language"));
    }

    private _createReader(monitor: MonitorConfig): BaseReader {
      switch (monitor.provider) {
        case "codex":
          return new CodexReader(monitor);
        case "claude":
          return new ClaudeReader(monitor);
        case "opencode":
          return new OpenCodeReader(monitor);
        case "grok":
          return new GrokReader(monitor);
        case "cursor":
          return new CursorReader(monitor);
        case "google":
          return new GoogleReader(monitor);
        default:
          return assertNever(monitor.provider);
      }
    }

    async refresh(options?: { force?: boolean }): Promise<void> {
      if (this._destroyed) return;
      const generation = ++this._refreshGeneration;
      const refreshStartedAt = Date.now();
      this._pendingRefreshes++;
      if (this._refreshStopSourceId !== null) {
        GLib.Source.remove(this._refreshStopSourceId);
        this._refreshStopSourceId = null;
      }
      this._panel.setRunning(true);

      try {
        const ids = normalizeMonitorOrder(this._settings.get_strv("monitor-order"), [
          ...this._monitors.keys(),
        ]);
        const previousResults = this._results;

        const entries = ids
          .map((id) => ({ id, reader: this._readers.get(id) }))
          .filter((e): e is { id: MonitorId; reader: BaseReader } => !!e.reader);

        const settled = await Promise.allSettled(
          entries.map((e) => e.reader.read({ force: options?.force ?? false })),
        );

        let anyChanged = false;
        const nextResults = new Map<MonitorId, ReaderResult>();

        for (const [i, result] of settled.entries()) {
          const entry = entries[i];
          if (!entry) continue;
          const { id } = entry;
          const monitor = this._monitors.get(id);

          if (!monitor || !this._readers.has(id)) continue;

          if (result.status === "rejected") {
            logError(`reader ${monitor.provider} failed`, result.reason);
            nextResults.set(id, {
              provider: monitor.provider,
              status: ReaderStatus.ERROR,
              fields: [],
              lastUpdated: Date.now(),
              lastError:
                result.reason instanceof Error ? result.reason.message : String(result.reason),
              pathsTried: [],
              fromCache: false,
            });
            const prev = previousResults.get(id);
            if (!prev || prev.status !== ReaderStatus.ERROR) anyChanged = true;
            continue;
          }

          nextResults.set(id, result.value);

          const prev = previousResults.get(id);
          if (!prev || !readerResultsEqual(prev, result.value)) {
            anyChanged = true;
          }
        }

        if (generation !== this._refreshGeneration || this._destroyed) return;

        for (const [name, result] of previousResults) {
          if (nextResults.has(name)) continue;
          if (!this._readers.has(name)) continue;
          nextResults.set(name, result);
        }

        this._results = nextResults;
        this._lastRefreshAt = Date.now();

        if (anyChanged) {
          this._stableReads = 0;
        } else {
          this._stableReads++;
        }

        this._render();
      } finally {
        this._pendingRefreshes--;
        if (this._pendingRefreshes <= 0) {
          this._pendingRefreshes = 0;
          if (!this._destroyed) this._scheduleStopRefreshIndicator(refreshStartedAt);
        }
      }
    }

    private _scheduleStopRefreshIndicator(refreshStartedAt: number): void {
      if (this._destroyed) return;
      const remainingMs = Math.max(0, MIN_REFRESH_INDICATOR_MS - (Date.now() - refreshStartedAt));
      if (remainingMs === 0) {
        this._panel.setRunning(false);
        return;
      }

      this._refreshStopSourceId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, remainingMs, () => {
        this._refreshStopSourceId = null;
        if (!this._destroyed && this._pendingRefreshes === 0) this._panel.setRunning(false);
        return GLib.SOURCE_REMOVE;
      });
    }

    private _scheduleRender(): void {
      if (this._destroyed) return;
      if (this._renderDebounceId !== null) {
        GLib.Source.remove(this._renderDebounceId);
      }
      this._renderDebounceId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, RENDER_DEBOUNCE_MS, () => {
        this._renderDebounceId = null;
        this._render();
        return GLib.SOURCE_REMOVE;
      });
    }

    private _render(): void {
      if (this._destroyed) return;
      const view = viewContextFor(
        this._settings,
        this._monitors,
        this._readers,
        this._results,
        PROVIDER_FIELDS,
        resolveLocale(
          this._settings.get_string("language"),
          GLib.getenv("LC_MESSAGES"),
          GLib.getenv("LANG"),
        ),
        _,
      );
      this._statusBar.render(view);
      this._panel.render(view, this._lastRefreshAt);
    }

    private _getCurrentInterval(): number {
      return currentRefreshInterval(
        this._stableReads,
        this._settings.get_int("refresh-stable-reads-threshold"),
        this._settings.get_int("refresh-short-interval-seconds"),
        this._settings.get_int("refresh-long-interval-seconds"),
      );
    }

    private _restartRefreshTimer(): void {
      if (this._destroyed) return;
      if (this._refreshSourceId !== null) {
        GLib.Source.remove(this._refreshSourceId);
        this._refreshSourceId = null;
      }

      const interval = this._getCurrentInterval();
      this._refreshSourceId = GLib.timeout_add_seconds(
        GLib.PRIORITY_DEFAULT,
        Math.max(interval, DEFAULT_REFRESH_SHORT_INTERVAL_SECONDS),
        () => {
          this._refreshSourceId = null;
          void this._refreshAndRestartTimer();
          return GLib.SOURCE_REMOVE;
        },
      );
    }

    private async _refreshAndRestartTimer(): Promise<void> {
      await this.refresh();
      if (!this._destroyed) this._restartRefreshTimer();
    }

    override destroy(): void {
      this._destroyed = true;
      this._refreshGeneration++;

      for (const id of this._settingsChangedIds) {
        this._settings.disconnect(id);
      }
      this._settingsChangedIds = [];

      if (this._refreshSourceId !== null) {
        GLib.Source.remove(this._refreshSourceId);
        this._refreshSourceId = null;
      }

      if (this._refreshStopSourceId !== null) {
        GLib.Source.remove(this._refreshStopSourceId);
        this._refreshStopSourceId = null;
      }

      if (this._renderDebounceId !== null) {
        GLib.Source.remove(this._renderDebounceId);
        this._renderDebounceId = null;
      }

      for (const reader of this._readers.values()) {
        reader.destroy();
      }
      this._readers.clear();
      this._results.clear();
      this._monitors.clear();
      this._store.destroy();

      super.destroy();
    }
  },
);

export default class ProviderLimitsExtension extends Extension {
  private _indicator: InstanceType<typeof ProviderLimitsIndicator> | null = null;
  private _settings: Gio.Settings | null = null;
  private _positionChangedId = 0;
  private _startupLanguageChangedId = 0;
  private _enableGeneration = 0;

  override enable(): void {
    const settings = this.getSettings();
    this._selfHealLanguage(settings);
    this._settings = settings;
    const generation = ++this._enableGeneration;
    let languageChangedDuringStartup = false;
    this._startupLanguageChangedId = settings.connect("changed::language", () => {
      languageChangedDuringStartup = true;
    });

    const initialize = async () => {
      do {
        languageChangedDuringStartup = false;
        await configureTranslations(this.path, settings.get_string("language"));
      } while (languageChangedDuringStartup && generation === this._enableGeneration);

      if (generation !== this._enableGeneration || this._settings !== settings) return;
      settings.disconnect(this._startupLanguageChangedId);
      this._startupLanguageChangedId = 0;
      this._indicator = new ProviderLimitsIndicator(this);
      this._registerIndicator(settings.get_string("status-bar-position"));
      this._positionChangedId = settings.connect("changed::status-bar-position", () => {
        if (!this._indicator || !this._settings) return;
        Reflect.deleteProperty(Main.panel.statusArea, PROVIDER_LIMITS_UUID);
        this._registerIndicator(this._settings.get_string("status-bar-position"));
      });
    };
    void initialize().catch((error: unknown) => {
      if (generation !== this._enableGeneration) return;
      if (this._startupLanguageChangedId) {
        settings.disconnect(this._startupLanguageChangedId);
        this._startupLanguageChangedId = 0;
      }
      this._settings = null;
      logError("failed to initialize provider limits extension", error);
    });
  }

  private _registerIndicator(position: string): void {
    if (!this._indicator) return;
    const box = position === "left" ? "left" : "right";
    Main.panel.addToStatusArea(
      PROVIDER_LIMITS_UUID,
      // @ts-expect-error GJS registerClass casts our class to Button at runtime;
      //    the custom _init signature prevents structural assignability here.
      this._indicator,
      0,
      box,
    );
  }

  private _selfHealLanguage(settings: Gio.Settings): void {
    const lang = settings.get_string("language");
    if (!lang || !lang.trim()) return;
    const moPath = GLib.build_filenamev([
      this.path,
      "locale",
      lang.trim(),
      "LC_MESSAGES",
      `${GETTEXT_DOMAIN}.mo`,
    ]);
    if (GLib.file_test(moPath, GLib.FileTest.EXISTS)) return;
    log(
      `gnome-provider-limits: configured language "${lang}" has no compiled catalogue in the bundle; falling back to system locale.`,
    );
    settings.set_string("language", "");
  }

  override disable(): void {
    this._enableGeneration++;
    if (this._settings && this._startupLanguageChangedId) {
      this._settings.disconnect(this._startupLanguageChangedId);
    }
    this._startupLanguageChangedId = 0;
    if (this._settings && this._positionChangedId) {
      this._settings.disconnect(this._positionChangedId);
    }
    this._positionChangedId = 0;
    this._settings = null;
    this._indicator?.destroy();
    this._indicator = null;
  }
}
