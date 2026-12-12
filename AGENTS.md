# AGENTS.md: Provider Limits GNOME Extension

Guidelines for agents (and humans) contributing to this repository.

## Project

GNOME Shell extension that shows session limits of multiple AI coding
providers (Codex, Claude, OpenCode Go, Grok/SuperGrok, Cursor, Google) in the top bar. Written in TypeScript,
transpiled to ESM JavaScript, runs in GJS (GNOME JavaScript).

## Language

All code, documentation, commits, issues, and PRs must be in **English**.

Read `CONTEXT.md` for the project glossary before making changes. Use the
terms defined there consistently. Don't introduce synonyms for terms that
already have a canonical name.

## Development

### Prerequisites

- Node.js 22+ (CI runs Node 22, 24 and 26; the pinned development version is 26)
- GNOME Shell 45+ (for local testing)
- `glib-compile-schemas` (from `libglib2.0-dev-bin` or equivalent)
- `gnome-extensions` CLI (bundled with GNOME Shell)
- `python3` (for SQLite helper, stdlib on all GNOME desktops)
- GNU `msgfmt` (`gettext` package, required to compile translation catalogs)

### Commands

```bash
npm ci                       # install deps
npm run typecheck            # tsc --noEmit for src and tests
npm run typecheck:src        # tsc --noEmit for src
npm run typecheck:tests      # tsc --noEmit for tests
npm run typecheck:scripts    # check scripts with @ts-check
npm run lint                 # oxlint --type-aware, fails on warnings
npm run lint:ci              # oxlint with GitHub annotations
npm run lint:fix             # oxlint --type-aware --fix
npm run format               # oxfmt --write .
npm run format:check         # oxfmt --check .
npm run test                 # Node + Jasmine under one c8 coverage report
npm run test:node            # node:test suites
npm run test:unit            # Node + Jasmine suites without coverage
npm run test:coverage        # one c8 report + per-directory thresholds
npm run check:coverage       # enforce coverage-thresholds.json
npm run test:tooling         # validates oxlint/oxfmt configuration
npm run check:static         # typecheck + lint + format + i18n + tooling
npm run check                # check:static + catalogs + unified coverage run
npm run check:all            # check + GJS suite (skips without gjs)
npm run check:architecture   # dependency-cruiser module boundary rules
npm run check:dead-code      # knip report for unused exports, files and deps
npm run check:docs           # documented commands, Markdown lint and links
npm run build                # tsc → dist/
npm run schema:compile       # glib-compile-schemas src/schemas
npm run pack                 # build + compile schemas + gnome-extensions pack
npm run install:local        # pack + gnome-extensions install --force
```

### Android Client

Use JDK 21 and Android SDK Platform 36 with Build Tools 36.0.0. Set
`JAVA_HOME` and `ANDROID_HOME`, then run the Android checks:

```bash
cd android
./gradlew lintDebug testDebugUnitTest assembleDebug
```

See [the Android README](android/README.md) for installation and versioning.

Keep Monitor configuration and Provider Refresh in the extension. The
[Remote API contract](api/README.md) permits snapshot reads and the QR pairing
exchange. Android tests use local fixtures or test servers. Keep Pairing Codes
and Mobile Device Tokens out of logs, backups, APK fixtures, and release notes.
Keep Provider text allowlists and the shared request fixtures aligned with
the Remote API contract. GNOME Shell owns the Device Store order. Preferences
revoke individual records. Test both processes when changing this boundary.
Use an emulator or isolated profile for destructive tests. Keep physical
battery measurements separate from scheduling and rendering tests.

### Landing page (GitHub Pages)

The site lives in `pages/` and is deployed by the `gh-pages` job in
`.github/workflows/ci.yml`. Preview locally:

```bash
cd pages
bundle install              # first run only
./bin/serve                # jekyll serve (preloads ruby_compat.rb)
```

`ruby_compat.rb` re-adds the no-op `Object#tainted?` that jekyll 3.9
(`github-pages`, liquid 4.0.3) calls at render time, removed in Ruby 3.2+.
Production runs Ruby 3.1 on GitHub Pages (where it is still a no-op), so the
shim is local-only and guarded.

