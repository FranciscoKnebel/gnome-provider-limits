# Provider terms and account restrictions

Reviewed on 27 December 2026 against [commit 621ee9b](https://github.com/FranciscoKnebel/gnome-provider-limits/tree/621ee9b3447f2814dfdbcb8a4dd41d9d7e6eff35)
and the public terms linked below. Your plan, region or organization may have
different terms. Providers can restrict automated access even for read-only
usage checks. No integration can guarantee that an account will remain unrestricted.

## Before enabling the extension

- **Keep Google off on releases v0.4.0 through v0.5.0.** Use a build with the
  [Antigravity CLI change](#google-gemini--antigravity) and the official, unmodified CLI.
- **Check permission before using the other five Readers.** We could not confirm
  authorization for their exact requests. If in doubt, leave those Monitors off
  and check usage in the Provider's own tools.

Open **Preferences → Monitors** with the extension off. A fresh configuration
enables Codex, Claude and OpenCode Go. Adding a Monitor enables it immediately.
Turn off **every** Monitor for a Provider to stop its reads. Changing Visibility,
hiding Fields or turning off Mobile access leaves the Reader active.

The [extension](src/extension.ts) starts a Refresh as soon as you enable it.
The [default intervals](src/schemas/org.gnome.shell.extensions.gnome-provider-limits.gschema.xml)
are 10 seconds while readings change and 120 seconds once stable. The
[Android Client](api/README.md) reads existing snapshots and cannot trigger a
Provider Refresh. See [Security and data flow](SECURITY.md) for credential handling.

## Google (Gemini / Antigravity)

[Google's Antigravity Additional Terms §6](https://antigravity.google/terms/)
prohibit using Antigravity credentials directly outside the official runtime.
They expressly permit “running the unmodified Antigravity harness through its
supported interfaces” and allow suspension for violations, with an appeal process.
The [CLI guide](https://antigravity.google/docs/cli/commands/usage/#checking-usage-from-your-shell)
documents `agy usage --json` for scripts.

**Check the build before enabling Google.** Both the
[v0.5.0 release](https://github.com/FranciscoKnebel/gnome-provider-limits/releases/tag/v0.5.0)
and the reviewed source report version 0.5.0. With the extension off, check
which setting the Google Monitor offers in Preferences.

- **Authentication file** identifies the [older Reader](https://github.com/FranciscoKnebel/gnome-provider-limits/blob/v0.5.0/src/readers/google.ts).
  It can use Antigravity credentials, including ones found in T3 Code state, to
  call Google directly. That use conflicts with §6. Clearing the path still
  allows automatic discovery. Disable Google until you upgrade.
- **CLI path** identifies the [Reader](src/readers/google.ts) introduced by
  [commit c40f5ea](https://github.com/FranciscoKnebel/gnome-provider-limits/commit/c40f5eabf6c74fe2129828076bf9eb1603fc06a7).
  Its [quota check](src/readers/googleQuota.ts) runs `agy --log-file /dev/null usage --json`.
  The CLI handles sign-in and network requests. The extension neither reads
  Antigravity tokens nor sends model prompts. Use the official CLI 1.5.22 or
  newer. The extension cannot certify a custom executable.

The CLI flow matches the documented interface. While enabled, the extension
waits five minutes between background reads of the same executable. Force
Refresh can run sooner. Google does not specify a polling interval in the quota
guide. The [Reader tests](tests/readers/google-read.test.mjs) check the command,
the cooldown and the absence of direct HTTP calls using local fixtures.

## Codex

The [Codex Reader](src/readers/codex.ts) uses the local ChatGPT session to
request usage and Reset Credits directly from `chatgpt.com/backend-api/wham/`.
It never redeems credits. SQLite is a fallback, so enabling Codex can still
make both requests even when local data exists.

[OpenAI's Terms of Use](https://openai.com/policies/terms-of-use/) say users may
not “automatically or programmatically extract data or Output”. The
[Europe terms](https://openai.com/policies/eu-terms-of-use/) and
[Services Agreement §3.3(f)](https://openai.com/policies/services-agreement/)
also restrict extraction.
OpenAI documents [`account/rateLimits/read` through Codex App Server](https://learn.chatgpt.com/docs/app-server#6-rate-limits-chatgpt).
That documentation does not establish permission for these direct requests.

## Claude

The [Claude Reader](src/readers/claude.ts) reads Claude Code's subscription token
and calls `/api/oauth/usage`. If that fails, it can send `/usage` and `/exit`
to Claude Code through standard input.

[Anthropic's Consumer Terms §3, item 7](https://www.anthropic.com/legal/consumer-terms#3-use-of-our-services)
require an Anthropic API key or explicit permission for automated access.
[Claude Code's credential rules](https://code.claude.com/docs/en/legal-and-compliance#authentication-and-credential-use)
say developers “may not collect, store, or intermediate Claude.ai credentials or
session tokens”. Direct token reuse appears to conflict with that rule.
We found no specific permission for the automated fallback. Claude Code can show
[rate limits in its own status line](https://code.claude.com/docs/en/statusline).

## OpenCode Go

The [Go guide](https://opencode.ai/docs/console/go/#usage) explicitly describes
showing limits “in your own client” using a Go API key at `/inference/go/v1/usage`.
The [OpenCode Go Reader](src/readers/opencode.ts) uses `/zen/go/v1/usage` and can
select a stored access token before an API key. [OpenCode's own implementation](https://github.com/anomalyco/opencode/blob/51b58b1b9828d77213ecf8837f617f4088db282b/packages/core/src/usage-limits.ts#L180-L195)
uses that route too. The [Terms of Use, restriction items 4, 5 and 11](https://opencode.ai/legal/terms-of-service#are-there-restrictions)
prohibit evading limits across accounts, automated extraction and scraping.
The guide does not establish permission for third parties to reuse a stored
session on the route this Reader calls.

## Grok / SuperGrok

The [Grok Reader](src/readers/grok.ts) reuses a Grok Build session for billing
and plan requests to `cli-chat-proxy.grok.com`. The
[consumer terms §3](https://spacexsi.com/legal/terms-of-service#3-using-our-service)
incorporate the [Acceptable Use Policy](https://spacexsi.com/legal/acceptable-use-policy),
which prohibits “unauthorized automated or non-human means” of access.
Grok Build documents [`/usage`](https://docs.grok.com/build/modes-and-commands)
for checking credits. We found no corresponding permission for a third party
to poll the CLI endpoints directly.

## Cursor

The [Cursor Reader](src/readers/cursor.ts) uses a local session or exchanges an
API key and calls `DashboardService/GetCurrentPeriodUsage` and `GetPlanInfo`
directly. [Cursor's Terms §1.5(viii)](https://cursor.com/terms-of-service)
restrict data extraction. Its [Acceptable Use Policy](https://cursor.com/acceptable-use-policy)
prohibits “Accessing the Service through automated or non-human means”.
These restrictions raise a conflict even when the requests match the SDK's
format. The [Enterprise Admin API](https://docs.grok.com/build/agents-window/api)
documents a separate interface for team usage.

For both Grok and Cursor, [X Subscription consumer terms §3](https://spacexsi.com/legal/x-subscription-terms-of-service#3-using-our-service)
also restrict data extraction where that agreement applies.
