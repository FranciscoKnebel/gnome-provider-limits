import Gio from "gi://Gio";
import GLib from "gi://GLib";

import { gettext as _ } from "../helpers/gettext.js";
import { HttpError, TokenError } from "../helpers/http.js";
import { logWarn } from "../helpers/log.js";
import type { MonitorConfig } from "../helpers/monitor-identity.js";
import { monitorSource } from "../helpers/monitor-source.js";
import {
  resolveGoogleAdcAuthPaths,
  resolveGooglePrimaryAuthPaths,
  type Env,
} from "../helpers/paths.js";
import {
  FieldStatus,
  type FieldResult,
  type AbsentFieldStatus,
  type ReaderResult,
  type WindowFieldNames,
} from "./base.js";
import {
  GOOGLE_CLOUDCODE_DAILY_URL,
  GOOGLE_OAUTH_TOKEN_URL,
  GOOGLE_WINDOW_IDS,
  hasActiveGoogleUsage,
  hasCompleteActiveGoogleUsage,
  hasUsableGoogleUsage,
  isAntigravityAuthPath,
  mergeGoogleUsage,
  normalizeGoogleAvailableModels,
  normalizeGoogleQuotaSummary,
  parseGoogleAuth,
  parseGoogleTier,
  parseGoogleTokenResponse,
  resolveGoogleQuotaEndpoints,
  type GoogleAuth,
  type GoogleTier,
  type GoogleUsage,
  type GoogleWindow,
  type GoogleWindowId,
} from "./googleParser.js";
import { ScopedReader } from "./scoped.js";

function hasErrorMatches(
  value: unknown,
): value is { matches(domain: unknown, code: number): boolean } {
  return (
    typeof value === "object" &&
    value !== null &&
    "matches" in value &&
    typeof value.matches === "function"
  );
}

const GOOGLE_USER_AGENT = "antigravity/hub/2.24.0 (aidev_client; os_type=linux; arch=x64)";
const LOAD_CODE_ASSIST_BODY = {
  metadata: {
    ideType: "IDE_UNSPECIFIED",
    platform: "PLATFORM_UNSPECIFIED",
    pluginType: "GEMINI",
  },
};

if (Gio.File?.prototype) {
  Gio._promisify(Gio.File.prototype, "load_contents_async", "load_contents_finish");
  Gio._promisify(Gio.File.prototype, "enumerate_children_async", "enumerate_children_finish");
  Gio._promisify(Gio.File.prototype, "query_info_async", "query_info_finish");
}
if (Gio.FileEnumerator?.prototype) {
  Gio._promisify(Gio.FileEnumerator.prototype, "next_files_async", "next_files_finish");
  Gio._promisify(Gio.FileEnumerator.prototype, "close_async", "close_finish");
}

function makeGoogleHeaders(token: string): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    "User-Agent": GOOGLE_USER_AGENT,
    Accept: "application/json",
  };
}

