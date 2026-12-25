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
import { type AnyMonitorConfig, type MonitorId } from "./helpers/monitor-identity.js";
import { MonitorStore } from "./helpers/monitor-store.js";
import { RefreshCoordinator } from "./helpers/refresh-coordinator.js";
import { currentRefreshInterval } from "./helpers/refresh.js";
import { clearSqliteCache } from "./helpers/sqlite.js";
import type { BaseReader } from "./readers/base.js";
import { ClaudeReader } from "./readers/claude.js";
import { CodexReader } from "./readers/codex.js";
import { CursorReader } from "./readers/cursor.js";
import { PROVIDER_FIELDS } from "./readers/fields.js";
import { GoogleQuotaSources, GoogleReader } from "./readers/google.js";
import { GrokReader } from "./readers/grok.js";
import { OpenCodeReader } from "./readers/opencode.js";
import { RemoteApiController } from "./server/controller.js";
import type { SnapshotSource } from "./server/snapshot.js";
import { PanelWidget } from "./ui/panel.js";
import { StatusBarWidget } from "./ui/statusBar.js";
import { viewContextFor } from "./ui/viewContext.js";

const PROVIDER_LIMITS_UUID = "gnome-provider-limits@franciscoknebel.com";
const MIN_REFRESH_INDICATOR_MS = 2000;
const RENDER_DEBOUNCE_MS = 150;
const READER_REBUILD_KEYS = new Set(["provider", "auth-path", "cli-path", "state-dir", "enabled"]);

function assertNever(value: never): never {
  throw new Error(`Unexpected provider: ${String(value)}`);
}

function isRealMenu(menu: PanelMenu.Button["menu"]): menu is PopupMenu.PopupMenu {
  return "addMenuItem" in menu;
}

