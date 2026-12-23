# Provider Limits Mobile implementation review

Reviewed the stack through `dc0071c` and its follow-up changes for
[#129](https://github.com/FranciscoKnebel/gnome-provider-limits/issues/129)
on December 11, 2026. The implementation and the release gates are tracked in
[#103](https://github.com/FranciscoKnebel/gnome-provider-limits/issues/103).

See the [integration and rollback procedure](mobile-integration.md) before
retargeting or combining branches.

## ADR-0025 implementation checks

| Decision or check                    | Evidence                                                                                                                                                                                                                                                                                                 |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Opt-in listener inside GNOME Shell   | `Soup.Server` uses the existing libsoup 3 runtime. The schema defaults to disabled and IPv4 loopback. The controller and packaged Shell checks cover explicit LAN bind, port conflicts, stopping on disable and restarting with the saved opt-in.                                                        |
| One integration settings surface     | The Mobile tab configures the listener, scope, port, QR, devices and Mobile Visibility. Android settings control local display and polling preferences and offer QR re-pairing.                                                                                                                          |
| QR-only exchange                     | The Mobile tab renders the QR locally with Cairo. Android scans and validates the QR before confirming the origin. The app exposes no URL or token entry.                                                                                                                                                |
| Pairing Code lifecycle               | The pairing tests cover exactly 32 random bytes, 120 seconds, one use, full-length digest comparison, and cleanup after use, expiration or disable. GSettings hands off code, expiry and address between preferences and Shell.                                                                          |
| Device authentication and revocation | The server issues one token per device and stores its SHA-256 digest with metadata. GJS settings and auth tests cover use, full-store 409, individual and bulk revocation, and 401 after revocation. The comparison scans the fixed-length hexadecimal digest.                                           |
| HTTP policy                          | The GJS server and auth suites cover method routing, Origin rejection, safe headers without CORS or cookies, the 4 KiB pairing body cap, and separate throttles for pairing and failed authentication. The server limits active connections to 32 and uses a five-second deadline.                       |
| Read-only snapshot                   | Only pairing is a POST. The five GET routes re-use existing Monitor data. The contract and GJS suite cover GET, ETag revalidation, and no Provider Refresh during snapshot reads. Hidden Monitors are omitted from list and usage and return 404 for detail.                                             |
| Data minimization and logs           | The serializer uses the Field Catalog, selected fields, normalized values and allowlisted Provider text. The endpoints tests verify that private paths and raw Provider fields are omitted. The access-log probe verifies that credentials, cookies, headers, and query values stay out of request logs. |
| Android storage                      | The Android Keystore test verifies ciphertext in DataStore. Cloud backup and device transfer exclude pairing state, the cached snapshot, and widget configuration. The locally signed, optimized APK contains those exclusions and its app resources contain no test fixtures or signing keystore.       |
| LAN and VPN deployment               | The [E2E report](mobile-e2e.md) records loopback, isolated LAN and firewall behavior, and a kernel WireGuard tunnel. Android allows cleartext so it can reach the extension. The HTTP client targets the paired origin and disables redirects and proxies.                                               |
| App and widgets                      | The client keeps one pairing. Both widgets use the shared queue and cache, distinguish per-Monitor freshness from snapshot time, and route back to pairing after revocation. Android reads snapshots independently of the desktop's Provider Refresh schedule.                                           |
| Install and review                   | The [extensions.gnome.org review note](gnome-release.md#extensionsgnomeorg-review-note) describes the packaged listener, no added runtime library, QR handoff, shutdown and schema compilation.                                                                                                          |

The implementation clarifies the original storage decision. Android
Keystore holds the AES-GCM key, while DataStore holds the encrypted token. The
manifest permits cleartext at the app level, and the HTTP client applies the
paired-origin restriction. These implementation details are in the public
[security notes](../SECURITY.md#mobile-remote-api).

### Design records and QR verification on December 12

Restoring the private `docs` tree reviewed in #136 recovered both #104
design records. The tooling suite checks for
`docs/adr/0025-opt-in-read-only-http-api.md` and
`docs/plans/mobile-remote-monitoring.md` in initialized checkouts.
Public checkouts can run the suite without access to private documents.

ADR-0022 permits reading an existing Provider credential from an unlocked
keyring. Pairing and snapshot reads do not use that permission. ADR-0025
allows the extension to store Mobile Device Token hashes.

For #137 and #113, ZXing-C++ decoded the short address, the shared
pairing URI and the long hostname from GTK4/Cairo output in memory.
The Mobile tab tests exercised address selection, regeneration, expiry,
consumption, revocation and the eight-device limit. Loopback QR generation
remains available for the [local API checks](README.md) and the
[USB test](mobile-e2e.md). A phone connecting over the network needs
the desktop's LAN or VPN address.

## Dependency and package checks

- The full npm audit initially reported six entries. Compatible lockfile
  updates removed the high and critical entries. Four moderate entries
  remained in the development-only coverage chain headed by `c8`, tracked in
  [#170](https://github.com/FranciscoKnebel/gnome-provider-limits/issues/170).
  The rebase audit on December 10, 2026 reported four moderate entries in
  the coverage chain and four low entries in the Markdown lint chain.
  The production-only npm audit reported zero on both runs.
- OSV returned zero advisories for the 131 resolved Maven coordinates in
  Android's `releaseRuntimeClasspath`. A fresh query after #199 on December 11
  also returned zero for all 131 coordinates. This result covers that configuration
  and the catalog available when queried. [OSV API](https://google.github.io/osv.dev/api/)
- The locally signed APK was built with R8, and `apksigner` and SHA-256 checks
  passed. The packaged manifest refers to backup and transfer exclusions.
  The APK has no signing keystore or contract test fixture. The emulator
  opened QR Setup and displayed the version. The LG paired and ran both widgets with
  the earlier optimized build. The follow-up build needs separate physical
  validation. Local test signatures cannot establish release provenance.

### Development dependency disposition

The December 11 baseline at `532d996` had four moderate entries in the
coverage chain (#170) and four low entries in the Markdown chain
([#188](https://github.com/FranciscoKnebel/gnome-provider-limits/issues/188)).
The production audit was clean. The follow-up uses scoped npm overrides
because the direct tools still constrain these transitive versions.

- `test-exclude` 8.0.0 uses `glob` 15.0.3 and `minimatch` 11.0.12.
  Jasmine also uses `glob` 15.0.3. This keeps `c8` 12 and Jasmine 7.
- `micromark-extension-math` 3.1.0 uses KaTeX 0.19.1 for the
  [KaTeX advisory](https://github.com/advisories/GHSA-238p-pmpm-9mq7).
  This covers the dependency inherited by `markdownlint` and `markdownlint-cli2`.

These pins exceed the ranges declared by the consumers. Maintainers should
remove each override when the [coverage filter](https://github.com/istanbuljs/test-exclude),
[Jasmine](https://github.com/jasmine/jasmine-npm) or
[math extension](https://github.com/micromark/micromark-extension-math/releases)
accepts a patched version. Repeat the following checks when updating the lockfile.

- Clean installs on Node 22.23.5, 24.16.0 and 26.13.0 passed `npm ls --all`.
  Both `npm audit` and `npm audit --omit=dev` reported zero findings on each.
- `npm run check` passed on each version, including the Markdown checks,
  98 Node tests and 474 Jasmine specs. All 51 files from the previous unit
  report remained in scope, with 6,046 of 6,079 lines covered (99.45%).
  A separate micromark smoke test rendered inline and display math and
  handled an unknown command with error throwing disabled.
- Node 26 also passed all 175 GJS tests with the reference QR decoder and
  packaged the extension with five translation catalogs.

## Accepted v1 risks

- HTTP on a trusted LAN exposes data and the credential to anyone who can
  observe that connection. Local network scope listens on IPv4 interfaces.
  A firewall and a trusted VPN provide the documented network boundary.
- The transient Pairing Code is visible to local processes with access to the
  user's GSettings during pairing. Abrupt Shell termination can delay
  cleanup, while the exchange still enforces expiry. An offline device can retain its
  encrypted credential until it receives a 401, forgets or replaces the pairing.
- A listener in GNOME Shell consumes session resources. Concurrency, request
  lifetime, body size, and attempt limits bound the work. A failed bind leaves
  the server stopped with a status in the Mobile tab.
- The app and widgets can retain authorized cached readings while offline.
  Visibility changes and revocation take effect on their next successful
  contact with the desktop. The UI shows the cache timestamp.

## Release status and follow-ups

The December 11 inventory of the Provider Limits Mobile project (#2)
contained 37 distinct, active issues, all marked Todo. The issue bodies
contained 371 checklist lines, including tasks and repeated criteria.
The review groups those lines by issue. The count is an inventory,
not a count of passed tests. The table records the
scope of the evidence for each item. It does not change GitHub issue state
or imply that a branch has merged.

| Issue | Evidence and remaining scope                                                                                                                                                                  |
| ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| #103  | Epic remains open for physical validation, release and final sign-off.                                                                                                                        |
| #104  | The private repository merged the ADR and plan updates. The proposed tree pins the reviewed revision.                                                                                         |
| #105  | OpenAPI, QR and shared examples are checked against the contract.                                                                                                                             |
| #107  | Schema defaults, digest storage and eight valid device slots are tested.                                                                                                                      |
| #108  | Packaged Shell lifecycle covers binding, stopping and restarting.                                                                                                                             |
| #109  | GJS exercises exchange, expiry, throttling and revoked tokens.                                                                                                                                |
| #110  | Projection tests cover selected fields, primary, health and Mobile Visibility.                                                                                                                |
| #111  | GJS checks ETags, read-only routes and hidden detail responses.                                                                                                                               |
| #113  | Mobile tab tests cover QR, address selection, visibility and revocation.                                                                                                                      |
| #114  | Negative HTTP tests and the isolated journal check below cover the reviewed leak paths.                                                                                                       |
| #115  | The public guide covers pairing, curl examples, firewall rules and troubleshooting.                                                                                                           |
| #116  | [Package checks](gnome-release.md#package-validation) include v0.5.0 upgrade and downgrade. Publication is separate.                                                                          |
| #117  | Android debug build, lint, emulator startup and CI artifact configuration reviewed.                                                                                                           |
| #118  | HTTP tests include duplicate IDs and interrupted error bodies on 401 and 429.                                                                                                                 |
| #119  | QR validation, encrypted storage and backup exclusions checked.                                                                                                                               |
| #120  | Repository tests cover stale data, 404 removal, ETag invalidation and disabled Monitors.                                                                                                      |
| #121  | Compose checks list states, refresh and large text.                                                                                                                                           |
| #122  | Compose checks detail, missing data, reset timing and telemetry.                                                                                                                              |
| #123  | Android 16 Setup and Settings inspected in dark mode at 200% font scale. See the TalkBack focus checks below.                                                                                 |
| #124  | Shared queue and throttling tested. The LG measurement cannot isolate widget cost.                                                                                                            |
| #125  | An earlier Android 16 host run covered compact and wide layouts, launcher restart, reboot, offline data, hidden Monitor and QR recovery. See #184 for the design change.                      |
| #126  | Pixel Launcher preserved order and opened the selected Monitor. See [launcher scope](mobile-e2e.md#launcher-scope).                                                                           |
| #127  | [LG evidence](mobile-e2e.md). The maintainer accepted TalkBack and automatic recovery after unlock. Physical VPN testing, matched battery trials and LAN request log collection are deferred. |
| #128  | R8, local signing, checksum and backup exclusions checked. Tag, production signing and GitHub Release remain pending.                                                                         |
| #129  | Implementation reviewed against ADR-0025. Final approval depends on #127 and #128.                                                                                                            |
| #137  | Local QR encoder, reference decoding and physical camera scan exercised.                                                                                                                      |
| #179  | Five locales warn about unencrypted access across all IPv4 interfaces.                                                                                                                        |
| #180  | Unreviewed Provider text and diagnostics use a fixed fallback in snapshots.                                                                                                                   |
| #181  | Shell owns order. Preferences reset selected records. Tests interleave revocation and pairing, including invalid slots. Keep the same boundary when revisiting #172.                          |
| #182  | Shared schema and GJS fixtures exercise accepted and rejected metadata and Monitor IDs.                                                                                                       |
| #183  | Forget clears widget associations. Store and host tests cover setup and reconfiguration.                                                                                                      |
| #184  | XML RemoteViews use per-row times and absolute resets. Emulator focus checks passed. Repeat on a physical launcher.                                                                           |
| #185  | API 30 tests page through six rows and check each click against the requested Monitor ID. API 31 and 36 use the scrollable collection. Other launcher versions require physical coverage.     |
| #186  | Unit coverage includes Mobile helpers and QR. Knip follows the final entry points.                                                                                                            |
| #187  | Markdown inventory, command and link checks include the API and Android trees.                                                                                                                |
| #188  | The scoped KaTeX override cleared the four entries. See the dependency checks above.                                                                                                          |
| #189  | Missing Ubuntu package indexes and transient Maven responses have bounded recovery. All ten hosted checks passed on #190 at `bad722c`, including Ubuntu and Android provisioning.             |

### Follow-up validation

The #190 build passed 59 Android host tests. Android lint reported
zero errors and 12 warnings. An Android 16 configuration change relaunched
the first Compose test activity during emulator startup. Two complete runs
passed after startup settled. The legacy widget test uses a 195 by 110 dp
host and checks the launch destination for each of six Monitors. The
single-widget test measures the visible clock text at 110 by 110 dp.

The LG run predates these fixes. It measured 100% to 94% for the whole
phone. Thirteen authentication timestamps and 18 job starts cannot establish
widget redraw times. The widgets use XML RemoteViews in place of the
original Glance proposal. They show an absolute reset time and mark a past
reset due on the next render. The detail view retains the live countdown.
No extra timer, network fetch or background job was added. A new physical
measurement is needed to assess battery impact.

A separate GNOME Shell 51.1 debug session used a private profile, loopback,
a disabled fixture Monitor and a temporary pairing. Its journal contained
95 entries including five Mobile requests. The sampled Pairing Code, Mobile
Device Token, Bearer prefix, pairing URI and selected Provider path markers
were absent. This verifies the exercised paths in isolation. The LG journal
contained no Mobile request lines and cannot establish the same result.

### Review of the implementation after #190

The plan status for #103 is **implemented on stacked branches, validation
in progress**. M0 to M3 have contract, desktop and Android evidence. M4
still needs launcher and battery measurements. M5 remains open through
#127, #128 and #129. The design proposal and ADR were recorded separately (#104). A follow-up
updates the plan status, credential handling and widget design.

Two decisions outside the active inventory apply throughout the review.
The Android Client lives in this repository (#106) and uses the shared
`api/examples` files. There is no Provider Refresh endpoint (#112).
For #109 the limit allows five pairing attempts per address in a minute.
The sixth gets 429. This follows the endpoint rule where the checklist
wording about the fifth attempt is ambiguous.

The following five issues came from reviewing the 37-item inventory.
They are additional repository issues. This table does not claim project
membership or change the status of any card.

| Issue                                                                       | Change and evidence                                                                                                                                                                                               | Remaining validation                                              |
| --------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| [#191](https://github.com/FranciscoKnebel/gnome-provider-limits/issues/191) | One 1007-character Monitor ID limit for snapshots, routes and OpenAPI. Tests mix boundary and oversized IDs. A failed observer start releases the port and clears pairing before a retry.                         | Keep the length synchronized with the route prefix.               |
| [#192](https://github.com/FranciscoKnebel/gnome-provider-limits/issues/192) | MockWebServer covers bounded bodies, interrupted errors, 401 and 429 handling, invalid validators and unsolicited or mismatched 304 responses.                                                                    | Retest with the signed distribution artifact.                     |
| [#193](https://github.com/FranciscoKnebel/gnome-provider-limits/issues/193) | Tests cover independent list and detail freshness, pending retries, clock offsets and widgets that only have a snapshot timestamp.                                                                                | Check stale labels on physical launchers.                         |
| [#194](https://github.com/FranciscoKnebel/gnome-provider-limits/issues/194) | Both clients link the same revision of the [setup guide](remote-monitoring.md). It includes isolated desktop and Android screenshots. Compose tests cover confirmation, warning, cancellation and error messages. | Navigate with TalkBack on a physical device.                      |
| [#195](https://github.com/FranciscoKnebel/gnome-provider-limits/issues/195) | The [trial procedure](widget-trial.md) separates scheduled work, attempts, validated reads and widget submissions. Offline tests exercise both modes, log gaps at the boundaries and overlapping markers.         | Measure both 24-hour runs and observe the launcher independently. |

The LG LM-K520 still has version 0.1.0 (version code 1000). Its installed
signing certificate differs from the disposable local certificate. The
local default build also has a lower version code. The installation,
pairing, home screen and battery history were preserved. A compatible
upgrade requires a matching signing identity and an acceptable version
code. Keep the existing installation intact until then.

### Validation of #191 through #195

The December 11 run passed 64 Android host tests. Lint reported zero
errors and 12 warnings. Each of the following x86_64 emulators passed
the same 35 instrumented tests. Some assertions exercise different
RemoteViews paths depending on the Android version.

| Android           | API levels        | Widget list           |
| ----------------- | ----------------- | --------------------- |
| 8.0 and 11        | 26 and 30         | Paged rows            |
| 12 and 12L        | 31 and 32         | Scrollable collection |
| 13, 14, 15 and 16 | 33, 34, 35 and 36 | Scrollable collection |

The Android 16 virtual camera read a synthetic pairing QR produced by the
extension encoder. The locally signed, R8-optimized APK confirmed the
destination, paired, fetched the usage list and opened the requested
Monitor detail. A loopback HTTP/1.1 test server used the shared contract
examples. The test scanned 64 app process log lines and found none of
the test Pairing Code, Mobile Device Token, pairing URI prefix or Bearer
header markers. The run used a disposable signing key. This checks the
camera path and optimized app against fixtures. Physical network tests
and the production-signed build remain separate gates.

The extension passed 175 GJS tests without skips, including
QR decoding. An isolated upgrade from v0.5.0 retained Monitor settings
with the listener off. Pairing, authenticated usage, hidden detail,
disable, re-enable and downgrade passed. The private journal reproduced
the five-request result above.

### Android upgrade and widget checks after #196

The December 11 follow-ups used the installed LG build as a read-only
comparison. [#197](https://github.com/FranciscoKnebel/gnome-provider-limits/issues/197)
adds the [APK verification procedure](../android/README.md#verify-a-download-or-upgrade).
The comparison read the Android API level and the installed base APK.
It did not install a build or access the pairing data.

| Candidate                                        | Result                                                                                                      |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| Copy of the installed 0.1.0 APK, code 1000       | Matching certificate and version accepted.                                                                  |
| Local default APK, code 1, disposable key        | Both the downgrade and the different certificate were reported.                                             |
| Local 0.1.1 rehearsal, code 1001, disposable key | The checksum, signature and expected version passed. The USB comparison rejected the different certificate. |
| Debug APK                                        | Rejected as debuggable.                                                                                     |

The release rehearsal passed a version to Gradle without creating a Git tag.
Seven Python tests covered package identity, tag and checksum validation,
USB handling, unsigned artifacts and disposable signatures. These checks
do not prove production signing or a successful physical upgrade.

[#198](https://github.com/FranciscoKnebel/gnome-provider-limits/issues/198)
adds adaptive and themed icons and separates widget provider metadata for
API 26, 28 and 31. Lint went from 12 warnings to zero, with zero errors.
All 64 host tests passed. The updated 38-test instrumentation suite passed
on each of API 26, 30, 31 and 36. It includes icon rendering, widget metadata,
both row action paths and localized polling bounds. The earlier eight-version
matrix above covered the previous build.

A follow-up run of the same suite on API 27, 28, 29, 32, 33, 34 and 35
completed the matrix for the Android sources at `532d996`. The Android 9
emulator used the Google APIs image. All eleven API levels from 26 through
36 reported `OK (38 tests)`. Some tests are SDK-specific. The paged list
runs below API 31 and the collection runs on API 31 and later. Emulator
coverage does not establish physical launcher behavior.

### Acceptance review after #199

On December 11, 2026, the 37 issues from the project inventory and the
seven follow-ups (#191 through #195, #197 and #198) contained 392 unchecked
lines. The 21 additional lines include three criteria per follow-up. The
groups below assign each issue to its next review step. Counts include
implementation tasks and repeated criteria. They do not measure completion.
The five deferred proposals below and the supporting tooling issue #170
are tracked separately.

| Next step                                                                                       | Issues                                                                                                                                                           | Checklist lines |
| ----------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------: |
| Review the implementation and tests on the stack                                                | #105, #107, #108, #109, #110, #111, #114, #115, #117, #118, #119, #120, #121, #122, #137, #179, #180, #181, #182, #183, #186, #187, #188, #189, #191, #192, #198 |             223 |
| Reconcile the separate ADR and plan review, and the explicit #137 closure prerequisite for #113 | #104, #113                                                                                                                                                       |              45 |
| Recheck physical devices, launcher behavior and network or battery evidence                     | #123, #124, #125, #126, #127, #184, #185, #193, #194, #195                                                                                                       |              61 |
| Validate distribution artifacts, upgrade compatibility and authorized publication               | #116, #128, #197                                                                                                                                                 |              28 |
| Confirm project membership, review the remaining evidence and sign off                          | #103, #129                                                                                                                                                       |              35 |

On December 12, GitHub Projects #2 contained all 44 issues in this
inventory, including the seven follow-ups. The later focus report
[#203](https://github.com/FranciscoKnebel/gnome-provider-limits/issues/203)
is outside this count. Project membership does not establish acceptance.
The [E2E tasks](mobile-e2e.md#remaining-validation) still include a physical VPN,
suspend and wake, and matched 24-hour trials. Check installation,
pairing and upgrade with a compatible production signature before claiming
release readiness. The local rehearsal cannot substitute for a production
checksum, an authorized tag or a published artifact.

### Inline reviews and CI

- #155 included all 13 original labels. A later comparison found five
  changed or missing labels. The catalog check now compares all 131 Android
  labels with the template and each active language. A test changes a
  translation and a template entry to verify that both errors are reported.
- #158 and #159 have host tests for a confirmed exchange after the screen
  closes and for retrying a selected Monitor after disconnection or a 429.
- The original #165 head truncates the legacy list. Include #190
  (`2d77357`) in the integration sequence. The minimum-height tests page
  through six Monitors, wrap and check each row's destination.
- For #189, a [hosted update failure](https://github.com/FranciscoKnebel/gnome-provider-limits/actions/runs/48916588207/job/150444989543)
  returned HTTP 403 from a third-party repository before the gettext check.
  A failed index update now selects the same signed Ubuntu archives as a
  missing gettext index. Stub tests cover a cached index, isolated update
  and install, temporary file cleanup and a persistent failure.
  A rootless Ubuntu 26.04 container with `ca-certificates` installed and
  only an unreachable package source recovered through the signed archives
  and installed gettext 0.23.2. With no usable CA trust store, the fallback
  rejected the HTTPS connection and stopped before installation.

### TalkBack focus checks

On an isolated Android 16 Google Play emulator with TalkBack
16.0.0.738667889 enabled, a temporary test harness used the Android sources
from `532d996`. A loopback fixture server provided the shared examples.
The test used emulated touchscreen gestures and tracked the TalkBack
focus rectangle. No production credential or live Provider was involved.

| Surface                        | Observed behavior                                                                                                                                                                                                                                                  |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Monitor list and detail (#123) | Swiping moved focus across the first three rows. Returning to Codex and double-tapping opened its detail. The fixture server received the matching detail request. Focus reached the name, health, timestamp, refresh action, usage label, progress bar and reset. |
| Pairing confirmation (#194)    | At 200% font scale in dark mode, focus reached the desktop name, address, network warning, Pair device and Cancel. Double-tapping Cancel dismissed the dialog.                                                                                                     |
| Widgets (#184)                 | A temporary AppWidgetHostView displayed the single Monitor and a list with fresh, cached and missing readings. Focus reached the single widget, all three list rows, the timestamp and Update. The same path worked with the stale and offline indicators visible. |

The fixture activity and pairing seed were confined to the disposable build.
The checks establish focus movement and activation. Speech output and
physical launcher navigation still need separate evaluation.

### Physical TalkBack check on December 12

On the LG LM-K520 (Android 12, TalkBack 17.2, Brazilian Portuguese),
Provider Limits Test 0.1.1 used a separate package and pairing from the
installed 0.1.0 app. The two home screen widgets belonged to 0.1.0. This
test covered the list and detail in the test app built from `dead036`.

Swipes reached Settings and four visible Monitor rows. A double tap opened
the selected Monitor. Focus reached the name, health, update time, refresh
action and field labels. Between a usage label and its reset countdown,
the focus outline disappeared in both directions. The usage description
covered only the 7-pixel-high indicator (4 dp). TalkBack and touch
exploration were off again after the test. Speech was not evaluated.

### Usage focus regression check (#203)

Both Compose checks failed on Android 12 before the change. The usage
node measured 4 dp in the list and detail. After grouping the visible
value and bar, all 38 instrumented tests passed on each of Android 12
and Android 16. The tests check the localized description, range and a
minimum height of 24 dp for the reading. The list row remains the action
target.

An isolated Android 16 build rendered the detail fixture with TalkBack
16.0.0.738667889 at 280 dpi. The primary reading occupied 56 pixels and
the second reading occupied 53 pixels. Each had one accessibility node.
Forward and reverse swipes moved the outline between the primary label,
the combined value and bar, and the separate reset countdown. The second
reading also showed an outline around both elements.

On the same LG, Provider Limits Test 0.1.2 (code 1002, Android sources
from `04cc192`) replaced only the separately signed test package. The
existing pairing still worked. Four visible rows exposed usage readings.
With TalkBack 17.2 enabled, a double tap on the first focused row opened
its detail. Swiping forward from the field label and back from the reset
focused the same 61-pixel-high reading in both directions. The outline
covered the value and bar. The reset remained a separate stop.

All seven monitored accessibility settings matched their initial values
after the run. TalkBack and touch exploration were off. Both original
widgets still belonged to 0.1.0. The test did not assess speech output,
launcher navigation or an upgrade of the original package.

### Widget updates on a reused host (#206)

On Android 11 and 12, three regression checks reproduced the following
behavior before the fix. Without a saved reading, the single widget showed
the waiting state while offline. With a reading, the accessible description
reported stale data but omitted the disconnection. After a six-row list
became empty, the host displayed the empty message but retained all six
hidden rows.

The widget tests now reapply RemoteViews to the same host. They check
that both widgets distinguish waiting, updating and offline states, that
the offline description clears on reconnect, and that empty or unavailable
lists discard old rows and can display new readings again.

On Android 11, 12 and 16, instrumentation clicked each of six rows, then
removed the first two readings and clicked the four remaining rows. The
Android 11 test paged through the list. Android 12 and 16 scrolled the
collection. Each launch carried the expected widget and Monitor IDs.
These checks use fixture data and Android view hosts. They do not assess
physical launcher gestures or speech. The changes add no fetch, timer or
background work.

### Legacy list paging through the widget service (#185)

The earlier launcher test applied `showNext` directly to a ViewFlipper.
On Android 8.0, 8.1 and 11, a bound AppWidgetHost instead received a
merged update that still displayed the first page after **Next**. The
provider now sends the target page and installs the next action in the
same partial update. A full redraw starts at the first page. Paging
does not fetch data or reschedule widget work.

The [widget service test](../android/README.md#test-the-next-button-through-the-android-widget-service)
binds the list provider on a disposable emulator. At 195 by 110 dp it
clicks **Next** for selections of two through six Monitors and checks
the configured order and wraparound. A separate test clicks each row
and checks the Monitor ID received by the activity. The widget service
test requires an explicit argument and a temporary binding grant. The
ordinary test suite does not request that grant.

### Independent list and detail refreshes (#193)

On Android 12 and 16, two Compose tests reproduced incorrect freshness
indicators on the Android sources from `dd2e5fd`. A list read ten minutes
after the detail changed the displayed snapshot time when the Monitor
had no update time. A network failure followed by HTTP 409 removed the
cached label while the same reading was still on screen.

The Android Client now keeps the detail, its local receipt time and its
desktop clock offset together in memory. A summary uses the list times
until a detail arrives. A conflict leaves both the cached label and the
refresh message visible. A successful detail response replaces the saved
reading independently of list freshness.

The repository test for #192 also reproduced a dropped detail when the
response had a different Monitor ID. The repository rejects a mismatch
or an unexpected 304 and keeps the previous reading marked as cached.
A 404, removal or disabled Monitor still clears the detail. The disk
cache, polling schedule and widget work are unchanged.

### Android Remote API access (#118, #119 and #120)

The Android 16 emulator read a synthetic QR generated with the extension's
URI builder and QR encoder. Denying camera access displayed instructions
and a link to app settings. The local fixture server received no request
before confirmation. It then received one unauthenticated pairing POST
followed by authenticated usage and detail reads. The app log check found
no pairing URI prefix, Bearer header or credential-shaped value in the 72
lines inspected. These checks used disposable credentials.

A server that closed idle connections reproduced a failed detail read
after the list loaded. This happened both through ADB reverse and through
the emulator's host address. MockWebServer reproduced the failure by
closing the socket after the list response. With idle connections disabled,
the first detail request succeeded after the server closed the list socket.
The manual refresh also succeeded. A separate test drops the pairing
response and verifies that the client sends the Pairing Code only once.

On the emulator, Forget server emptied the pairing and usage DataStore
files. After pairing again, one HTTP 401 cleared the cache and returned
the app to Setup. The revocation notice survived a cold start without
another request. Physical LAN, VPN and battery measurements are separate.

### Large text in confirmations (#123 and #194)

At 200% font scale in dark mode with a 320 dp landscape height, the
diagnostic preview clipped the report on Android 12 and Android 16.
Swiping did not reveal the last line. On Android 16 the pairing dialog
also left no visible space for the desktop name in the test fixture.

The dialogs now use the available width and scroll the heading and
message together. Cancel and the confirmation action stay in place.
On isolated Android 12 (English) and Android 16 (Brazilian Portuguese)
emulators, all three lines of the unpaired report were readable in
portrait and landscape. Cancel returned to Settings without sharing.
Switching from the system dark theme to light and back took effect
immediately.

At the same scale and landscape height, Compose tests on both emulators
checked the exact four-line paired report, cancellation and confirmation
of Forget server, and access to the pairing destination and network
warning. These checks used fixture data. They did not exercise physical
TalkBack navigation of the updated dialogs.

### Remote API and package verification on December 14

The review used the stack through `0997082` with the contract corrections
in this change. The original schema accepted a trailing newline after the
Pairing Code or Mobile Device Token under the pinned Python validator.
It also accepted primary percentages below 0 or above 100. The corrected
schema enforces the 43-character encoding and the inclusive percentage
range already used by the extension. Six failing cases now pass. The
Android Client and the server runtime are unchanged.

With in-memory GSettings, a loopback listener and synthetic Monitor data,
curl exchanged a disposable Pairing Code and fetched all five GET routes.
The response bodies passed validation against the corresponding OpenAPI
operations. All five conditional GETs returned 304 with an empty body.
The hidden Monitor was absent from both collections and returned 404 on
detail. The GJS suite also simulated failure to publish a new device in
the ordered index. The new record was cleared, the previous pairing still
worked and a retry succeeded.

The extension package check validated the bundled server, QR encoder,
schema defaults and five catalogs. A clean Android build passed lint and
68 host tests. The optimized APK passed seven checks using disposable
signing keys. Its compiled backup and transfer rules exclude the pairing,
usage snapshot and widget configuration stores. The full and production
npm audits reported zero findings. The OSV batch query returned no
advisories for the 131 resolved Maven coordinates on the release runtime
classpath. These results apply to the dependency versions and advisory
data checked on December 14, 2026.

The ADR clarification was pending on December 14. The physical
checks in [Remaining validation](mobile-e2e.md#remaining-validation)
and the production signature, upgrade, publication and checksum checks
remain open. No release artifact was published during this review.

### Acceptance criteria on December 14

- For #109 and #114, the sixth pairing attempt from one address in 60
  seconds receives 429. Only a successful pairing returns a new Mobile
  Device Token. The server must never echo the submitted Pairing Code.
  The authentication tests check issuance, replay, reads and revocation.
- For #110 and #180, the Panel and Mobile share the Monitor health
  calculation. The [Remote API](README.md#monitor-snapshots)
  limits diagnostic text to reviewed messages. A private diagnostic must
  be redacted even when it is visible on the desktop.
- For #125, #126 and #127, the [launcher scope](mobile-e2e.md#launcher-scope)
  records the Pixel result and the canceled check. The physical VPN,
  suspend and wake, logging, offline widget and accessibility checks remain
  open. The matched battery comparison is deferred.

### Pre-merge review on December 14

The Project #2 inventory now covers 46 classified items, including #203
and #206. The recorded statuses were 45 in Todo and #137 in Done.
The earlier counts describe the inventory on their respective dates.
The 41 public pull requests through #216 had 350 successful checks, 41
skipped Pages jobs and no unresolved review threads at the time of review.
Drafts and the private ADR review were pending at that point.

A local merge-tree simulation started with `main` and the integration
branch at `c40f5ea`. Processing the reviewed heads in
[dependency order](mobile-integration.md#integration-order) yielded the
tree of #216, including the LG evidence and the landing page. There was
no update to either branch.

The review covered the listener, throttles, pairing and revocation,
snapshot filtering and diagnostic redaction, Android origin restrictions,
response limits, token storage, backup exclusions and widget cache handling.
The npm audits returned no findings. OSV returned no matches for the 131
resolved release runtime Maven coordinates. The optimized APK passed seven
artifact tests using disposable keys. No new security blocker was identified
in this scope. Plain HTTP still requires a trusted network, and the physical
journal check and release provenance remain open.

The earlier five-second failure on the list request before a detail read
did not recur in 120 local repetitions or 120 more during emulator startup.
The slowest successful cycles took 51 ms and 99 ms respectively. These
runs do not establish the cause of the timeout. The host test now reports
the failure category without printing requests or response contents.
No retry, production deadline or pairing behavior changed.

At 200% font scale, Android 12 and 16 clipped the cached clock in a
110 by 110 dp widget and could not advance reliably through the list in
a 52 dp viewport. Rows could exceed the viewport. The updated layouts
reserve space for each line and fit text within it. The accessible
description keeps the full reading. The new clock test failed on the
previous layout and passed on the revised one. The list test checks
the rendered title before opening each Monitor. These changes do not
schedule work or change refresh cadence.

The clean Android build passed lint and 68 host tests. The 54-test
instrumentation suite passed at 200% font scale in dark mode on Android
11, 12 and 16, including Brazilian Portuguese on Android 16. The separate
Android 11 widget service run passed with a temporary binding grant.
These are emulator checks. See the [LG retest](mobile-e2e.md#lg-retest-on-december-14)
for the physical device results.

### Physical widget recovery on December 15

For #103, #127 and #184, the [LG launcher retest](mobile-e2e.md#lg-launcher-and-recovery-on-december-15)
confirmed that both widgets opened the expected details, preserved
timestamps when the desktop listener was unavailable and recovered
without another tap. A [separate offline check](mobile-e2e.md#lg-network-loss-and-talkback-on-december-15)
confirmed stale and offline labels after an update with no default network.
TalkBack highlighted the two widgets. That run did not verify row
navigation or speech. The [USB request check](mobile-e2e.md#lg-usb-request-logging-on-december-15)
used a disposable pairing and captured five request records. At that
point, LAN request logs, physical VPN and desktop suspend and wake
still needed verification.

### Physical LG follow-up on December 22

The [LG list and LAN checks](mobile-e2e.md#lg-list-navigation-and-lan-logs-on-december-22)
verified all four row targets and their accessibility descriptions on
the existing test build. The maintainer approved TalkBack on the LG
launcher after a separate manual check.

Neither sample from the installed Shell journal contained a Mobile
request line. The separate loopback logs cover the installed server
code and the reviewed source. Physical VPN testing is deferred
for this round. See the [remaining checks](mobile-e2e.md#remaining-validation)
for the limits of this evidence.

### LG recovery on December 23

The maintainer accepted [automatic recovery after unlock](mobile-e2e.md#lg-recovery-after-unlock-on-december-23).
All four rows retained cached readings and cleared their stale warnings
after an authenticated read. The kernel recorded no system suspend.
The maintainer [deferred the LAN journal capture](mobile-e2e.md#remaining-validation).
Redaction of request logs on the installed Shell remains unverified.

### Design records and release scope on December 23

The `docs` submodule now pins the merged ADR-0025 and Mobile plan at
`b04c1e6`. They clarify storage, LAN scope and rate limits. The workflow
in #167 prepares Android releases. Keep #128 open for the signed APK,
installation, pairing, upgrade, publication and checksum verification.
The implementation review in #174 records evidence for #129. Final
approval still depends on #114, #127, #128 and the remaining issue decisions.

### Deferred work

- [#168](https://github.com/FranciscoKnebel/gnome-provider-limits/issues/168) tracks mDNS discovery.
- [#171](https://github.com/FranciscoKnebel/gnome-provider-limits/issues/171) tracks live snapshot updates.
- [#172](https://github.com/FranciscoKnebel/gnome-provider-limits/issues/172) tracks the session D-Bus pairing handoff.
- [#169](https://github.com/FranciscoKnebel/gnome-provider-limits/issues/169) tracks multiple saved servers.
- [#173](https://github.com/FranciscoKnebel/gnome-provider-limits/issues/173) tracks TLS design.