function hostFromEndpoint(endpoint: string): string {
  return endpoint.replace(/^https?:\/\//, "").replace(/\/.*$/, "");
}

function pushOnce(list: string[], entry: string): void {
  if (!list.includes(entry)) list.push(entry);
}

interface CandidateQuotaOutcome {
  auth: GoogleAuth;
  accessToken: string;
  usage: GoogleUsage;
  endpointUsed: string;
}

interface GoogleWindowSpec {
  readonly fields: WindowFieldNames<"google">;
  readonly fiveHour: boolean;
}

const GOOGLE_WINDOW_SPECS: Record<GoogleWindowId, GoogleWindowSpec> = {
  session: {
    fiveHour: true,
    fields: {
      used: "used_percent_session",
      remaining: "remaining_percent_session",
      reset: "reset_at_session",
    },
  },
  weekly: {
    fiveHour: false,
    fields: {
      used: "used_percent_weekly",
      remaining: "remaining_percent_weekly",
      reset: "reset_at_weekly",
    },
  },
  thirdPartySession: {
    fiveHour: true,
    fields: {
      used: "used_percent_3p_session",
      remaining: "remaining_percent_3p_session",
      reset: "reset_at_3p_session",
    },
  },
  thirdPartyWeekly: {
    fiveHour: false,
    fields: {
      used: "used_percent_3p_weekly",
      remaining: "remaining_percent_3p_weekly",
      reset: "reset_at_3p_weekly",
    },
  },
};

const ABSENT_WINDOW_STATUS: Record<Exclude<GoogleWindow["state"], "present">, AbsentFieldStatus> = {
  unreported: FieldStatus.UNAVAILABLE,
  disabled: FieldStatus.NOT_APPLICABLE,
  malformed: FieldStatus.UNAVAILABLE,
};

export class GoogleReader extends ScopedReader<"google"> {
  constructor(monitor: MonitorConfig<"google">) {
    super(monitor, "Google");
  }

  private async _discoverT3AntigravityTokenPaths(
    home: string,
    cancellable: Gio.Cancellable,
  ): Promise<string[]> {
    const rootPath = GLib.build_filenamev([home, ".t3", "userdata", "providers", "antigravity"]);
    const rootDir = Gio.File.new_for_path(rootPath);
    if (typeof rootDir.enumerate_children_async !== "function") return [];

    const priority = GLib.PRIORITY_DEFAULT ?? 0;
    const flags = Gio.FileQueryInfoFlags?.NOFOLLOW_SYMLINKS ?? Gio.FileQueryInfoFlags?.NONE ?? 0;
    const dirType = Gio.FileType?.DIRECTORY ?? 2;
    const entries: { path: string; mtime: number }[] = [];

    try {
      const enumerator = await rootDir.enumerate_children_async(
        "standard::name,standard::type",
        flags,
        priority,
        cancellable,
      );
      this._assertActive(cancellable);
      try {
        for (;;) {
          const infos = await enumerator.next_files_async(32, priority, cancellable);
          this._assertActive(cancellable);
          if (infos.length === 0) break;

          for (const info of infos) {
            if (info.get_file_type() !== dirType) continue;
            const tokenPath = GLib.build_filenamev([
              rootPath,
              info.get_name(),
              "antigravity-acp",
              "acp_token.json",
            ]);
            const tokenFile = Gio.File.new_for_path(tokenPath);
            try {
              const tokenInfo = await tokenFile.query_info_async(
                "time::modified",
                flags,
                priority,
                cancellable,
              );
              this._assertActive(cancellable);
              const mtime = tokenInfo.get_modification_date_time()?.to_unix() ?? 0;
              entries.push({ path: tokenPath, mtime });
            } catch {
              this._assertActive(cancellable);
            }
          }
        }
      } finally {
        try {
          await enumerator.close_async(priority, null);
        } catch {
          // Ignore close errors during cleanup.
        }
      }
    } catch {
      this._assertActive(cancellable);
      return [];
    }

    this._assertActive(cancellable);
    return entries.toSorted((a, b) => b.mtime - a.mtime).map((e) => e.path);
  }

  private async _readAuthFile(
    path: string,
    cancellable: Gio.Cancellable,
    warnIfMissing: boolean,
  ): Promise<GoogleAuth | null> {
    try {
      const [contents] = await Gio.File.new_for_path(path).load_contents_async(cancellable);
      this._assertActive(cancellable);
      return parseGoogleAuth(new TextDecoder().decode(contents));
    } catch (error) {
      this._assertActive(cancellable);
      const isNotFound =
        hasErrorMatches(error) && error.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND);
      if (warnIfMissing || !isNotFound) {
        logWarn("google auth file unavailable", error);
      }
      return null;
    }
  }

  private async _refreshAccessToken(
    auth: GoogleAuth,
    cancellable: Gio.Cancellable,
    pathsTried: string[],
  ): Promise<string | null> {
    if (!auth.refreshToken || !auth.clientId || !auth.clientSecret) return null;
    pushOnce(pathsTried, "oauth-refresh");
    const http = this._getHttp();
    let response: unknown;
    try {
      response = await http.postForm(
        GOOGLE_OAUTH_TOKEN_URL,
        {
          client_id: auth.clientId,
          client_secret: auth.clientSecret,
          refresh_token: auth.refreshToken,
          grant_type: "refresh_token",
        },
        {
          headers: { Accept: "application/json" },
          cancellable,
          noRedirect: true,
        },
      );
    } catch (error) {
      if (
        error instanceof HttpError &&
        error.statusCode === 400 &&
        typeof error.payload === "object" &&
        error.payload !== null &&
        "error" in error.payload &&
        error.payload.error === "invalid_grant"
      ) {
        throw new TokenError("Google OAuth refresh grant rejected", 400);
      }
      throw error;
    }
    this._assertActive(cancellable);
    return parseGoogleTokenResponse(response);
  }

  private async _fetchEndpointUsage(
    endpoint: string,
    token: string,
    projectId: string | null,
    cancellable: Gio.Cancellable,
  ): Promise<GoogleUsage | null> {
    const headers = makeGoogleHeaders(token);
    const body = projectId ? { project: projectId } : {};
    const requestedAtMs = Date.now();
    const http = this._getHttp();

    let summary: GoogleUsage | null = null;
    try {
      const summaryRaw = await http.postJson(
        `${endpoint}/v1internal:retrieveUserQuotaSummary`,
        body,
        {
          headers,
          cancellable,
          noRedirect: true,
        },
      );
      this._assertActive(cancellable);
      summary = normalizeGoogleQuotaSummary(summaryRaw, requestedAtMs);
      if (summary && hasActiveGoogleUsage(summary)) return summary;
    } catch (error) {
      this._assertActive(cancellable);
      if (error instanceof TokenError && error.statusCode === 401) throw error;
      logWarn("google quota summary request failed", error);
    }

    try {
      const modelsRaw = await http.postJson(`${endpoint}/v1internal:fetchAvailableModels`, body, {
        headers,
        cancellable,
        noRedirect: true,
      });
      this._assertActive(cancellable);
      const merged = mergeGoogleUsage(
        normalizeGoogleAvailableModels(modelsRaw, requestedAtMs),
        summary,
      );
      return hasUsableGoogleUsage(merged) ? merged : null;
    } catch (error) {
      this._assertActive(cancellable);
      if (summary && hasUsableGoogleUsage(summary)) return summary;
      if (error instanceof TokenError && error.statusCode === 401) throw error;
      logWarn("google models request failed", error);
      return null;
    }
  }

  private async _queryQuotaWithToken(
    token: string,
    projectId: string | null,
    endpoints: readonly [string, string],
    cancellable: Gio.Cancellable,
  ): Promise<{ usage: GoogleUsage | null; endpointUsed: string }> {
    let combined: GoogleUsage | null = null;
    let endpointUsed = endpoints[0];
    let lastError: unknown = null;

    for (const endpoint of endpoints) {
      try {
        const current = await this._fetchEndpointUsage(endpoint, token, projectId, cancellable);
        if (current) {
          if (!combined || (!hasActiveGoogleUsage(combined) && hasActiveGoogleUsage(current))) {
            endpointUsed = endpoint;
          }
          combined = mergeGoogleUsage(combined, current);
          if (
            hasCompleteActiveGoogleUsage(combined) ||
            (endpoint === GOOGLE_CLOUDCODE_DAILY_URL && hasActiveGoogleUsage(combined))
          ) {
            break;
          }
        }
      } catch (error) {
        this._assertActive(cancellable);
        if (error instanceof TokenError && error.statusCode === 401 && !combined) {
          throw error;
        }
        lastError = error;
        if (!combined) {
          logWarn("google quota endpoint failed", error);
        }
      }
    }

    if (!combined && lastError) throw lastError;
    return { usage: combined, endpointUsed };
  }

  async read(): Promise<ReaderResult> {
    const pathsTried: string[] = [];

    return this._runRead(pathsTried, async (cancellable) => {
      const home = GLib.get_home_dir();
      const customPath = monitorSource(this.monitor, home).authPath ?? "";
      pathsTried.push("auth-file");

      const env: Env = {
        XDG_CONFIG_HOME: GLib.getenv("XDG_CONFIG_HOME"),
        GEMINI_CLI_HOME: GLib.getenv("GEMINI_CLI_HOME"),
        GEMINI_HOME: GLib.getenv("GEMINI_HOME"),
        CLOUDSDK_CONFIG: GLib.getenv("CLOUDSDK_CONFIG"),
        GOOGLE_APPLICATION_CREDENTIALS: GLib.getenv("GOOGLE_APPLICATION_CREDENTIALS"),
        ANTIGRAVITY_ACP_TOKEN_PATH: GLib.getenv("ANTIGRAVITY_ACP_TOKEN_PATH"),
      };

      const seenPaths = new Set<string>();
      let sawValidAuthFile = false;
      let sawTokenRejection = false;
      let fatalQuotaError: unknown = null;
      let resolved: CandidateQuotaOutcome | null = null;

      const tryCandidatePaths = async (
        candidates: readonly string[],
        warnIfMissing: boolean,
      ): Promise<boolean> => {
        for (const candidate of candidates) {
          if (seenPaths.has(candidate)) continue;
          seenPaths.add(candidate);

          const auth = await this._readAuthFile(candidate, cancellable, warnIfMissing);
          if (!auth) continue;

          sawValidAuthFile = true;

          let accessToken = auth.accessToken;
          if (!accessToken) {
            try {
              accessToken = await this._refreshAccessToken(auth, cancellable, pathsTried);
            } catch (error) {
              this._assertActive(cancellable);
              logWarn("google oauth token refresh failed", error);
              if (error instanceof TokenError) {
                sawTokenRejection = true;
                continue;
              }
              fatalQuotaError = error;
              return true;
            }
            if (!accessToken) {
              sawTokenRejection = true;
              continue;
            }
          }

          const endpoints = resolveGoogleQuotaEndpoints(
            auth.projectId,
            isAntigravityAuthPath(candidate),
          );
          pushOnce(pathsTried, "quota-api");

          let usage: GoogleUsage | null = null;
          let endpointUsed: string = endpoints[0];
          try {
            const outcome = await this._queryQuotaWithToken(
              accessToken,
              auth.projectId,
              endpoints,
              cancellable,
            );
            usage = outcome.usage;
            endpointUsed = outcome.endpointUsed;
          } catch (error) {
            this._assertActive(cancellable);
            if (error instanceof TokenError && auth.accessToken && auth.refreshToken) {
              try {
                const refreshed = await this._refreshAccessToken(auth, cancellable, pathsTried);
                if (!refreshed) {
                  sawTokenRejection = true;
                  continue;
                }
                accessToken = refreshed;
                const retryOutcome = await this._queryQuotaWithToken(
                  accessToken,
                  auth.projectId,
                  endpoints,
                  cancellable,
                );
                usage = retryOutcome.usage;
                endpointUsed = retryOutcome.endpointUsed;
              } catch (retryError) {
                this._assertActive(cancellable);
                logWarn("google quota request failed", retryError);
                if (retryError instanceof TokenError) {
                  sawTokenRejection = true;
                  continue;
                }
                fatalQuotaError = retryError;
                return true;
              }
            } else {
              logWarn("google quota request failed", error);
              if (error instanceof TokenError) {
                sawTokenRejection = true;
                continue;
              }
              fatalQuotaError = error;
              return true;
            }
          }

          if (usage) {
            resolved = { auth, accessToken, usage, endpointUsed };
            return true;
          }
        }
        return false;
      };

      if (customPath) {
        await tryCandidatePaths([customPath], true);
      } else {
        let done = await tryCandidatePaths(resolveGooglePrimaryAuthPaths(env, home), false);
        if (!done) {
          const t3Paths = await this._discoverT3AntigravityTokenPaths(home, cancellable);
          if (t3Paths.length > 0) {
            done = await tryCandidatePaths(t3Paths, false);
          }
        }
        if (!done) {
          await tryCandidatePaths(resolveGoogleAdcAuthPaths(env, home), false);
        }
      }

      if (!resolved) {
        if (!sawValidAuthFile) {
          return this._lastGoodOrError(
            _("Google: no valid login. Sign in with Gemini CLI or Antigravity."),
            pathsTried,
          );
        }
        if (sawTokenRejection && !fatalQuotaError) {
          return this._lastGoodOrError(
            _("Google: login rejected. Sign in again with Gemini CLI or Antigravity."),
            pathsTried,
          );
        }
        return this._lastGoodOrError(
          _("Google: subscription quota unavailable. Try again later."),
          pathsTried,
        );
      }

      const { auth, accessToken, usage, endpointUsed } = resolved as CandidateQuotaOutcome;

      let tier: GoogleTier | null = null;
      pushOnce(pathsTried, "tier-api");
      const http = this._getHttp();
      try {
        const tierPayload = await http.postJson(
          `${endpointUsed}/v1internal:loadCodeAssist`,
          auth.projectId
            ? { ...LOAD_CODE_ASSIST_BODY, cloudaicompanionProject: auth.projectId }
            : LOAD_CODE_ASSIST_BODY,
          {
            headers: makeGoogleHeaders(accessToken),
            cancellable,
            noRedirect: true,
          },
        );
        this._assertActive(cancellable);
        tier = parseGoogleTier(tierPayload);
      } catch (error) {
        this._assertActive(cancellable);
        logWarn("google subscription tier unavailable", error);
      }

      const fields = this._fieldsFromUsage(usage, tier, endpointUsed);

      return this._finalizeResult(
        this._classifyResult(fields, pathsTried, "Google"),
        pathsTried,
        _("Google: subscription quota unavailable. Try again later."),
      );
    });
  }

  private _fieldsFromUsage(
    usage: GoogleUsage,
    tier: GoogleTier | null,
    endpointUsed: string,
  ): FieldResult[] {
    const plan = tier?.name ?? tier?.id ?? null;
    const weeklyOnlyTier = tier?.supportsFiveHourWindows === false;
    const fields: FieldResult[] = [];
    for (const id of GOOGLE_WINDOW_IDS) {
      const spec = GOOGLE_WINDOW_SPECS[id];
      const names = spec.fields;
      const window = usage[id];
      if (window.state === "present") {
        const data = window.usage;
        const resetAt = data.reset.state === "present" ? data.reset.at : null;
        const resetStatus =
          data.reset.state === "idle" ? FieldStatus.NOT_APPLICABLE : FieldStatus.UNAVAILABLE;
        fields.push(
          ...this._makeWindowFields(
            names,
            { used_percent: data.usedPercent, reset_at: resetAt },
            resetStatus,
          ),
        );
        continue;
      }
      const unsupportedPlanWindow =
        window.state === "unreported" && spec.fiveHour && weeklyOnlyTier;
      const status = unsupportedPlanWindow
        ? FieldStatus.NOT_APPLICABLE
        : ABSENT_WINDOW_STATUS[window.state];
      fields.push(...this._makeAbsentWindowFields(names, status));
    }

    fields.push(this._makeField("limit_reached", usage.limitReached, FieldStatus.OK));
    fields.push(this._makeField("plan_type", plan, FieldStatus.OK));
    fields.push(this._makeField("usage_source", hostFromEndpoint(endpointUsed), FieldStatus.OK));
    return fields;
  }
}
