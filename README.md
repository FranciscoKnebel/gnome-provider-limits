# Provider Limits

[![CI](https://img.shields.io/github/actions/workflow/status/FranciscoKnebel/gnome-provider-limits/ci.yml?branch=main&label=CI&logo=github)](https://github.com/FranciscoKnebel/gnome-provider-limits/actions/workflows/ci.yml)
[![Coverage](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/FranciscoKnebel/gnome-provider-limits/gh-pages/coverage.json)](https://github.com/FranciscoKnebel/gnome-provider-limits/actions/workflows/ci.yml)
[![GNOME Shell](https://img.shields.io/badge/GNOME_Shell-45--51-4a86cf)](https://extensions.gnome.org)
[![License](https://img.shields.io/badge/license-GPL--3.0-blue)](LICENSE)

See how much of your AI coding allowance you have used and when it resets.
Provider Limits puts Codex, Claude, OpenCode Go, Grok/SuperGrok, Cursor and
Google (Gemini / Antigravity) in the GNOME top bar. The optional, experimental
Android Client shows the same readings on your phone and home screen.

[Install for GNOME](#installation) ·
[Provider terms and account restrictions](PROVIDER-TERMS.md) ·
[Website](https://gnome-provider-limits.franciscoknebel.com/) ·
[Pair an Android phone](api/remote-monitoring.md) ·
[Remote API](api/README.md)

## Features

- Pick a few Fields for the Status Bar and open the Panel for the rest.
  Choose Pills, Gauges or Compact for the Status Bar and Gauges, Cards or
  Compact for the Panel.
- Create multiple Monitors for a Provider. Give each one its own name,
  data source where supported, Field order and Visibility.
- Reuse existing sign-ins. Depending on the Provider, the extension reads
  local state, queries first-party endpoints or runs the official CLI.
  Readers discard Provider tokens and cookies after each Refresh.
- Follow changing usage with a 10-second Refresh interval by default.
  Once readings stabilize, the default interval rises to 120 seconds.
- Follow the system language or choose another language in Preferences.

## Mobile app and Remote API

The experimental [Android Client](android/README.md) supports Android 8 and
later. It needs a running GNOME session with a build that includes the
**Mobile** tab. See the [build instructions](android/README.md#build-and-test)
and [release status](api/mobile-review.md#release-status-and-follow-ups)
before testing. When a signed release is available,
[verify the APK](android/README.md#verify-a-download-or-upgrade) before
installing or upgrading.

- Open a Monitor for its Fields, health and live reset countdown. Pull down
  to fetch the latest snapshot. Only GNOME can change Monitor settings or
  start a Provider Refresh. Provider credentials stay out of the Remote API.
- Add a [home-screen widget](api/remote-monitoring.md#add-a-home-screen-widget)
  for one Monitor or a list of two to six. The widgets share a Widget Snapshot.
  Tap a row for details. The list’s **Update** action fetches the desktop snapshot.
- Check each Monitor’s timestamp. A recent fetch can contain an older reading.
  The app and widgets flag saved readings when the desktop is unreachable.

See [Experimental mobile access](#experimental-mobile-access) for setup and
revocation. [Issue #103](https://github.com/FranciscoKnebel/gnome-provider-limits/issues/103)
tracks the remaining validation and release work.

## Provider support

This table describes the current source. **Keep Google off on releases v0.4.0
through v0.5.0.** Those builds can use Antigravity credentials outside the
official CLI. [Check which Google Reader you have](PROVIDER-TERMS.md#google-gemini--antigravity).

| Provider         | Limit fields                                                                                       | Telemetry fields                                                | Data source                                                                                                                          |
| ---------------- | -------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Codex            | Used % (5h), Used % (weekly), Reset at, Limit reached, Reset Credits and expiry                    | Plan type                                                       | OAuth API (`chatgpt.com`), SQLite disk fallback (`~/.codex/logs_2.sqlite`)                                                           |
| Claude           | Used % (session 5h), Used % (weekly), Used % (Sonnet), Used % (Opus), Reset at                     | Extra usage status                                              | OAuth API (`api.anthropic.com`), CLI fallback via standard input                                                                     |
| OpenCode Go      | Used % (rolling 5h), Used % (weekly), Used % (monthly), Reset at, Limit reached                    | Total cost, Sessions count                                      | Usage API (`opencode.ai/zen/go/v1/usage`), SQLite telemetry (`~/.local/share/opencode/opencode.db`)                                  |
| Grok / SuperGrok | Used % (credits), Remaining % (credits), Reset at (credits)                                        | Purchased credits (USD), Shared subscription credits, Plan type | Grok subscription credits API (`cli-chat-proxy.grok.com`), login from `~/.grok/auth.json`                                            |
| Cursor           | Used % (credits), Remaining % (credits), Reset at (credits), Used % (Auto + Composer / API), Limit | Remaining credits (USD), On-demand spend (USD), Plan type       | Cursor SDK `DashboardService` (`api2.cursor.sh`), login from `~/.cursor/sdk/auth.json`, `~/.cursor/auth.json`, or `~/.config/cursor` |
| Google           | Used % (session 5h), Used % (weekly), Used % (Claude & GPT 5h / weekly), Reset at, Limit reached   | Usage source                                                    | Official Antigravity CLI (`agy usage --json`)                                                                                        |

Each provider needs its own CLI login or local credential file. See
[Provider dependencies](#provider-dependencies) for the required dependency and
the files or environment variables the extension reads.

## Requirements

The extension supports GNOME Shell 45 to 51. The SQLite Helper uses
Python 3 and its standard library.

To build the extension, install Node.js 22 or newer, `glib-compile-schemas`,
GNU `msgfmt` (gettext) and `zip`. Local installation uses `gnome-extensions`.

## Installation

**Review [Provider terms and account restrictions](PROVIDER-TERMS.md) before
enabling the extension.** A fresh configuration enables Codex, Claude and
OpenCode Go. All three can send authenticated requests on the first Refresh.
We could not confirm permission for automated access by those Readers, Grok
or Cursor. Leave each Monitor off unless your terms allow its access method.

[Install the released extension](#from-a-release) for desktop use.
To test Mobile, [build the extension](#from-source) and the
[Android Client](android/README.md#build-and-test) from the same checkout
with the **Mobile** tab. If you already have that checkout, start at `npm ci` in its root.

### From source

```bash
git clone https://github.com/FranciscoKnebel/gnome-provider-limits.git
cd gnome-provider-limits
```

For experimental Mobile access, check that the clone includes `android/gradlew`
and `src/ui/prefs/mobile-page.ts`. If either is missing, select the
[Mobile preview](https://github.com/FranciscoKnebel/gnome-provider-limits/tree/22a2153b268f1fe79dad4b7bf8fadc01d805013f)
in the fresh clone before building both components.

```bash
git fetch origin 22a2153b268f1fe79dad4b7bf8fadc01d805013f
git switch --detach FETCH_HEAD
```

Install the extension from the repository root.

```bash
npm ci
npm run install:local
```

Continue to [Configuration](#configuration). If GNOME Shell has not picked
up the installation, log out and back in first.

### From a release

Download the `.shell-extension.zip` file from the [latest GNOME release](https://github.com/FranciscoKnebel/gnome-provider-limits/releases/latest). Run these commands from the download directory.

```bash
gnome-extensions install --force gnome-provider-limits@franciscoknebel.com.shell-extension.zip
```

Continue to [Configuration](#configuration). For Google, use a
[source build](#from-source) with the Antigravity CLI change.

## Configuration

Before enabling Provider Limits, open Preferences in the Extensions app or
run the following command.

```bash
gnome-extensions prefs gnome-provider-limits@franciscoknebel.com
```

In **Monitors**, turn off every Monitor you want to exclude from Refresh.
Panel-only Monitors still refresh. Once you have reviewed the list, enable
Provider Limits in the Extensions app or run the following command.

```bash
gnome-extensions enable gnome-provider-limits@franciscoknebel.com
```

You can also customize the extension in Preferences.

- Enable, disable and reorder Monitors. Choose whether each appears in both
  the Status Bar and Panel or only in the Panel. Reordering takes effect
  immediately and reuses existing results without starting a Refresh.
- Select and order Fields for each surface, then customize the full and short names.
- Set the executable path for Claude or Google, or the authentication file for Grok or Cursor.
- Move the Status Bar to the left or right in **General**. Moving it keeps
  current readings and lets any Running Refresh finish.
- Set the interface language and the short and long Refresh intervals.

### Experimental mobile access

The Remote API is off by default. **This computer only** binds to IPv4
loopback. **Local network** listens on all IPv4 interfaces over unencrypted
HTTP. Anyone who can observe the connection can read usage and device
credentials. **Use a trusted LAN or restrict access to a VPN.** The pairing
address tells the phone where to connect and does not restrict the listener.

1. In the **Mobile** tab, review Monitor names and **Show on mobile**.
   Mobile Visibility defaults to on for each Monitor and applies to every
   paired device, independently of desktop Visibility.
2. Turn on **Enable Mobile server**, choose **Local network** and select a
   **Pairing address** the phone can reach. Check **Server status**.
3. Select **Generate pairing QR**. On Android, tap **Scan QR code**, verify
   the desktop address and select **Pair device**. Each Pairing Code works
   once and expires after 120 seconds.

GNOME stores a token digest for each paired device. Turning the server off
cancels a pending QR and preserves pairings. **Revoke** blocks the device’s next
request. An offline phone can retain an older snapshot. **Forget server**
on Android clears its local pairing, saved data and widget associations.
Revoke access separately on GNOME.

See the [illustrated setup guide](api/remote-monitoring.md) for firewall
rules and troubleshooting, the [security notes](SECURITY.md#mobile-remote-api)
for credential handling and the [end-to-end report](api/mobile-e2e.md)
for tested devices and networks.

### Provider dependencies

The extension reads credentials and usage state that the official provider tools
already store locally. Install the provider tool and sign in once before enabling
the provider. The Google Reader launches Antigravity CLI for quota reads, and
Claude Code can launch as a usage fallback.

| Provider         | Required dependency                               | Sign-in                                       | What the extension reads                                                                                                                |
| ---------------- | ------------------------------------------------- | --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Codex            | Codex CLI (`codex`)                               | `codex login`                                 | `$CODEX_HOME/auth.json` or `~/.codex/auth.json`; `logs_2.sqlite` for disk fallback                                                      |
| Claude           | Claude Code CLI (`claude`)                        | Sign in by running `claude`                   | `$CLAUDE_CONFIG_DIR/.credentials.json` or `~/.claude/.credentials.json`; CLI fallback for `/usage`                                      |
| OpenCode Go      | OpenCode CLI (`opencode`) with OpenCode Go access | `opencode auth login`, then start OpenCode Go | `$XDG_DATA_HOME/opencode/opencode.db` or `~/.local/share/opencode/opencode.db`; `auth.json`; `OPENCODE_API_KEY`                         |
| Grok / SuperGrok | Grok Build CLI (`grok`)                           | `grok login`                                  | `$GROK_HOME/auth.json` or `~/.grok/auth.json`                                                                                           |
| Cursor           | Cursor CLI (`cursor-agent`)                       | `cursor-agent login`                          | `$CURSOR_HOME/sdk/auth.json`, `$XDG_CONFIG_HOME/cursor/auth.json`, or `$CURSOR_HOME/auth.json`; `CURSOR_AUTH_TOKEN` or `CURSOR_API_KEY` |
| Google           | Antigravity CLI 1.5.22+ (`agy`)                   | Sign in with Google in Antigravity CLI        | Antigravity CLI session                                                                                                                 |

The Codex and OpenCode Go disk sources use the Python 3 SQLite helper listed in
[Requirements](#requirements). `CODEX_HOME`, `CLAUDE_CONFIG_DIR`, `XDG_DATA_HOME`,
`GROK_HOME`, `CURSOR_HOME`, and `XDG_CONFIG_HOME` are read from the GNOME Shell
environment when set.

#### Codex

Install the Codex CLI and run `codex login`. The reader reads
`$CODEX_HOME/auth.json` or `~/.codex/auth.json` and queries the ChatGPT usage API.
When the API is unavailable, it reads the latest `codex.rate_limits` entry from
`$CODEX_HOME/logs_2.sqlite` or `~/.codex/logs_2.sqlite`, so run the CLI at least
once after signing in. The extension does not launch the Codex CLI.

#### Claude

Install the Claude Code CLI and sign in by running `claude`. The reader reads
`$CLAUDE_CONFIG_DIR/.credentials.json` or `~/.claude/.credentials.json` and
queries the Anthropic usage API. When OAuth credentials are unavailable or
expired, it launches `claude --allowed-tools ""` in a temporary directory, sends
`/usage` and `/exit`, and parses the output. Set **Claude CLI path** in preferences
if `claude` is not in `PATH`.

#### OpenCode Go

Install the OpenCode CLI, run `opencode auth login`, and start OpenCode Go at least
once. The reader reads the active OpenCode credential from
`$XDG_DATA_HOME/opencode/opencode.db` or `~/.local/share/opencode/opencode.db`
(v2), or from `auth.json` in the same directory (v1), and queries the Zen Go usage
API. `OPENCODE_API_KEY` is also accepted. Disk telemetry, including total cost and
session count, comes from `opencode.db`. The extension does not launch the
OpenCode CLI.

### Grok / SuperGrok

Grok is disabled by default. Install the official [Grok Build CLI](https://x.ai/cli),
run `grok login` with your personal SuperGrok or SuperGrok Heavy account, then enable
Grok in the extension preferences. No xAI API key or Management API key is needed.
The CLI is used only to sign in, not launched by the extension during refreshes.

The reader loads `~/.grok/auth.json` on every refresh. It also respects `GROK_HOME`
when set in the GNOME Shell environment. Use **Authentication file** in the Grok
preferences to select an existing `auth.json` in another location; `~/` is supported.
Only this path is saved in GSettings, never tokens. Expired or rejected credentials
require signing in again with `grok login`; the extension never refreshes tokens,
reads browser cookies, writes authentication files, or makes billable inference requests.
Grok Build logins with Team principals are supported. xAI API-key logins are not.

Subscription usage comes from
`https://cli-chat-proxy.grok.com/v1/billing?format=credits`, the endpoint used by
the official CLI. The plan name is optional enrichment from `/v1/settings`.
The current weekly or monthly reset comes from the response, not an assumed schedule.
**Shared subscription credits** reflects `isUnifiedBillingUser`: only accounts with
unified billing share this allowance across Grok products. Otherwise the endpoint
reports Grok Build credits, not every Grok chat model's message allowance.
Per-model message limits, image/video limits, xAI API billing, and reset coupons
are not monitored. Purchased credits are a separate USD balance, never a percentage
of subscription usage. An omitted percentage stays unavailable, even if the server
returns a reset or purchased balance.

These are first-party CLI endpoints, not a versioned public usage API, and can change.
The implementation was researched against the official
[billing contract](https://github.com/xai-org/grok-build/blob/2bdd1d6a6369de0e8c68132ea4539e9abd9e14a8/crates/codegen/xai-grok-shell/src/extensions/billing.rs),
[authentication guide](https://github.com/xai-org/grok-build/blob/2bdd1d6a6369de0e8c68132ea4539e9abd9e14a8/crates/codegen/xai-grok-pager/docs/user-guide/02-authentication.md),
and the independent [CodexBar Grok investigation](https://github.com/steipete/CodexBar/blob/main/docs/grok.md).
A live authenticated Team-principal login was verified against the billing endpoint.
No live account payload or credential is stored in this repository.

### Cursor

Cursor is disabled by default. Install the Cursor CLI and sign in:

```bash
curl https://cursor.com/install -fsS | bash
cursor-agent login
```

The installer also creates an `agent` alias. Use `cursor-agent` if another tool
already provides `agent`. Installing the Cursor IDE alone is not enough. Cursor SDK
auth files are also accepted.

Then enable Cursor in the extension preferences. The reader checks
`$CURSOR_HOME/sdk/auth.json` (`~/.cursor/sdk/auth.json`), `~/.config/cursor/auth.json`,
and `~/.cursor/auth.json` on every refresh (falling back to `CURSOR_AUTH_TOKEN` or
`CURSOR_API_KEY` when no custom file is configured). You can also specify an explicit
authentication file in the Cursor preferences (`~/` is supported).

Recent `cursor-agent` versions keep the session token in the GNOME keyring and leave only
`{"storedIn": "os-secret-store"}` in `~/.config/cursor/auth.json`. For that marker the reader
runs a read-only `secret-tool search --all service cursor-credentials account cursor-user` on
every refresh with the same validation as a disk credential and without caching or storing
anything.
The search only returns already unlocked entries, so a locked keyring never triggers an unlock
prompt. The encrypted desktop IDE keyring state (`state.vscdb`) is intentionally not read.

When an SDK `apiKey` is present without a session token, the reader exchanges it for a
short-lived bearer token via `https://api2.cursor.sh/auth/exchange_user_api_key` and
queries `DashboardService/GetCurrentPeriodUsage` (plus optional `DashboardService/GetPlanInfo`
for the plan name) using the `@cursor/sdk` ConnectRPC JSON contract. Credentials with
custom `backendUrl` values are rejected so tokens are never sent outside `api2.cursor.sh`.
The implementation and test fixture (`tests/fixtures/cursor-period-usage.json`) are derived
from the official `@cursor/sdk` and `DashboardService` contracts; live authenticated account
behavior was not captured in this repository.

### Google (Gemini / Antigravity)

These instructions apply to builds with the **CLI path** setting for Google.
If your Google Monitor shows **Authentication file**, keep it disabled and
[check the version guidance and Google's terms](PROVIDER-TERMS.md#google-gemini--antigravity).

Google is disabled by default. Install [Antigravity CLI](https://antigravity.google/docs/cli/tutorial/)
1.5.22 or newer and sign in with a Google account in the CLI. Enable the Google
Monitor in the extension preferences. Leave **CLI path** empty to search
the GNOME session's `PATH` and then `~/.local/bin/agy`, or enter the executable path.

The extension runs [`agy usage --json`](https://antigravity.google/docs/cli/commands/usage/)
using the CLI's active sign-in. It shows the reported 5-hour and weekly windows for
Gemini and for Claude & GPT. The CLI's quota output does not include Plan type.
The Reader resolves executable symlinks to their targets. Google Monitors using
the same executable path and session share one quota reading per Refresh. While
the extension is enabled, background refreshes run at most once every five
minutes per source.
After switching accounts or signing out in Antigravity CLI, use the manual
refresh to pick up the change immediately. The display can show the previous
sign-in's quota until the next CLI quota read. A failed Google quota read clears those
values until a fresh CLI quota probe succeeds. The CLI quota output does not
identify the account.

Existing Google Monitors keep their names, visibility, and field selections.
Previously configured authentication files are ignored. Google Monitors using
the same CLI sign-in display the same account's quota. A Gemini API key has its
own limits in Google AI Studio.

## Development

```bash
npm run typecheck     # tsc --noEmit
npm run lint          # oxlint
npm test              # Node jasmine suite (builds tests first, runs c8 coverage)
npm run test:gjs      # GJS suite (builds dist/ first; skips when gjs is missing)
npm run check         # typecheck + lint + format:check + check:i18n + npm test
npm run check:all     # npm run check + npm run test:gjs
npm run build         # compile typescript to dist/
npm run pack          # compile, compile schemas, and pack the extension
```

`c8` instruments only modules that Node can load (the pure helpers and
parsers). The GJS suite covers the rest: the readers always run, while the
prefs UI checks run when a display and the Gtk/Adw typelibs are available
and report SKIP otherwise (CI is headless). `npm run check:all` adds the GJS
suite to `npm run check`; `npm run test:gjs` skips gracefully with a warning
when `gjs` is not installed.

## Releasing

Run one release command from a clean, up-to-date `main` checkout:

```bash
npm run release -- patch
```

Use `minor` or `major` for those version bumps. The script uses the latest
version tag on `origin` as the version source, updates `package.json`, the lock
file, `metadata.json`'s `version-name`, and translation headers, runs
`npm run check`, then commits and pushes the release commit and tag together.
The tag workflow verifies that the tag matches both `package.json` and
`metadata.json`, and points into `main`; it then runs the checks, builds the
extension ZIP once, and publishes that same ZIP to the GitHub release.

See [CONTRIBUTING.md](CONTRIBUTING.md) for the development workflow and guidelines.

### Landing page

The [website](https://gnome-provider-limits.franciscoknebel.com/) uses static
HTML and CSS. From the repository root, preview it at
`http://127.0.0.1:4000/` and reload after edits.

```bash
python3 -m http.server 4000 --bind 127.0.0.1 --directory pages
```

The `gh-pages` job in [.github/workflows/ci.yml](.github/workflows/ci.yml)
copies `pages/` to the publishing branch on pushes to `main`. To check the
GitHub Pages build with Jekyll, stop the preview and run these commands
from the repository root.

```bash
cd pages
bundle install
./bin/build
./bin/serve
```

The examples use illustrative readings. All assets load locally, including
Newsreader and DM Sans from [Fontsource](https://fontsource.org/),
[Lobe Icons](https://github.com/lobehub/lobe-icons) for the Providers and
GitHub, and [Simple Icons](https://simpleicons.org/) for GNOME and Android.

## Project structure

```text
src/
├── extension.ts         # Entry point, Monitor lifecycle and Refresh loop
├── prefs.ts             # Preferences window (libadwaita)
├── constants.ts         # Defaults, provider names, and the GSettings schema ID
├── formatters.ts        # Helper functions to format limit fields
├── readers/             # Provider-specific readers implementing BaseReader
│   ├── base.ts
│   ├── codex.ts
│   ├── claude.ts
│   ├── opencode.ts
│   ├── grok.ts
│   ├── cursor.ts
│   └── google.ts
├── helpers/             # Subprocess wrappers, SQLite helpers, and HTTP requests
├── ui/                  # Status Bar, Panel and preferences
├── server/              # Opt-in Remote API and Monitor snapshots
├── qr/                  # Pairing QR encoder
├── schemas/             # GSettings XML schemas
├── po/                  # Translation files (POTFILES.in, en.po, pt_BR.po)
├── icons/               # Symbolic icons
└── stylesheet.css       # Custom styles and status coloring
android/                 # Android Client and home-screen widgets
api/                     # Remote API contract, setup guide and validation reports
tests/                   # Node, Jasmine and GJS tests and fixtures
pages/                   # GitHub Pages website files
```

## Contributing

Please read [CONTRIBUTING.md](CONTRIBUTING.md) before submitting pull requests.

## License

This project is licensed under the GPL-3.0 license. See [LICENSE](LICENSE) for the full text.

### Authenticated data flow and local SQLite access

Existing credentials used for direct API reads go only to their respective
first-party endpoints (chatgpt.com, api.anthropic.com, opencode.ai,
cli-chat-proxy.grok.com, and api2.cursor.sh). Antigravity CLI handles Google's
sign-in and quota requests. See [Security and data flow](SECURITY.md).

The SQLite Helper always opens databases with `mode=ro`, behind a Linux seccomp
filter that denies writable file opens and filesystem mutation before SQLite runs.
It never falls back to `immutable=1` for a live database. Complete, readable WAL
state is supported; incomplete WAL state or pending recovery can be unavailable.
If the sandbox cannot be installed (or the CPU is not x86_64 or aarch64), local
SQLite telemetry is unavailable rather than using an unsafe fallback. API reads
continue to work. Python's standard library is the only runtime dependency.

Building translation catalogs requires GNU `msgfmt` (the `gettext` package).
Language selection reads the extension's compiled catalogs without changing the
process `LANGUAGE` or gettext default domain.
