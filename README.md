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
- Use the official Codex and Antigravity CLIs, Claude Code status line data,
  the OpenCode Go Usage API or local Grok and Cursor readings.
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

These instructions describe the current source. The published v0.5.0 ZIP still
uses saved logins. **Keep that build disabled and upgrade before enabling
Monitors.** See [Provider terms and account restrictions](PROVIDER-TERMS.md)
for the differences, including the Google restriction on v0.4.0 through v0.5.0.

| Provider         | What you can see                                                    | How to supply readings                         |
| ---------------- | ------------------------------------------------------------------- | ---------------------------------------------- |
| Codex            | Primary and secondary windows, plan and Reset Credits when reported | [Codex App Server](#codex)                     |
| Claude           | Five-hour and weekly usage and reset times                          | [Claude Code status line](#claude)             |
| OpenCode Go      | Rolling, weekly and monthly limits, local cost and session count    | [Go API key and local telemetry](#opencode-go) |
| Grok / SuperGrok | Credits, agent tokens, reported costs and team spending             | [Grok usage sources](#grok--supergrok)         |
| Cursor           | Credits, agent tokens, reported costs and team spending             | [Cursor usage sources](#cursor)                |
| Google           | Gemini and Claude & GPT five-hour and weekly windows                | [Antigravity CLI](#google-gemini--antigravity) |

## Requirements

The extension supports GNOME Shell 45 to 51. The CLI bridge, local usage helper
and SQLite Helper use Python 3 and its standard library. Automatic Agent SDK
and Enterprise API collection additionally require systemd 256 or later with
user credentials. CSV / JSON import works without systemd.

To build the extension, install Node.js 22 or newer, `glib-compile-schemas`,
GNU `msgfmt` (gettext) and `zip`. Local installation uses `gnome-extensions`.

## Installation

[Build from source](#from-source) for the access methods above. Review
[Provider dependencies](#provider-dependencies) before enabling the extension.
Codex, Claude and OpenCode Go start enabled on a fresh configuration. Codex
can start its CLI on the first Refresh. Claude needs a local file and OpenCode
Go needs an explicit key for network access.

To test Mobile, [build the extension](#from-source) and the
[Android Client](android/README.md#build-and-test) from the same checkout
with the **Mobile** tab. If you already have that checkout, start at `npm ci` in its root.

### From source

```bash
git clone https://github.com/FranciscoKnebel/gnome-provider-limits.git
cd gnome-provider-limits
```

Check that the checkout contains `src/provider-usage.py` and that the
[Codex Reader](src/readers/codex.ts) uses App Server. For Mobile, also check
for `android/gradlew` and `src/ui/prefs/mobile-page.ts`. Earlier Mobile preview
commits predate these Provider changes.

Install the extension from the repository root.

```bash
npm ci
npm run install:local
```

Continue to [Configuration](#configuration). If GNOME Shell has not picked
up the installation, log out and back in first.

### From a release

Use a [GNOME release](https://github.com/FranciscoKnebel/gnome-provider-limits/releases)
that includes `provider-usage.py` and the updated Readers. The v0.5.0 release
predates this change. For a compatible release, download its extension ZIP
and run the following command from the download directory.

```bash
gnome-extensions install --force gnome-provider-limits@franciscoknebel.com.shell-extension.zip
```

Continue to [Configuration](#configuration).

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
- Set the CLI path for Codex or Google. Use **State directory** to select
  a separate local usage directory for Claude, Grok or Cursor.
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

Only enable Monitors you are authorized to use. The extension ignores old
authentication file settings. It never opens a saved Provider login. Codex
and OpenCode Go reuse a reading for five minutes between background checks
per Monitor. Force Refresh can request a new reading sooner, subject to
OpenCode's error handling. Force Refresh uses the latest local or automatically
collected reading for Grok and Cursor.

#### Codex

Install the official Codex CLI with [App Server support](https://learn.chatgpt.com/docs/app-server#6-rate-limits-chatgpt)
and run `codex login`. Leave **CLI path** empty to use `codex` in the GNOME
session's `PATH`, or set the path to the official executable. **State directory**
overrides `CODEX_HOME` (normally `~/.codex`). The Reader requests
`account/rateLimits/read` over standard input and output. It never redeems
Reset Credits. After switching accounts, use Force Refresh.

#### Claude

The [Claude Code status line](https://code.claude.com/docs/en/statusline)
can send limits to a local command after the first response on supported plans.
Merge this setting into your Claude Code settings file, usually
`~/.claude/settings.json`. The example assumes a per-user extension installation.

```json
{
  "statusLine": {
    "type": "command",
    "command": "python3 -I \"$HOME/.local/share/gnome-shell/extensions/gnome-provider-limits@franciscoknebel.com/provider-usage.py\" claude"
  }
}
```

If you already use a status line, keep your command and pass a copy of its
standard input to the helper from that script. Discard the helper's standard
output to keep your existing display. The helper prints a short usage summary
and writes only the five-hour and seven-day percentages and reset times,
the Provider name and the recording time. Missing limits clear the reading.
After 30 minutes without an update the Reader reports unavailable. The status
line does not supply the previous Sonnet, Opus or extra usage Fields.

#### OpenCode Go

To see limits, supply a [Go API key valid for your plan](https://opencode.ai/docs/console/go/#usage)
as `PROVIDER_LIMITS_GO_API_KEY` in the **GNOME Shell process environment**
and leave **State directory** empty. A variable set in a terminal after login
will not reach GNOME Shell. Use your session's approved secret injection
mechanism. Other processes in the session may inherit environment variables.
Keep the key out of shell history, dotfiles and GSettings. Leave it unset
if your environment cannot supply it safely.

The Reader ignores `OPENCODE_API_KEY`, account tokens and saved logins.
A rejected key stops requests for every Monitor using the same Go API key. Correct the key in the
session environment and restart the session. HTTP 429 pauses API requests across those Monitors
for at least five minutes and respects a longer Retry-After. Local cost and
session count come from `opencode.db` under `$XDG_DATA_HOME/opencode`
(default `~/.local/share/opencode`). A custom directory enables only local
telemetry. Cost never substitutes for a limit.

### Grok / SuperGrok

In **Preferences → Monitors**, choose the Usage source and select
**Automatic collection → Set up**. The extension starts and stops the collector
with the Monitor. [Setup and access requirements](USAGE-SOURCES.md#automatic-collection)
also apply to Cursor.

Manual entry remains the default.

For **Manual**, check Grok Build with `/usage`. Enter the
**percentage used**, from 0 to 100. This example records 42.5% used.

```bash
python3 -I "$HOME/.local/share/gnome-shell/extensions/gnome-provider-limits@franciscoknebel.com/provider-usage.py" grok 42.5
```

### Cursor

Choose [Agent SDK, Enterprise API or CSV / JSON import](USAGE-SOURCES.md#automatic-collection)
and select **Automatic collection → Set up**. SDK costs do not measure credit balances.

For **Manual**, check Cursor and enter the percentage of subscription credits
used. This example records 25% used.

```bash
python3 -I "$HOME/.local/share/gnome-shell/extensions/gnome-provider-limits@franciscoknebel.com/provider-usage.py" cursor 25
```

Both manual commands support `--reset` followed by a future Unix timestamp
in seconds. Readings expire at that reset or after 24 hours, whichever comes
first. The Reader never contacts Grok or Cursor. Enter a new reading when
your usage changes. Supply optional values with each reading. Run the command
with `grok --help` or `cursor --help` in place of the Provider and percentage
to list the available flags for credit balances, plan and billing. Only enter
a public plan name in `--plan`.

#### Local usage files

The helper writes `claude-usage.json`, `grok-usage.json` or `cursor-usage.json`
in `$XDG_RUNTIME_DIR/gnome-provider-limits`. By default the session manages
the directory's lifetime. For separate Monitors, use `--directory /absolute/path`
before the Provider name and set **State directory** to that private directory.
If the Claude Monitor still points to a previous configuration directory,
leave its **State directory** field blank to use the default location.
Files in a custom directory can persist across logouts. Each file holds the latest reading.
Monitors sharing a file show the same data.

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
├── provider-usage.py    # Claude status line and manual credit readings
├── provider-telemetry.py # Grok and Cursor collector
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

The only direct Provider API request from a Reader is the OpenCode Go usage check.
The optional [Grok and Cursor collector](USAGE-SOURCES.md) runs separately.
The official CLIs manage their own sign-ins. See
[Security and data flow](SECURITY.md) for local file handling and Mobile access.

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