### Code style

- **TypeScript** with `strict: true`. No `any` without justification.
- **oxfmt** formats code (Prettier-compatible, 100 char width, double
  quotes, trailing commas, semicolons). Run `npm run format` before
  committing.
- **oxlint** lints code (correctness errors, suspicious warnings, perf
  warnings) and fails on any warning. Run `npm run lint` before committing.
  Floating promises are errors.
- No comments unless necessary for clarity. Code should be self-documenting.
- One responsibility per file. Readers in `src/readers/`, UI in `src/ui/`,
  IO wrappers in `src/helpers/`, formatting in `src/formatters.ts`.
- Modules that only declare types use a `.d.ts` file so the build never emits
  empty JavaScript.
- Current size budgets are 650 lines per file, 200 lines per function, depth
  6, and cyclomatic complexity 45. Lower them when the affected files are
  refactored; do not raise them without a documented reason.

### Folder structure

```text
src/
├── metadata.json          # GNOME extension metadata
├── extension.ts           # entry point (PanelMenu.Button + refresh loop)
├── prefs.ts               # Adw preferences window
├── constants.ts           # defaults, provider names, schema ID
├── formatters.ts          # field formatting by type
├── readers/
│   ├── base.ts            # BaseReader, ReaderResult, FieldDef interfaces
│   ├── codex.ts           # OAuth API + disk fallback
│   ├── claude.ts          # OAuth API + CLI PTY fallback
│   └── opencode.ts        # usage API + disk telemetry
├── helpers/
│   ├── http.ts            # Soup.Session wrapper (promisified)
│   ├── subprocess.ts      # Gio.Subprocess wrapper (timeout, pipes)
│   ├── sqlite.ts          # python3 + sqlite3 subprocess (cached)
│   └── log.ts             # redactForLog + logging helpers
├── ui/
│   ├── statusBar.ts       # compact St.BoxLayout
│   └── panel.ts           # PopupMenu detailed view
├── schemas/               # GSettings schema XML
├── po/                    # i18n (POTFILES.in, .pot, en.po, pt_BR.po)
├── icons/                 # symbolic SVG
└── stylesheet.css         # St styling + usage color thresholds
pages/                     # GitHub Pages site (kept separate from app code)
├── index.html             # static landing page
├── _config.yml            # GitHub Pages configuration
├── Gemfile                # github-pages gem + Ruby 4.0 stdlib shims
├── ruby_compat.rb         # re-adds Object#tainted? no-op for jekyll 3.9 on Ruby 3.2+
├── bin/                   # serve, build wrappers (preload ruby_compat.rb)
├── CNAME                  # custom domain
└── assets/                # stylesheet, fonts, icons, engravings and screenshots
```

## Adding a new provider

1. Create `src/readers/<provider>.ts` extending `BaseReader`.
2. Implement `FIELDS` (readonly `FieldDef[]`) and `read()` (returns
   `Promise<ReaderResult>` with fallback chain).
3. Add GSettings keys to
   `src/schemas/org.gnome.shell.extensions.gnome-provider-limits.gschema.xml`:
   `<provider>-enabled` (b), `<provider>-cli-path` (s),
   `<provider>-status-fields` (as), `<provider>-panel-fields` (as).
   Readers that never invoke a CLI should reuse that key for another
   non-secret path instead: Grok stores an existing CLI login file
   (auth.json) in `grok-cli-path`.
4. Add provider name to `PROVIDER_NAMES` and `PROVIDER_LABELS` in
   `src/constants.ts`.
5. Wire up in `extension.ts` (`_createReader` switch).
6. Wire up in `prefs.ts` (provider page in preferences).
7. Update `CONTEXT.md` glossary if new domain terms emerge.
8. Write parser tests in `tests/readers/<provider>Parser.test.ts` with payload
   fixtures and Reader integration tests in
   `tests/readers/<provider>-gjs.test.js` (run by the GJS suite).

