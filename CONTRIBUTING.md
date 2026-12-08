# Contributing

Changes and improvements are welcome!

## How to contribute

1. Open an issue or clearly describe the proposed change in the pull request.
2. Keep changes small, focused, and easy to review.
3. Preserve and expand the project terminology defined in `CONTEXT.md`.
4. Include tests or verification instructions when the change affects behavior.
5. Update the documentation when adding, removing, or changing functionality.

## Best practices

- Prefer incremental changes over broad rewrites.
- Explain why the change is needed, not only what changed.
- Avoid including personal data, tokens, cookies, environment files, or local CLI state.
- For UI changes, consider the impact on both the status bar and the panel.

## License

By contributing, you agree that your contribution will be distributed under the terms of the project's license. See `LICENSE` for details.

## Local development

### 1. Install dependencies

```bash
npm ci
```

### 2. Available commands

See [`package.json`](package.json) under `scripts` for the full list. Key ones:

| Command                      | Description                                       |
| ---------------------------- | ------------------------------------------------- |
| `npm run typecheck`          | `tsc --noEmit` for src and tests                  |
| `npm run lint`               | oxlint, fails on warnings                         |
| `npm run check:static`       | typecheck + lint + format + i18n + tooling config |
| `npm run check`              | `check:static` + catalogs + unified coverage run  |
| `npm run check:all`          | `npm run check` + GJS suite (skips without gjs)   |
| `npm run check:architecture` | dependency-cruiser module boundary rules          |
| `npm run check:dead-code`    | knip report for unused exports, files and deps    |
| `npm run check:docs`         | documented commands, Markdown lint and links      |
| `npm run test`               | Node + Jasmine under one c8 coverage report       |
| `npm run test:coverage`      | One c8 report + per-directory thresholds          |
| `npm run check:coverage`     | Enforce `coverage-thresholds.json`                |

Run `npm run check` before pushing to catch type errors, lint violations, formatting issues, and test failures in one step. `npm run check:all` also runs the GJS suite, which skips gracefully when `gjs` is not installed.

### 3. Install and enable locally

```bash
npm run install:local
gnome-extensions enable gnome-provider-limits@franciscoknebel.com
```

After enabling, restart GNOME Shell (`Alt+F2`, type `r`, press Enter on X11; log out and back in on Wayland) or use Looking Glass (`Alt+F2`, `lg`) to confirm the extension loaded without errors.

### 4. Preferences

Open extension preferences through the Extensions app or:

```bash
gnome-extensions prefs gnome-provider-limits@franciscoknebel.com
```

From there you can enable or disable providers, choose which fields appear in the status bar and panel, set the CLI path for each provider, and override the display language.

### 5. Running tests

```bash
npm run test
```

Each reader has a corresponding `tests/readers/<provider>.test.ts` file backed by payload fixtures in `tests/fixtures/`. Tests mock all network and disk I/O, so no real credentials or connections are used. See [COVERAGE.md](COVERAGE.md) for the report scope, thresholds and ratchet policy.

### 6. Logs

Look for `[codex]`, `[claude]`, or `[opencode]` prefixed lines in the GNOME Shell journal:

```bash
journalctl -f /usr/bin/gnome-shell
```

### 7. Documentation checks

`npm run check:docs` runs three checks that are also part of `npm run check:static`:

- `npm run check:doc-commands` verifies every `npm run <name>` mentioned in
  `AGENTS.md`, `CONTRIBUTING.md`, `README.md` and the other root Markdown
  files exists in `package.json`. A documented command that does not exist
  fails CI.
- `npm run lint:markdown` runs `markdownlint-cli2` with a small rule set for
  headings, code fences and trailing spaces (`.markdownlint-cli2.mjs`).
- `npm run check:links` checks local destinations and heading anchors in the
  root Markdown files, `.github/`, and `pages/`. It also checks the private
  `docs/` submodule when available in the checkout. Static CI uses the public
  checkout. The scheduled remote link job uses HEAD and retries with GET when
  needed. Confirmed 404 and 410 responses fail that job. Other errors are
  reported as warnings. The pending GNOME Extensions listing has an explicit
  404 exception. Run `LINK_CHECK_REMOTE=1 npm run check:links` to reproduce the
  remote job locally.

## Project structure

```text
src/
├── extension.ts          # Entry point: PanelMenu.Button + refresh loop
├── prefs.ts              # Adw preferences window
├── constants.ts          # Defaults, provider names, schema ID
├── formatters.ts         # Field formatting by type
├── readers/              # One reader per provider (BaseReader interface)
├── helpers/              # http.ts, subprocess.ts, sqlite.ts, log.ts
├── ui/                   # statusBar.ts, panel.ts
├── schemas/              # GSettings schema XML
├── po/                   # i18n: POTFILES.in, .pot, en.po, pt_BR.po
├── icons/                # Symbolic SVGs
└── stylesheet.css        # St styling + usage-color thresholds
tests/                    # Jasmine tests + fixtures
```