export const ProviderLimitsIndicator = GObject.registerClass(
  class ProviderLimitsIndicator extends PanelMenu.Button {
    declare _extension: Extension;
    declare _settings: Gio.Settings;
    declare _store: MonitorStore;
    declare _monitors: Map<MonitorId, AnyMonitorConfig>;
    declare _readers: Map<MonitorId, BaseReader>;
    declare _googleQuotaSources: GoogleQuotaSources;
    declare _refresh: RefreshCoordinator;
    declare _refreshSourceId: number | null;
    declare _refreshStopSourceId: number | null;
    declare _icon: St.Icon;
    declare _statusBar: InstanceType<typeof StatusBarWidget>;
    declare _panel: PanelWidget;
    declare _settingsChangedIds: number[];
    declare _destroyed: boolean;
    declare _renderDebounceId: number | null;

    // @ts-expect-error GJS registerClass allows custom _init signatures at runtime;
    //    TypeScript cannot model the union of inherited base overloads with an
    //    additional custom argument, so property assignability with Button fails.
    _init(extension: Extension, googleQuotaSources: GoogleQuotaSources) {
      this._extension = extension;
      this._settings = extension.getSettings();
      this._store = new MonitorStore(this._settings, extension.path);
      this._store.migrate();

      super._init(0.5, _("Provider Limits"));

      this._monitors = new Map();
      this._readers = new Map();
      this._googleQuotaSources = googleQuotaSources;

      this._refreshSourceId = null;
      this._refreshStopSourceId = null;
      this._settingsChangedIds = [];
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

      this._refresh = this._createRefreshCoordinator();
      this._reconcileMonitors();
      this._connectSettingsSignals();
      this._restartRefreshTimer();
      void this.refresh();
    }

    private _dropMonitor(id: MonitorId): void {
      this._readers.get(id)?.destroy();
      this._readers.delete(id);
      this._refresh.drop(id);
    }

    private _reconcileMonitors(): void {
      const configs = this._store.list();
      const next = new Map<MonitorId, AnyMonitorConfig>();

      for (const config of configs) {
        next.set(config.id, config);
        this._store.watch(config.id);
        if (!config.enabled) {
          this._dropMonitor(config.id);
          continue;
        }
        if (this._readers.has(config.id)) continue;

        const created = this._createReader(config);
        if (created) this._readers.set(config.id, created);
      }

      for (const id of this._monitors.keys()) {
        if (next.has(id)) continue;
        this._dropMonitor(id);
        this._store.release(id);
      }

      this._monitors = next;
    }

    private _connectSettingsSignals(): void {
      const onRender = () => this._scheduleRender();

      this._store.onChange((id, key) => {
        if (READER_REBUILD_KEYS.has(key)) {
          this._dropMonitor(id);
          this._reconcileMonitors();
          this._render();
          void this.refresh();
          return;
        }
        const config = this._store.get(id);
        if (config) this._monitors.set(id, config);
        onRender();
      });

      this._settingsChangedIds.push(
        this._settings.connect(`changed::monitor-order`, () => {
          const previousIds = [...this._monitors.keys()];
          this._reconcileMonitors();
          this._render();
          if (
            previousIds.length !== this._monitors.size ||
            previousIds.some((id) => !this._monitors.has(id))
          ) {
            void this.refresh();
          }
        }),
      );
      for (const key of ["status-bar-style", "panel-style"]) {
        this._settingsChangedIds.push(this._settings.connect(`changed::${key}`, onRender));
      }
      for (const key of [
        "refresh-short-interval-seconds",
        "refresh-long-interval-seconds",
        "refresh-stable-reads-threshold",
      ]) {
        this._settingsChangedIds.push(
          this._settings.connect(`changed::${key}`, () => this._restartRefreshTimer()),
        );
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

    private _createReader(monitor: AnyMonitorConfig): BaseReader {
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
          return new GoogleReader(monitor, this._googleQuotaSources);
        default:
          return assertNever(monitor);
      }
    }

    private _createRefreshCoordinator(): RefreshCoordinator {
      return new RefreshCoordinator({
        monitors: () => this._monitors,
        readers: () => this._readers,
        now: () => Date.now(),
        onStart: () => {
          if (this._refreshStopSourceId !== null) {
            GLib.Source.remove(this._refreshStopSourceId);
            this._refreshStopSourceId = null;
          }
          this._panel.setRunning(true);
        },
        onStop: (startedAt) => this._scheduleStopRefreshIndicator(startedAt),
        onPublish: () => this._render(),
        onError: (provider, error) => logError(`reader ${provider} failed`, error),
      });
    }

    async refresh(options?: { force?: boolean }): Promise<void> {
      await this._refresh.refresh(options);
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
        if (!this._destroyed) this._panel.setRunning(false);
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

    snapshotSource(serverTime: number): SnapshotSource {
      return {
        monitors: this._monitors,
        results: this._refresh.results,
        lastRefreshAt: this._refresh.lastRefreshAt,
        fieldDefs: PROVIDER_FIELDS,
        serverTime,
        locale: this._displayLocale(),
        t: _,
      };
    }

    private _displayLocale(): string {
      return resolveLocale(
        this._settings.get_string("language"),
        GLib.getenv("LC_MESSAGES"),
        GLib.getenv("LANG"),
      );
    }

    private _render(): void {
      if (this._destroyed) return;
      const view = viewContextFor(
        this._monitors,
        this._readers,
        this._refresh.results,
        PROVIDER_FIELDS,
        this._displayLocale(),
        _,
      );
      this._statusBar.render(view);
      this._panel.render(view, this._refresh.lastRefreshAt);
    }

    private _getCurrentInterval(): number {
      return currentRefreshInterval(
        this._refresh.stableReads,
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
      this._refresh.destroy();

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
      this._monitors.clear();
      this._store.destroy();

      super.destroy();
    }
  },
);

type IndicatorBox = "left" | "right";

function resolveIndicatorBox(position: string): IndicatorBox {
  return position === "left" ? "left" : "right";
}

export default class ProviderLimitsExtension extends Extension {
  private readonly _googleQuotaSources = new GoogleQuotaSources();
  private _mounted: {
    indicator: InstanceType<typeof ProviderLimitsIndicator>;
    box: IndicatorBox;
  } | null = null;
  private _settings: Gio.Settings | null = null;
  private _mobileController: RemoteApiController | null = null;
  private _positionChangedId = 0;
  private _startupLanguageChangedId = 0;
  private _enableGeneration = 0;

  override enable(): void {
    const settings = this.getSettings();
    this._selfHealLanguage(settings);
    this._settings = settings;
    const mobileController = new RemoteApiController(settings, this.path, {
      extensionVersion: this.metadata["version-name"] ?? String(this.metadata.version ?? "unknown"),
      readSnapshot: (now) => this._mounted?.indicator.snapshotSource(now) ?? null,
    });
    this._mobileController = mobileController;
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
      this._mountIndicator(resolveIndicatorBox(settings.get_string("status-bar-position")));
      mobileController.start();
      this._positionChangedId = settings.connect("changed::status-bar-position", () => {
        if (generation !== this._enableGeneration || !this._mounted || !this._settings) return;
        const nextBox = resolveIndicatorBox(this._settings.get_string("status-bar-position"));
        if (nextBox === this._mounted.box) return;
        this._googleQuotaSources.handoffReaders(() => {
          this._unmountIndicator();
          this._mountIndicator(nextBox);
        });
      });
    };
    void initialize().catch((error: unknown) => {
      if (generation !== this._enableGeneration) return;
      if (this._startupLanguageChangedId) {
        settings.disconnect(this._startupLanguageChangedId);
        this._startupLanguageChangedId = 0;
      }
      mobileController.destroy();
      this._mobileController = null;
      this._settings = null;
      logError("failed to initialize provider limits extension", error);
    });
  }

  private _mountIndicator(box: IndicatorBox): void {
    const indicator = new ProviderLimitsIndicator(this, this._googleQuotaSources);
    this._mounted = { indicator, box };
    Main.panel.addToStatusArea(
      PROVIDER_LIMITS_UUID,
      // @ts-expect-error GJS registerClass casts our class to Button at runtime;
      //    the custom _init signature prevents structural assignability here.
      indicator,
      0,
      box,
    );
  }

  private _unmountIndicator(): void {
    const mounted = this._mounted;
    this._mounted = null;
    mounted?.indicator.destroy();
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
    this._mobileController?.destroy();
    this._mobileController = null;
    if (this._settings && this._startupLanguageChangedId) {
      this._settings.disconnect(this._startupLanguageChangedId);
    }
    this._startupLanguageChangedId = 0;
    if (this._settings && this._positionChangedId) {
      this._settings.disconnect(this._positionChangedId);
    }
    this._positionChangedId = 0;
    this._settings = null;
    this._unmountIndicator();
    this._googleQuotaSources.clear();
    clearSqliteCache();
  }
}