## Adding a new field to an existing reader

1. Add `FieldDef` entry to the reader's `FIELDS` array.
2. Add the field to `_parsePayload` in the reader.
3. Update GSettings defaults in the schema XML if the field should appear by
   default.
4. The field appears automatically in the prefs UI "available fields"
   popover. No prefs code changes needed.

## Testing

The suite is split between two runners:

- **Node + Jasmine**: `npm run test:node` and `npm run test:jasmine` use the
  same CommonJS test build in `dist-test/`. The Node harness uses the resolved
  module graph and scoped GJS stubs. The production GJS build remains ESM.
  `npm run test:coverage` runs both suites with the same c8 coverage data.
- **GJS** (`npm run test:gjs`): builds `dist/` and runs
  `tests/run-gjs-tests.mjs` against the specs in `tests/helpers`,
  `tests/readers`, `tests/ui`, `tests/server` and `tests/qr`. CI runs it
  with `gjs` and `gi://Soup`. The prefs UI test reports SKIP when the
  Gtk/Adw typelibs or a display are unavailable. `npm run check:all` runs
  `npm run check` followed by this suite, and `npm run test:gjs` skips
  gracefully when `gjs` is not installed.

- One `*.test.ts` per module, in `tests/`.
- The unit coverage gate requires 90% lines, statements, functions and branches.
  The selected core Reader and helper modules also have directory floors. See
  [the coverage policy](COVERAGE.md) for report scope and thresholds.
- Gio/Soup mocks live in the GJS tests (`tests/mocks/`); Node tests mock the
  GJS boundary through `tests/helpers/node-harness.mjs`. No test makes live
  provider network calls.
- Use real payload fixtures (JSON/SQLite) captured from provider disk for
  parser tests. Put fixtures in `tests/fixtures/`.
  If an authenticated capture is unavailable, identify contract-derived examples
  explicitly and document that live account behavior remains unverified. Do not
  present synthetic examples as captured payloads.
- Shell-level rendering (panel, status bar, prefs window) still needs manual
  checking: install, enable, and verify the shell doesn't crash. The GJS
  prefs suite only constructs pages when a display is available.

## Security checklist for contributions

- [ ] No tokens, cookies, or PII in logs. Use `redactForLog()` from
      `helpers/log.ts` when logging objects.
- [ ] No credentials cached beyond the `read()` call scope.
- [ ] Keep extension settings in GSettings and quota caches in memory.
      The official Antigravity CLI manages its own provider state, including
      during quota reads.
- [ ] `reader.destroy()` clears local variables (tokens, cookies).
- [ ] No new dependencies that handle credentials. Never store credentials in
      the keyring or add a keyring library. A read-only `secret-tool search`
      that skips locked items is allowed only for credentials the provider
      itself stored there (ADR-0022); never cache the result, never call
      `secret-tool lookup` and never prompt the user.
- [ ] Direct network calls go only to provider APIs: chatgpt.com,
      api.anthropic.com, opencode.ai, cli-chat-proxy.grok.com, and api2.cursor.sh.
      Google quota reads use the official Antigravity CLI.

## i18n

- Strings in `extension.ts` and `prefs.ts` wrapped in `_()` (gettext).
- Any user-visible label or text added or changed by an implementation must be
  added to all existing language files in `src/po/` (`gnome-provider-limits.pot`,
  `en.po`, `pt_BR.po`, and any future languages). Do not leave new labels only
  in source code.
- gettext domain: `gnome-provider-limits` (in `metadata.json`).
- Initial languages: `en` (base) + `pt_BR`. Add `.po` files in `src/po/`.
- `language` GSettings key (default `''` = follow system locale).
- Update `src/po/POTFILES.in` when adding new translatable source files.

## Commits and PRs

- Keep changes small, focused, and easy to review.
- Run `npm run check` before pushing (typecheck + lint + format + test).
- Explain **why** the change is needed, not only what changed.
- Update `CONTEXT.md` glossary when new domain terms emerge.

- Never commit tokens, cookies, `.env` files, or local CLI state.
