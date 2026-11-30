import Gio from "gi://Gio";
import GLib from "gi://GLib";

import { gettext as _ } from "../helpers/gettext.js";
import { HttpClient, TokenError } from "../helpers/http.js";
import { logWarn } from "../helpers/log.js";
import { resolveAuthFilePath } from "../helpers/monitor-source.js";
import { resolveGrokAuthPath } from "../helpers/paths.js";
import { BaseReader, FieldStatus, type FieldResult, type ReaderResult } from "./base.js";
import { type GrokUsage, normalizeGrokUsagePayload, parseGrokAuth } from "./grokParser.js";

const GROK_BASE_URL = "https://cli-chat-proxy.grok.com/v1";

Gio._promisify(Gio.File.prototype, "load_contents_async", "load_contents_finish");

export class GrokReader extends BaseReader<"grok"> {
  private _http: HttpClient | null = null;
  private _destroyed = false;
  private readonly _cancellable = new Gio.Cancellable();

  override destroy(): void {
    this._destroyed = true;
    this._cancellable.cancel();
    this._http?.destroy();
    this._http = null;
    super.destroy();
  }

  private _assertAlive(): void {
    if (this._destroyed) throw new Error("Grok Reader destroyed");
  }

  async read(): Promise<ReaderResult> {
    this._assertAlive();
    const pathsTried = ["auth-file"];
    let auth = null;
    try {
      const homeDir = GLib.get_home_dir();
      const path = resolveAuthFilePath(
        this.monitor,
        homeDir,
        null,
        resolveGrokAuthPath({ GROK_HOME: GLib.getenv("GROK_HOME") }, homeDir),
      );
      const [contents] = await Gio.File.new_for_path(path).load_contents_async(this._cancellable);
      auth = parseGrokAuth(new TextDecoder().decode(contents));
    } catch {
      logWarn("grok auth file unavailable");
    }

    this._assertAlive();
    if (!auth) {
      return this._lastGoodOrError(
        _("Grok: no valid login. Run `grok login` to sign in."),
        pathsTried,
      );
    }

    if (!this._http) this._http = new HttpClient();
    const headers: Record<string, string> = {
      Authorization: `Bearer ${auth.token}`,
      "x-xai-token-auth": "xai-grok-cli",
      Accept: "application/json",
    };
    if (auth.userId) headers["x-userid"] = auth.userId;

    pathsTried.push("credits-api");
    let payload: unknown;
    try {
      payload = await this._http.getJson(`${GROK_BASE_URL}/billing?format=credits`, { headers });
    } catch (error) {
      logWarn("grok subscription credits request failed");
      return this._lastGoodOrError(
        error instanceof TokenError
          ? _("Grok: login rejected. Run `grok login` to sign in again.")
          : _("Grok: subscription credits unavailable. Try again later."),
        pathsTried,
      );
    }

    this._assertAlive();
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

    let plan: string | null = null;
    pathsTried.push("settings-api");
    try {
      const settings = await this._http.getJson(`${GROK_BASE_URL}/settings`, { headers });
      if (settings && typeof settings === "object" && "subscription_tier_display" in settings) {
        const value = settings.subscription_tier_display;
        if (typeof value === "string" && value.trim()) plan = value.trim();
      }
    } catch {
      logWarn("grok subscription plan unavailable");
    }

    this._assertAlive();
    const fields = this._fieldsFromUsage(usage, plan);
    return this._finalizeResult(
      this._classifyResult(fields, pathsTried, "Grok"),
      pathsTried,
      _("Grok: subscription credits unavailable. Try again later."),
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
