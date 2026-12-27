# Provider terms and account restrictions

Reviewed on 27 December 2026. This review compares the Readers in this
checkout with the public terms and product documentation linked below.
It does not certify a particular account or guarantee uninterrupted access.
Your plan, region, organization and later changes to the terms may affect
which features you may use. Disable any Monitor whose use is not authorized.

## Before enabling the extension

**Use a build that contains the [local helper](src/provider-usage.py) and
the Readers described here.** See [setup and migration](README.md#provider-dependencies).
In Preferences, Claude should offer a status line directory, and Grok and
Cursor should offer a Usage source menu. No Monitor should ask for a login file.

- The [v0.5.0 ZIP](https://github.com/FranciscoKnebel/gnome-provider-limits/releases/tag/v0.5.0)
  predates these changes. Keep the extension disabled on that build.
  In particular, keep Google off on v0.4.0 through v0.5.0.
- [Earlier source](https://github.com/FranciscoKnebel/gnome-provider-limits/tree/621ee9b3447f2814dfdbcb8a4dd41d9d7e6eff35/src/readers)
  had already switched Google to its CLI, but could still reuse saved logins
  for the other five Providers. Checking the version number or the Google
  setting alone cannot identify this update.
- The only direct Provider HTTP request from a Reader is an optional
  OpenCode Go usage check. The official CLIs handle Codex and Google access.
  Claude reads a file. Grok and Cursor read a local file or start the optional
  [collector](#optional-grok-and-cursor-collectors). No Reader sends prompts,
  changes plans, redeems credits or switches accounts to bypass a limit.

Open **Preferences → Monitors** with the extension off. A fresh configuration
enables Codex, Claude and OpenCode Go. Adding a Monitor enables it immediately.
Turn off **every** Monitor for a Provider to stop its reads. Changing Visibility,
hiding Fields or turning off Mobile access leaves the Reader active.

The [extension](src/extension.ts) starts a Refresh as soon as you enable it.
The [default intervals](src/schemas/org.gnome.shell.extensions.gnome-provider-limits.gschema.xml)
are 10 seconds while readings change and 120 seconds once stable. Codex
and OpenCode Go wait five minutes between scheduled reads per Monitor.
Google shares a five-minute interval by executable. These are local safeguards,
not polling permissions granted by the Providers. Force Refresh can run sooner
unless OpenCode has rejected the key or requested a pause. The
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
and this checkout report version 0.5.0. With the extension off, check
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

[OpenAI's Terms of Use](https://openai.com/policies/terms-of-use/) restrict
automatic extraction of data or Output. The
[Europe terms](https://openai.com/policies/eu-terms-of-use/) and
[Services Agreement §3.3(f)](https://openai.com/policies/services-agreement/)
also restrict extraction. The
[Codex App Server guide](https://learn.chatgpt.com/docs/app-server#6-rate-limits-chatgpt)
documents `account/rateLimits/read` for clients displaying ChatGPT rate limits.

The [Codex Reader](src/readers/codex.ts) starts the official CLI through a
[local bridge](src/helpers/codexAppServer.ts). It identifies Provider Limits,
initializes App Server over standard input and output and requests only
`account/rateLimits/read`. The CLI handles authentication. The Reader
does not read login files or logs, call ChatGPT endpoints directly, or
consume Reset Credits. An unsupported CLI or a failed request stops the read.

## Claude

[Anthropic's Consumer Terms §3, item 7](https://www.anthropic.com/legal/consumer-terms#3-use-of-our-services)
require an Anthropic API key or explicit permission for automated access.
[Claude Code's credential rules](https://code.claude.com/docs/en/legal-and-compliance#authentication-and-credential-use)
say developers “may not collect, store, or intermediate Claude.ai credentials or
session tokens”. The [status line guide](https://code.claude.com/docs/en/statusline)
documents the quota windows supplied to a user's status line command.

The [Claude Reader](src/readers/claude.ts) only reads those local values
after the user configures the helper. The extension never starts Claude Code,
sends terminal commands, opens credentials or calls the OAuth usage endpoint.
Missing or expired readings remain unavailable.

## OpenCode Go

[OpenCode's Terms of Use, restriction items 4, 5 and 11](https://opencode.ai/legal/terms-of-service#are-there-restrictions)
prohibit evading limits across accounts, automated extraction and scraping.
The [Go usage guide](https://opencode.ai/docs/console/go/#usage) explicitly
documents displaying limits “in your own client” using a Go API key.

The [OpenCode Go Reader](src/readers/opencode.ts) uses exactly that GET route,
`https://opencode.ai/inference/go/v1/usage`, with a key supplied explicitly
for this purpose. The Reader ignores saved credentials, disables redirects
and automatic retries, stops API requests after HTTP 401 or 403, and honors
HTTP 429 backoff across all Monitors sharing the Go API key. A custom State directory or missing key leaves only local
SQLite telemetry available. Use a key authorized for your plan.

## Grok / SuperGrok

The [consumer terms §3](https://spacexsi.com/legal/terms-of-service#3-using-our-service)
incorporate the [Acceptable Use Policy](https://spacexsi.com/legal/acceptable-use-policy),
which prohibits “unauthorized automated or non-human means” of access.
Grok Build documents [`/usage`](https://docs.grok.com/build/modes-and-commands)
for checking credits. We found no corresponding permission for third-party
polling of the CLI billing endpoints. The [Grok Reader](src/readers/grok.ts)
uses a local reading or the optional collector. It never automates the CLI.

## Cursor

[Cursor's Terms §1.5(viii)](https://cursor.com/terms-of-service) restrict
data extraction. Its [Acceptable Use Policy](https://cursor.com/acceptable-use-policy)
prohibits “Accessing the Service through automated or non-human means”.
The [Cursor Reader](src/readers/cursor.ts) uses a local reading or the optional collector. It
never contacts the dashboard service, exchanges keys, reads a login file
or searches the keyring.

Where applicable, the [X Subscription consumer terms §3](https://spacexsi.com/legal/x-subscription-terms-of-service#3-using-our-service)
also restrict data extraction. Keep dashboard logins and browser automation
out of all collection modes.

## Optional Grok and Cursor collectors

The [collector](src/provider-telemetry.py) uses the same
[documented Grok Build APIs](https://cursor.com/docs/api) for both Monitor
types. After you configure [Automatic collection](USAGE-SOURCES.md#automatic-collection),
enabling that Monitor starts its collector. API modes make a request on
startup and every five minutes after success. Disabling the Monitor or
extension stops this process. Use these modes only where your API access
and agreement permit them. A collector started separately has its own lifetime.

- The [Agent SDK](https://docs.grok.com/build/agents-window/sdk/typescript)
  documents `Agent.getUsage` for a specific agent. Access for local agents
  depends on account eligibility. These totals do not represent an individual
  plan's credit balance.
- The [Enterprise Admin API](https://cursor.com/docs/account/teams/admin-api)
  explicitly supports programmatic access to team spending. The collector
  requests the current billing cycle for one member with `POST /teams/spend`.
  It never falls back to a dashboard or session token.
- File import reads only an explicitly selected user export. There is no
  polling of personal billing endpoints. Use manual entry when your plan
  lacks a supported export or API.

See [setup and limits](USAGE-SOURCES.md) for the access requirements and
[offline collector tests](tests/readers/provider_telemetry_test.py) for the
simulated SDK and API contracts.

## Verification

The [Codex protocol test](tests/readers/codex-gjs.test.js) runs a local CLI
stand-in. The [OpenCode API test](tests/readers/opencode-credential-gjs.test.js)
checks key selection, destination and backoff with a simulated HTTP client.
The [local usage tests](tests/readers/local-usage-gjs.test.js) run the helper
against temporary files, including missing, oversized and expired inputs.
The [packaging check](scripts/check-package.py) rejects known retired login
and endpoint references in Reader and helper modules. Tests use no live
Provider account and cannot determine how a Provider will enforce its terms.
