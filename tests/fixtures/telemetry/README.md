# Grok Build and Cursor telemetry examples

These examples are synthetic. There was no authenticated capture. Live account
behavior remains unverified.

- [Agent usage](agent.json) follows the [Agent SDK usage contract](https://docs.grok.com/build/agents-window/sdk/typescript).
  The aggregate includes more tokens than the listed run.
- [Member spend](team.json) follows the [Admin API current-cycle response](https://docs.grok.com/build/agents-window/account/teams/admin-api).
  It uses an invented member and optional live percentages.
- [Usage CSV](usage.csv) demonstrates the importer's supported columns based
  on [example dashboard rows](https://forum.cursor.com/t/composer-2-cache-read-issues/155983).
  This example makes no assumption about access to CSV export on a given plan.
