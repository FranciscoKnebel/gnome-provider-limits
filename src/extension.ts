import type Gio from "gi://Gio";
import GLib from "gi://GLib";
import { Extension } from "resource:///org/gnome/shell/extensions/extension.js";

import { DEFAULT_REFRESH_SHORT_INTERVAL_SECONDS, GETTEXT_DOMAIN } from "./constants.js";
import { configureTranslations, gettext as _ } from "./helpers/gettext.js";
import { resolveLocale } from "./helpers/locale.js";
import { logError } from "./helpers/log.js";
import { type AnyMonitorConfig, type MonitorId } from "./helpers/monitor-identity.js";
import { MonitorStore } from "./helpers/monitor-store.js";
import { RefreshCoordinator } from "./helpers/refresh-coordinator.js";
import { clearSqliteCache } from "./helpers/sqlite.js";
import type { BaseReader } from "./readers/base.js";
import { ClaudeReader } from "./readers/claude.js";
import { CodexReader } from "./readers/codex.js";
import { CursorReader } from "./readers/cursor.js";
import { PROVIDER_FIELDS } from "./readers/fields.js";
import { GoogleQuotaSources, GoogleReader } from "./readers/google.js";
import { GrokReader } from "./readers/grok.js";
import { type GoApiPause, OpenCodeReader } from "./readers/opencode.js";
import { RemoteApiController } from "./server/controller.js";
import type { SnapshotSource } from "./server/snapshot.js";
import { ProviderLimitsIndicator } from "./ui/indicator.js";
import { viewContextFor } from "./ui/viewContext.js";

const MIN_REFRESH_INDICATOR_MS = 2000;
const RENDER_DEBOUNCE_MS = 150;
const READER_REBUILD_KEYS = new Set([
  "provider",
  "auth-path",
  "cli-path",
  "state-dir",
  "usage-mode",
  "collector-export",
  "collector-sdk",
  "collector-enterprise",
  "enabled",
]);

function assertNever(value: never): never {
  throw new Error(`Unexpected provider: ${String(value)}`);
}

export const MonitorSession =
  // One session lasts from enable to disable, even when GNOME Shell replaces the button.
  class MonitorSession {
    private readonly _store: MonitorStore;
    private _monitors = new Map<MonitorId, AnyMonitorConfig>();
    private readonly _readers = new Map<MonitorId, BaseReader>();
    private readonly _refresh = this._createRefreshCoordinator();
    private _refreshSourceId: number | null = null;
    private _refreshStopSourceId: number | null = null;
    private _renderDebounceId: number | null = null;
    private readonly _settingsChangedIds: number[] = [];
    private _destroyed = false;
    private _indicator: ProviderLimitsIndicator | null = null;

    constructor(
      private readonly _extension: Extension,
      private readonly _settings: Gio.Settings,
      private readonly _googleQuotaSources: GoogleQuotaSources,
      private readonly _goPause: GoApiPause,
    ) {
      this._store = new MonitorStore(_settings, _extension.path);
    }

    start(): void {
      this._store.migrate();
      this._connectSettingsSignals();
      this._reconcileMonitors();
      this._mountIndicator();
      this._restartRefreshTimer();
      void this.refresh();
    }

    private _mountIndicator(): void {
      const box = this._settings.get_string("status-bar-position") === "left" ? "left" : "right";
      if (this._indicator?.box === box) return;
      this._unmountIndicator();
      this._indicator = new ProviderLimitsIndicator(
        box,
        this._settings,
        this._extension.path,
        () => this._extension.openPreferences(),
        () => {
          void this.refresh({ force: true });
        },
      );
      this._indicator.panel.setRunning(this._refresh.running || this._refreshStopSourceId !== null);
      this._render();
    }

    private _unmountIndicator(): void {
      const indicator = this._indicator;
      this._indicator = null;
      indicator?.destroy();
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
        const current = this._monitors.get(id);
        if (key.startsWith("collector-") && key !== "collector-" + current?.usageMode) return;
        if (key === "state-dir" && current?.collector) return;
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
      this._settingsChangedIds.push(
        this._settings.connect("changed::status-bar-position", () => this._mountIndicator()),
      );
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
          return new CodexReader(monitor, this._extension.metadata["version-name"]);
        case "claude":
          return new ClaudeReader(monitor);
        case "opencode":
          return new OpenCodeReader(monitor, this._goPause);
        case "grok":
          return new GrokReader(monitor, this._extension.path);
        case "cursor":
          return new CursorReader(monitor, this._extension.path);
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
          this._indicator?.panel.setRunning(true);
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
        this._indicator?.panel.setRunning(false);
        return;
      }

      this._refreshStopSourceId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, remainingMs, () => {
        this._refreshStopSourceId = null;
        if (!this._destroyed) this._indicator?.panel.setRunning(false);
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
      if (this._destroyed || !this._indicator) return;
      const view = viewContextFor(
        this._monitors,
        this._readers,
        this._refresh.results,
        PROVIDER_FIELDS,
        this._displayLocale(),
        _,
      );
      this._indicator.statusBar.render(view);
      this._indicator.panel.render(view, this._refresh.lastRefreshAt);
    }

    private _getCurrentInterval(): number {
      return this._refresh.currentInterval({
        shortSeconds: this._settings.get_int("refresh-short-interval-seconds"),
        longSeconds: this._settings.get_int("refresh-long-interval-seconds"),
        stableReadsThreshold: this._settings.get_int("refresh-stable-reads-threshold"),
      });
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

    destroy(): void {
      this._destroyed = true;
      this._refresh.destroy();

      for (const id of this._settingsChangedIds.splice(0)) {
        this._settings.disconnect(id);
      }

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

      this._unmountIndicator();
    }
  };

export default class ProviderLimitsExtension extends Extension {
  private readonly _googleQuotaSources = new GoogleQuotaSources();
  private readonly _goPause: GoApiPause = { until: 0, status: 0 };
  private _session: InstanceType<typeof MonitorSession> | null = null;
  private _settings: Gio.Settings | null = null;
  private _mobileController: RemoteApiController | null = null;
  private _startupLanguageChangedId = 0;
  private _enableGeneration = 0;

  override enable(): void {
    const settings = this.getSettings();
    this._selfHealLanguage(settings);
    this._settings = settings;
    const mobileController = new RemoteApiController(settings, this.path, {
      extensionVersion: this.metadata["version-name"] ?? String(this.metadata.version ?? "unknown"),
      readSnapshot: (now) => this._session?.snapshotSource(now) ?? null,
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
      this._session = new MonitorSession(this, settings, this._googleQuotaSources, this._goPause);
      this._session.start();
      mobileController.start();
    };
    void initialize().catch((error: unknown) => {
      if (generation !== this._enableGeneration) return;
      this.disable();
      logError("failed to initialize provider limits extension", error);
    });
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
    this._settings = null;
    this._session?.destroy();
    this._session = null;
    this._googleQuotaSources.clear();
    clearSqliteCache();
  }
}
