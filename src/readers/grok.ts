import Gio from "gi://Gio";
import GLib from "gi://GLib";

import { gettext as _ } from "../helpers/gettext.js";
import { HttpClient, TokenError } from "../helpers/http.js";
import { logWarn } from "../helpers/log.js";
import { resolveAuthFilePath } from "../helpers/monitor-source.js";
import { resolveGrokAuthPath } from "../helpers/paths.js";
import { ReadScope } from "../helpers/read-scope.js";
import { BaseReader, FieldStatus, type FieldResult, type ReaderResult } from "./base.js";
import { type GrokUsage, normalizeGrokUsagePayload, parseGrokAuth } from "./grokParser.js";

const GROK_BASE_URL = "https://cli-chat-proxy.grok.com/v1";

Gio._promisify(Gio.File.prototype, "load_contents_async", "load_contents_finish");

export class GrokReader extends BaseReader<"grok"> {
  private _http: HttpClient | null = null;
  private readonly _scope = new ReadScope("Grok");

  override destroy(): void {
    this._scope.destroy();
    this._http?.destroy();
    this._http = null;
    super.destroy();
  }

  private _getHttp(): HttpClient {
    this._scope.assertAlive();
    if (!this._http) this._http = new HttpClient();
    return this._http;
  }

  private async _readAuth(cancellable: Gio.Cancellable) {
    try {
      const homeDir = GLib.get_home_dir();
      const path = resolveAuthFilePath(
        this.monitor,
        homeDir,
        null,
        resolveGrokAuthPath({ GROK_HOME: GLib.getenv("GROK_HOME") }, homeDir),
      );
      const [contents] = await Gio.File.new_for_path(path).load_contents_async(cancellable);
      return parseGrokAuth(new TextDecoder().decode(contents));
    } catch {
      this._scope.assertActive(cancellable);
      logWarn("grok auth file unavailable");
      return null;
    }
  }

  private async _fetchPlan(
    http: HttpClient,
    headers: Record<string, string>,
    cancellable: Gio.Cancellable,
  ): Promise<string | null> {
    try {
      const settings = await http.getJson(`${GROK_BASE_URL}/settings`, {
        headers,
        cancellable,
        noRedirect: true,
      });
      if (settings && typeof settings === "object" && "subscription_tier_display" in settings) {
        const value = settings.subscription_tier_display;
        if (typeof value === "string" && value.trim()) return value.trim();
      }
    } catch {
      this._scope.assertActive(cancellable);
      logWarn("grok subscription plan unavailable");
    }
    return null;
  }

  async read(): Promise<ReaderResult> {
    const pathsTried = ["auth-file"];

    return this._scope.run(
      async (cancellable) => {
        const auth = await this._readAuth(cancellable);
        this._scope.assertActive(cancellable);
        if (!auth) {
          return this._lastGoodOrError(
            _("Grok: no valid login. Run `grok login` to sign in."),
            pathsTried,
          );
        }

        const http = this._getHttp();
        const headers: Record<string, string> = {
          Authorization: `Bearer ${auth.token}`,
          "x-xai-token-auth": "xai-grok-cli",
          Accept: "application/json",
        };
        if (auth.userId) headers["x-userid"] = auth.userId;

        pathsTried.push("credits-api");
        let payload: unknown;
        try {
          payload = await http.getJson(`${GROK_BASE_URL}/billing?format=credits`, {
            headers,
            cancellable,
            noRedirect: true,
          });
        } catch (error) {
          this._scope.assertActive(cancellable);
          logWarn("grok subscription credits request failed");
          return this._lastGoodOrError(
            error instanceof TokenError
              ? _("Grok: login rejected. Run `grok login` to sign in again.")
              : _("Grok: subscription credits unavailable. Try again later."),
            pathsTried,
          );
        }

        this._scope.assertActive(cancellable);
        const usage = normalizeGrokUsagePayload(payload);
        if (
          !usage ||
          (usage.usedPercent === null && usage.resetAt === null && usage.prepaidBalance === null)
        ) {
          return this._lastGoodOrError(
            _("Grok: subscription credits unavailable. Try again later."),
            pathsTried,
          );
        }

        pathsTried.push("settings-api");
        const plan = await this._fetchPlan(http, headers, cancellable);
        this._scope.assertActive(cancellable);
        const fields = this._fieldsFromUsage(usage, plan);
        return this._finalizeResult(
          this._classifyResult(fields, pathsTried, "Grok"),
          pathsTried,
          _("Grok: subscription credits unavailable. Try again later."),
        );
      },
      () => this._errorResult("Grok: read cancelled.", pathsTried),
    );
  }

  private _fieldsFromUsage(usage: GrokUsage, plan: string | null): FieldResult[] {
    return [
      ...this._makeWindowFields(
        {
          used: "used_percent_credits",
          remaining: "remaining_percent_credits",
          reset: "reset_at_credits",
        },
        {
          used_percent: usage.usedPercent,
          reset_at: usage.resetAt,
        },
      ),
      this._makeField("prepaid_balance", usage.prepaidBalance, FieldStatus.OK),
      this._makeField("unified_billing", usage.unifiedBilling, FieldStatus.OK),
      this._makeField("plan_type", plan, FieldStatus.OK),
      this._makeField("usage_source", "cli-chat-proxy.grok.com", FieldStatus.OK),
    ];
  }
}
