# Security and data flow

This page describes the current source. First-party destinations and local
credential handling do not establish permission to automate account access.
Review the [Provider terms and account restrictions](PROVIDER-TERMS.md)
before enabling Monitors. In particular, the Google Reader in releases
v0.4.0 through v0.5.0 could use Antigravity tokens directly. Keep it off
on those builds.

Provider Limits reuses logins already persisted by supported Providers. It sends
credentials only to the corresponding first-party endpoints on
`chatgpt.com`, `api.anthropic.com`, `opencode.ai`, `cli-chat-proxy.grok.com`,
and `api2.cursor.sh`. The Google Reader runs `agy usage --json`. The official
Antigravity CLI handles authentication, Google requests, and its own local state.
The Reader directs quota-probe logs to `/dev/null` and excludes subprocess output
from the extension's logs.
There is no separate extension account or third-party credential collection.
Credentials are read for each Refresh and are not persisted by the extension.
GSettings stores preferences and never stores Provider credentials.

Provider response prose, error payloads and derived stacks are excluded from
logging. Diagnostics contain a source-controlled operation label, an allowlisted
error type, and numeric HTTP status or subprocess exit code when available.

Local SQLite reads run in a separate Python subprocess. Before opening any
Provider file, the subprocess installs a Linux seccomp filter that denies
writable file opens and filesystem mutation. SQLite uses `mode=ro`, normal
locking and in-memory temporary storage. The extension never substitutes
`immutable=1` for an unreadable live database. Missing WAL sidecars, required
journal recovery, or an unavailable sandbox produce unavailable telemetry;
they do not authorize filesystem writes or stale main-file reads.

The sandbox currently supports x86_64 and aarch64 Linux. Other architectures or
kernels that cannot install the filter fail closed for SQLite reads. This does
not disable first-party API reads. HTTP destruction cancels active requests and
backoff; a destroyed Reader cannot initiate subsequent requests.

## Mobile Remote API

The Mobile server is off by default. Enabling it with the default **This
computer only** scope binds it to IPv4 loopback. Choose **Local network**
explicitly to listen on the desktop's IPv4 interfaces. The address selected for
the QR tells the phone where to connect. It does not restrict the listener to
that interface. Limit the port to trusted peers with the desktop firewall,
avoid internet port forwarding, and use WireGuard or Tailscale for access
outside a trusted LAN. The extension provides no TLS, relay, or automatic
port forwarding. Anyone able to observe the plaintext connection can see
credentials and usage data.

Pair by scanning the QR in the Mobile tab. Its code is generated locally from
32 random bytes, can be exchanged once, and expires after 120 seconds. The
code, expiry and selected address are stored briefly in GSettings so the
preferences and Shell processes can share them. The listener clears them
after pairing, expiry or disable. Pairing returns a per-device bearer token.
GSettings retains its SHA-256 digest and device metadata. Revoke a device in
the Mobile tab to reject its next request. Disabling the server stops
access and preserves the Device Store. **Forget server** on Android erases
the local pairing, cached snapshot and widget associations. Revoke the
device separately on the desktop to invalidate its Mobile Device Token.

The Android Client saves the token encrypted in DataStore with an AES-GCM key
held by Android Keystore. Pairing state, saved snapshots and widget
configuration are excluded from Android cloud backup and device transfer.
The app shows the destination before pairing, warns if the address is outside
its private ranges, and scopes requests to the paired origin with redirects
and proxies disabled.

Authenticated phones can read the existing snapshots for Monitors shared
with Mobile. Review Monitor display names before sharing them. Provider
text and diagnostics outside the reviewed values are replaced with
`<redacted>`. Phones cannot change settings or trigger a Refresh. Access logs
contain an allowlisted method, a route label, HTTP status and duration. They
omit request headers, query strings, bodies and Monitor IDs.

The listener allows up to 32 active connections and gives each request five
seconds, including time spent waiting for headers. Pairing accepts up to 4 KiB
of JSON and attempts are limited per remote address. The router accepts only
the documented route shapes and does not map requests to files. Libsoup
parses and normalizes the request URI before routing. Any resulting API
route still enforces its method and authentication policy.

See the [Mobile setup guide](api/remote-monitoring.md) for firewall rules,
VPN setup, pairing and revocation, and the [Remote API reference](api/README.md)
for response details. The [implementation review](api/mobile-review.md)
records the security checks and outstanding release evidence.
