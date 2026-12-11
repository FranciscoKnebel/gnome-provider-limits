# Provider Limits Mobile implementation review

Reviewed the stacked implementation through `3288fa2` for
[#129](https://github.com/FranciscoKnebel/gnome-provider-limits/issues/129)
on December 8, 2026. The implementation and the release gates are tracked in
[#103](https://github.com/FranciscoKnebel/gnome-provider-limits/issues/103).

## ADR-0025 implementation checks

| Decision or check                    | Evidence                                                                                                                                                                                                                                                                                           |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Opt-in listener inside GNOME Shell   | `Soup.Server` uses the existing libsoup 3 runtime. The schema defaults to disabled and IPv4 loopback. The controller and packaged Shell checks cover explicit LAN bind, port conflicts, stopping on disable and restarting with the saved opt-in.                                                  |
| One integration settings surface     | The Mobile tab configures the listener, scope, port, QR, devices and Mobile Visibility. Android settings control local display and polling preferences and offer QR re-pairing.                                                                                                                    |
| QR-only exchange                     | The Mobile tab renders the QR locally with Cairo. Android scans and validates the QR before confirming the origin. The app exposes no URL or token entry.                                                                                                                                          |
| Pairing Code lifecycle               | The pairing tests cover exactly 32 random bytes, 120 seconds, one use, full-length digest comparison, and cleanup after use, expiration or disable. GSettings hands off code, expiry and address between preferences and Shell.                                                                    |
| Device authentication and revocation | The server issues one token per device and stores its SHA-256 digest with metadata. GJS settings and auth tests cover use, full-store 409, individual and bulk revocation, and 401 after revocation. The comparison scans the fixed-length hexadecimal digest.                                     |
| HTTP policy                          | The GJS server and auth suites cover method routing, Origin rejection, safe headers without CORS or cookies, the 4 KiB pairing body cap, and separate throttles for pairing and failed authentication. The server limits active connections to 32 and uses a five-second deadline.                 |
| Read-only snapshot                   | Only pairing is a POST. The five GET routes re-use existing Monitor data. The contract and GJS suite cover GET, ETag revalidation, and no Provider Refresh during snapshot reads. Hidden Monitors are omitted from list and usage and return 404 for detail.                                       |
| Data minimization and logs           | The serializer uses the Field Catalog, selected fields, normalized values and redacted text. The endpoints tests verify that private paths and raw Provider fields are omitted. The access-log probe verifies that credentials, cookies, headers, and query values stay out of request logs.       |
| Android storage                      | The Android Keystore test verifies ciphertext in DataStore. Cloud backup and device transfer exclude pairing state, the cached snapshot, and widget configuration. The locally signed, optimized APK contains those exclusions and its app resources contain no test fixtures or signing keystore. |
| LAN and VPN deployment               | The [E2E report](mobile-e2e.md) records loopback, isolated LAN and firewall behavior, and a kernel WireGuard tunnel. Android allows cleartext so it can reach the extension. The HTTP client targets the paired origin and disables redirects and proxies.                                         |
| App and widgets                      | The client keeps one pairing. Both widgets use the shared queue and cache, show the snapshot timestamp when stale, and route back to pairing after revocation. Android reads snapshots independently of the desktop's Provider Refresh schedule.                                                   |
| Install and review                   | The [extensions.gnome.org review note](gnome-release.md#extensionsgnomeorg-review-note) describes the packaged listener, no added runtime library, QR handoff, shutdown and schema compilation.                                                                                                    |

ADR-0025 describes the token as stored in Android Keystore. In the app,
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
  opened QR Setup and displayed the version. Pairing and widget updates with
  the optimized APK are still required.

## Accepted v1 risks

- HTTP on a trusted LAN exposes data and the credential to anyone who can
  observe that connection. Local network scope listens on IPv4 interfaces.
  A firewall and a trusted VPN provide the documented network boundary.
- The transient Pairing Code is visible to local processes with access to the
  user's GSettings during pairing. Abrupt Shell termination can delay
  cleanup, while the exchange still enforces expiry. A device keeps its
  encrypted credential until revoked, forgotten, or replaced.
- A listener in GNOME Shell consumes session resources. Concurrency, request
  lifetime, body size, and attempt limits bound the work. A failed bind leaves
  the server stopped with a status in the Mobile tab.
- The app and widgets can retain authorized cached readings while offline.
  Visibility changes and revocation take effect on their next successful
  contact with the desktop. The UI shows the cache timestamp.

## Release status and follow-ups

The implementation branches cover the contract, extension, app, widgets and
release workflow. The original plan and ADR are tracked separately in #104.
Physical E2E, 24-hour cadence and battery evidence in #127, signed pairing and
widget updates, and the actual GitHub Release in #128 remain open.

The repository issues are classified by implementation stage, release gate,
or follow-up. GitHub Projects inventory and status were unavailable because
the active credential lacks `read:project`. The epic remains open while the
physical and release gates are pending.

- [#168](https://github.com/FranciscoKnebel/gnome-provider-limits/issues/168) tracks mDNS discovery.
- [#171](https://github.com/FranciscoKnebel/gnome-provider-limits/issues/171) tracks live snapshot updates.
- [#172](https://github.com/FranciscoKnebel/gnome-provider-limits/issues/172) tracks the session D-Bus pairing handoff.
- [#169](https://github.com/FranciscoKnebel/gnome-provider-limits/issues/169) tracks multiple saved servers.
- [#173](https://github.com/FranciscoKnebel/gnome-provider-limits/issues/173) tracks TLS design.
