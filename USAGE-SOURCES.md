# Grok and Cursor usage sources

In **Preferences → Monitors**, expand a Grok or Cursor Monitor and select
**Usage source**. Existing Monitors keep **Manual**. Switching sources updates
the default Fields for each zone that still uses its defaults. Your custom
selections stay in place. Use **Reset defaults** to see the suggested Fields
for the new source.

| Source            | What the Monitor displays                                         | What you need                                | Reading lifetime                             |
| ----------------- | ----------------------------------------------------------------- | -------------------------------------------- | -------------------------------------------- |
| Manual            | Subscription credit usage and an optional reset                   | [Manual entry](README.md#grok--supergrok)    | 24 hours or the reset, whichever comes first |
| Agent SDK         | Total tokens for one agent and its reported charge when available | An authorized agent, SDK project and API key | 30 minutes                                   |
| Enterprise API    | Current-cycle member spend and explicitly reported percentages    | Enterprise Admin API access                  | 30 minutes                                   |
| CSV / JSON import | Total tokens and optional reported cost from one export           | A file you exported                          | 24 hours from file modification              |

**Tokens and dollars cannot establish your remaining subscription percentage.**
A token count has no gauge. An included request can have zero charged cost.
No automatic source predicts the next subscription reset.

Grok and Cursor use the same
[official Grok Build interfaces](https://cursor.com/docs/api). The Agent SDK
and Enterprise API are for eligible Grok Build accounts, including the
corresponding Cursor workflows. A personal SuperGrok subscription alone
does not establish API access.

## Automatic collection

You can set up collection entirely in Preferences. Review
[Provider terms](PROVIDER-TERMS.md#optional-grok-and-cursor-collectors)
and your Monitor's Mobile Visibility before enabling it.

1. In **Monitors**, select the Grok or Cursor Monitor and choose a
   **Usage source** other than **Manual**.
2. Under **Automatic collection**, select **Set up**. Use the row for your
   source in the table below.
3. Select **Save and enable**. If the Monitor is disabled, **Save setup**
   keeps it disabled. Collection starts when both the Monitor and the extension
   are enabled. No terminal command or login script is needed.

To change settings without starting a collector, turn off the Monitor with
its switch before expanding it. You can select, replace or remove a saved
setup with the switch off. If deleting an encrypted configuration fails
during Monitor removal, the Monitor stays disabled so you can check file
permissions and retry removal.

| Source            | Enter in Preferences                                                                                                           |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| CSV / JSON import | Choose a local CSV or JSON file. Replace it at the same path for subsequent imports.                                           |
| Agent SDK         | Select a trusted project with `@cursor/sdk` installed, the Node.js executable, an existing agent ID and an authorized API key. |
| Enterprise API    | Enter the exact team member email and an authorized Admin API key for team spending.                                           |

File import works with Python 3 alone. SDK and Enterprise setup require a
running systemd user manager with [user credentials](https://www.freedesktop.org/software/systemd/man/latest/systemd-creds.html#--user)
(systemd 256 or later) and support for
[encrypted service credentials](https://www.freedesktop.org/software/systemd/man/latest/systemd.exec.html#LoadCredentialEncrypted=).
If Node.js comes from a version manager, choose the actual executable in
that installation. Use software you trust with the key. The extension does
not install the SDK or run a shell startup script.

The collector checks the file every ten seconds or queries the selected
API every five minutes. The Panel displays the latest result on Refresh.
Force Refresh does not issue an extra API request. If a file is missing
or invalid, the Panel reports that collection is waiting. Replace the file
to resume. If an API call fails, collection stops. Check your access and
the configuration before re-enabling the Monitor. The Enterprise API
reports a distinct message for a rejected key or a rate limit. Wait until
the Provider permits another request before restarting.

Each Monitor runs its own collector. Switching sources stops the previous
collector and preserves its setup for later. Disabling the Monitor or the
extension stops automatic collection. In **Automatic collection**, choose
**Replace** to update the current setup or **Remove setup** to delete it and
return to reading files in the State directory. Removing the Monitor also
clears its saved setups. See [credential handling](SECURITY.md#grok-and-cursor-collector).

## Starting the collector yourself

Skip the commands below for a source you configured in Preferences.
Without automatic setup, the Monitor reads the selected local reading from
the State directory. For a per-user installation, set this path in the
terminal where you run the examples.

```bash
collector="$HOME/.local/share/gnome-shell/extensions/gnome-provider-limits@franciscoknebel.com/provider-telemetry.py"
```

In each example, use `grok` or `cursor` to match your Monitor.
Run one command per source and directory. Omit `--watch` for one reading.
With `--watch`, SDK and Enterprise run every five minutes after a successful
read and stop on error. File import checks for changes every ten seconds.
Stop with Ctrl+C. If a collector stops, its last successful reading expires
on the schedule above. On a failed read, the collector removes its own output
so the next Refresh shows unavailable. Other modes remain independent.

Supply only the environment variables required for the selected mode to the
collector process, using your approved secret manager. Keep keys out of
GNOME Shell, GSettings, command arguments, source files and shell history.
Review [Provider terms](PROVIDER-TERMS.md#optional-grok-and-cursor-collectors)
before connecting to a Provider.

## Agent SDK

Use a trusted Node.js project where the official `@cursor/sdk` is already
installed in `node_modules` and supports the static
[`Agent.getUsage`](https://docs.grok.com/build/agents-window/sdk/typescript)
method. The declarations in
[@cursor/sdk 1.7.0](https://www.npmjs.com/package/@cursor/sdk/v/1.7.0)
require Node.js 22.13 or newer. Only select a project
whose code you trust with the SDK key.

- Set `PROVIDER_LIMITS_AGENT_ID` to the ID of one existing agent.
- Set `PROVIDER_LIMITS_SDK_KEY` to an API key authorized to read that agent.

```bash
python3 -I "$collector" --watch grok sdk --project "$HOME/projects/my-sdk-app"
```

The SDK reads cumulative usage for that agent. Each result replaces the
previous one. Costs may settle later. Local agents need account-specific
usage access. A denied request stops collection. The collector never starts
a run, sends a prompt or lists other agents.

## Enterprise API

Use an administrator-issued key with permission to read team spending.
Keep this collector on a trusted machine. A team key can grant broader
access than the member you select.

- Set `PROVIDER_LIMITS_ADMIN_KEY` to the authorized Admin API key.
- Set `PROVIDER_LIMITS_MEMBER_EMAIL` to the exact team member email.

```bash
python3 -I "$collector" --watch cursor enterprise
```

The [Admin API](https://cursor.com/docs/account/teams/admin-api) returns
current-cycle spending for a member across products. Selecting Grok or
Cursor does not filter the bill by product. Do not add the same member's
readings together. The collector requires one unambiguous email match.
It keeps on-demand, included and overall spend separate. It uses only
`includedPercentUsed` for credit usage and, for Cursor, `autoPercentUsed`
and `apiPercentUsed` for the respective pools. These Fields may be absent.
After a rate limit, wait for the Provider to allow another request before
restarting the collector.

## CSV / JSON import

Choose one file you export yourself and replace it at the same path for
subsequent imports. Watching a missing or invalid file waits for a valid
replacement. A one-time import requires an existing file.

```bash
python3 -I "$collector" --watch cursor export "$HOME/Downloads/usage.csv"
python3 -I "$collector" grok export "$HOME/Downloads/agent.json"
```

- [CSV example](tests/fixtures/telemetry/usage.csv). Use UTF-8, a header
  row and a `Total Tokens` column of nonnegative integers. An optional
  `Cost` column accepts dollar amounts with or without a dollar sign.
  Missing or included costs leave the overall cost unavailable. The result
  covers every row in the file, so select the account and time range before
  exporting.
- [JSON example](tests/fixtures/telemetry/agent.json). Use a single exported
  AgentUsage object with `usage.totalTokens` and optional `cost.chargedCents`.
  The [Python SDK](https://docs.grok.com/build/agents-window/sdk/python)
  equivalents `total_tokens` and `charged_cents` also work. The importer
  uses the aggregate once, ignoring individual runs and other metadata.

The importer accepts regular files up to 16 MiB and excludes symbolic links.
It never searches your Downloads folder, opens a browser or fetches a report.
The original modification time stays visible across Refresh cycles. Export
availability and column names vary by product and plan.

## State directory for manual and separately collected readings

The default directory is `$XDG_RUNTIME_DIR/gnome-provider-limits`. To separate
accounts, pass `--directory /absolute/private/path` before the Provider name
and set the same **State directory** in Preferences. Monitors with the same
directory, Provider and source share a reading. For example, Grok uses
`grok-usage.json` for manual input, `grok-sdk.json` for the SDK,
`grok-enterprise.json` for team spend and `grok-export.json` for import.
Files in a custom directory can survive logout. Stop the collector and delete
its output to clear a reading. Disabling a Monitor leaves a collector started from a terminal running.
