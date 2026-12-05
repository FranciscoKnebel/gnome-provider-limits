# Architecture checks

This repository keeps two automated guards next to their configuration files:
`knip.json` for dead code and `.dependency-cruiser.mjs` for module boundaries.
The rules and the ratchet policy are documented here so the configuration does
not become an unexplained list of exceptions.

## Module boundaries

The source tree has three layers. The table states what is allowed from each
one.

| Layer          | May import                                         | Must not import   |
| -------------- | -------------------------------------------------- | ----------------- |
| `src/readers/` | `src/readers/`, `src/helpers/`, `src/constants.ts` | `src/ui/`         |
| `src/helpers/` | `src/helpers/`, `src/constants.ts`                 | `src/ui/`         |
| `src/ui/`      | `src/ui/`, types from `src/readers/`               | nothing forbidden |

The three encoded rules are:

1. A reader importing `src/ui/` is a violation (`readers-no-ui`).
2. A helper importing `src/ui/` is a violation (`helpers-no-ui`).
3. The UI may import types from `src/readers/`, so no rule forbids that
   direction. Value imports in that direction exist today and are tracked for a
   later ratchet.

`dependency-cruiser` enforces rules 1 and 2. The `layerViolations()` helper
exported from `.dependency-cruiser.mjs` is used by `tests/tooling.test.mjs` to
prove that both violations are detected and that the allowed UI direction is
not rejected.

## Dead code

`knip` reports unused files, unused exported symbols (values and types), unused
dependencies, and unused binaries. Entry points are the GNOME Shell extension
(`src/extension.ts`, `src/prefs.ts`), every test suite, and every script in
`scripts/`.

## Initial allowlist

The allowlist is intentionally small. It covers imports that only exist in the
GJS runtime and cannot be resolved by Node tooling:

- `ignoreDependencies`: `gi`, `gettext`, `system`, `resource`, and `semver`
  (used only from a shell script).
- `ignoreBinaries`: `glib-compile-schemas`, `gnome-extensions`, `msgfmt`, and
  `gjs`.
- `ignoreIssues` for `src/globals.d.ts`: the GJS ambient type references are
  unlisted by design.
- `rules.duplicates` and `rules.unresolved` are off: re-exports from
  `src/constants.ts` are public API, and GJS specifiers cannot be resolved.

## Ratchet policy

Never grow the allowlist without a written justification in the pull request.
Once per quarter, remove one entry by fixing the underlying issue, then re-run
`npm run check:dead-code` and `npm run check:architecture`. New dead code and
new layer violations must fail CI immediately; they are not added to the
allowlist.

## Running the checks locally

```bash
npm run check:dead-code
npm run check:architecture
```

Both are part of `npm run check:static` and of the `static` job in
`.github/workflows/checks.yml`, so the same result is reproducible in CI.
