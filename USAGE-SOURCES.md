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

## Start a collector

The [collector](src/provider-telemetry.py) is a separate program. The extension
reads its output locally. Choosing a source, enabling a Monitor or using Force
Refresh never starts the collector or contacts the API. For a per-user
installation, set this path in the terminal where you run the examples.

```bash
collector="$HOME/.local/share/gnome-shell/extensions/gnome-provider-limits@franciscoknebel.com/provider-telemetry.py"
```

The examples use `grok` and `cursor` interchangeably as **destinations**.
Replace the name with the Provider of your Monitor. Both use the same
[official Grok Build interfaces](https://cursor.com/docs/api). The Agent SDK
and Enterprise API are for eligible Grok Build accounts, including the
corresponding Cursor workflows. A personal SuperGrok subscription alone
does not establish API access.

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
method. The interface was checked against the declarations in [@cursor/sdk 1.7.0](https://www.npmjs.com/package/@cursor/sdk/v/1.7.0), which requires Node.js 22.13 or newer. Only select a project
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

## Multiple Monitors

The default directory is `$XDG_RUNTIME_DIR/gnome-provider-limits`. To separate
accounts, pass `--directory /absolute/private/path` before the Provider name
and set the same **State directory** in Preferences. Monitors with the same
directory, Provider and source share a reading. For example, Grok uses
`grok-usage.json` for manual input, `grok-sdk.json` for the SDK,
`grok-enterprise.json` for team spend and `grok-export.json` for import.
Files in a custom directory can survive logout. Stop the collector and delete
its output to clear a reading. Disabling a Monitor only stops the Reader.
