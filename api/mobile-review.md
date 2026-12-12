# Provider Limits Mobile implementation review

Reviewed the stack through `dc0071c` and its follow-up changes for
[#129](https://github.com/FranciscoKnebel/gnome-provider-limits/issues/129)
on December 11, 2026. The implementation and the release gates are tracked in
[#103](https://github.com/FranciscoKnebel/gnome-provider-limits/issues/103).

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

## Dependency and package checks

- The full npm audit initially reported six entries. Compatible lockfile
  updates removed the high and critical entries. Four moderate entries
  remain in the development-only coverage chain headed by `c8`, tracked in
  [#170](https://github.com/FranciscoKnebel/gnome-provider-limits/issues/170).
  The rebase audit on December 10, 2026 reported four moderate entries in
  the coverage chain and four low entries in the Markdown lint chain.
  The production-only npm audit reported zero on both runs.
- OSV returned zero advisories for the 131 resolved Maven coordinates in
  Android's `releaseRuntimeClasspath`. This result covers that configuration
  and the catalog available when queried. [OSV API](https://google.github.io/osv.dev/api/)
- The locally signed APK was built with R8, and `apksigner` and SHA-256 checks
  passed. The packaged manifest refers to backup and transfer exclusions.
  The APK has no signing keystore or contract test fixture. The emulator
  opened QR Setup and displayed the version. The LG paired and ran both widgets with
  the earlier optimized build. The follow-up build needs separate physical
  validation. Local test signatures cannot establish release provenance.

### Development dependency disposition

The December 11 audit still reported zero production entries. Four moderate
entries (`c8`, `test-exclude`, `glob`, `minimatch`) remain with the maintainers
in #170. The maintainers own the following four low entries under #188.
They reach the same [KaTeX advisory](https://github.com/advisories/GHSA-238p-pmpm-9mq7)
through documentation checks. Treat Markdown input as untrusted in CI.

| Package                  | Disposition                                                                                                                                                                      |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| katex                    | 0.16.47 is the latest compatible patch. The fix requires 0.18.2.                                                                                                                 |
| micromark-extension-math | 3.1.0 requires KaTeX ^0.16.0. Track [upstream releases](https://github.com/micromark/micromark-extension-math/releases) for a compatible range.                                  |
| markdownlint             | Inherits the math extension constraint. Recheck the [parser dependencies](https://github.com/DavidAnson/markdownlint/blob/main/package.json) before upgrading.                   |
| markdownlint-cli2        | The current CLI brings in markdownlint. Track the [CLI releases](https://github.com/DavidAnson/markdownlint-cli2/releases) and retest its configuration when the parser changes. |

No lockfile change was available within those ranges. A forced downgrade
or an untested override could change lint behavior. Re-run the full audit,
production audit and static checks on Node 22, 24 and 26 after updating.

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
| #104  | The original documentation review merged separately. The plan and ADR have a follow-up for implementation details.                                                                            |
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
| #123  | Android 16 Setup and Settings inspected in dark mode at 200% font scale. TalkBack navigation remains open.                                                                                    |
| #124  | Shared queue and throttling tested. The LG measurement cannot isolate widget cost.                                                                                                            |
| #125  | An earlier Android 16 host run covered compact and wide layouts, launcher restart, reboot, offline data, hidden Monitor and QR recovery. See #184 for the design change.                      |
| #126  | Ordered list, refresh and row actions exercised in test hosts. Repeat on Samsung One UI.                                                                                                      |
| #127  | [LG and isolated results](mobile-e2e.md) plus journal check below. Repeat with uninterrupted service, direct observations and a no-widget control. Physical VPN and real suspend remain open. |
| #128  | R8, local signing, checksum and backup exclusions checked. Tag, production signing and GitHub Release remain pending.                                                                         |
| #129  | Implementation reviewed against ADR-0025. Final approval depends on #127 and #128.                                                                                                            |
| #137  | Local QR encoder, reference decoding and physical camera scan exercised.                                                                                                                      |
| #179  | Five locales warn about unencrypted access across all IPv4 interfaces.                                                                                                                        |
| #180  | Unreviewed Provider text and diagnostics use a fixed fallback in snapshots.                                                                                                                   |
| #181  | Shell owns order. Preferences reset selected records. Tests interleave revocation and pairing, including invalid slots. Keep the same boundary when revisiting #172.                          |
| #182  | Shared schema and GJS fixtures exercise accepted and rejected metadata and Monitor IDs.                                                                                                       |
| #183  | Forget clears widget associations. Store and host tests cover setup and reconfiguration.                                                                                                      |
| #184  | XML RemoteViews use per-row times and absolute resets. TalkBack and physical retesting remain open.                                                                                           |
| #185  | API 30 tests page through six rows and check each click against the requested Monitor ID. API 31 and 36 use the scrollable collection. Other launcher versions require physical coverage.     |
| #186  | Unit coverage includes Mobile helpers and QR. Knip follows the final entry points.                                                                                                            |
| #187  | Markdown inventory, command and link checks include the API and Android trees.                                                                                                                |
| #188  | Four development-only entries remain under upstream tracking above.                                                                                                                           |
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

### Deferred work

- [#168](https://github.com/FranciscoKnebel/gnome-provider-limits/issues/168) tracks mDNS discovery.
- [#171](https://github.com/FranciscoKnebel/gnome-provider-limits/issues/171) tracks live snapshot updates.
- [#172](https://github.com/FranciscoKnebel/gnome-provider-limits/issues/172) tracks the session D-Bus pairing handoff.
- [#169](https://github.com/FranciscoKnebel/gnome-provider-limits/issues/169) tracks multiple saved servers.
- [#173](https://github.com/FranciscoKnebel/gnome-provider-limits/issues/173) tracks TLS design.
