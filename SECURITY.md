# Security and data flow

This page describes the current source. Review the
[Provider terms and account restrictions](PROVIDER-TERMS.md) and
[setup guide](README.md#provider-dependencies) before enabling Monitors.
Earlier releases use different authentication paths.

- The official Codex and Antigravity CLIs manage their own credentials and
  network requests. Use trusted, unmodified executables. Codex App Server
  communicates over standard input and output. The Google Reader directs
  quota logs to `/dev/null`. The extension excludes CLI output from logs.
- The OpenCode Go Reader sends the explicitly supplied
  `PROVIDER_LIMITS_GO_API_KEY` only to `https://opencode.ai/inference/go/v1/usage`.
  Redirects and automatic retries are disabled. The extension keeps the key
  out of GSettings, quota caches and the environment passed to Provider CLIs.
  The GNOME session environment is outside the extension's control.
- The optional [local helper](src/provider-usage.py) projects Claude Code status
  line data onto two quota windows or records manual Grok and Cursor percentages.
  It replaces each file atomically with mode 0600. Use a private directory
  owned by your account. The [local Reader](src/readers/localUsage.ts) accepts
  at most 8 KiB, checks the Provider and recording time, and rejects expired
  readings. Local data is user-supplied and cannot verify account identity.
  Delete the files to remove readings. Disable the status line command to
  stop new Claude files.
- Readers ignore legacy authentication paths. They never access the keyring,
  browser cookies, CLI login files or the OpenCode credential table.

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

## Grok and Cursor collector

[Automatic collection](USAGE-SOURCES.md#automatic-collection) is opt-in per
Monitor and Usage source. For the SDK and Enterprise API, Preferences sends
the configuration on standard input to
[systemd-creds](https://www.freedesktop.org/software/systemd/man/latest/systemd-creds.html)
with user-scoped encryption. Preferences stores the encrypted output in a
mode 0600 file under `$XDG_CONFIG_HOME/gnome-provider-limits/collectors`
(default `~/.config/gnome-provider-limits/collectors`). GSettings stores a
random identifier for that setup or the local file path for CSV / JSON import.
It never stores the key, agent ID, project path or member email.

GNOME Shell launches a [transient user service](https://www.freedesktop.org/software/systemd/man/latest/systemd-run.html)
with [LoadCredentialEncrypted](https://www.freedesktop.org/software/systemd/man/latest/systemd.exec.html#LoadCredentialEncrypted=).
The collector reads the service credential for each request. Shell receives
numeric usage, Provider, source and recording time over a pipe. Failed
Admin API calls can send the fixed codes 401, 403 or 429 on that pipe.
No response text or service error output is displayed. Closing the
pipe ends collection. File import runs the local helper directly and needs
no service or credentials. Automatic readings stay in memory.

Protect the user account and host. Other software running as the same user
may be able to decrypt user credentials. To rotate a key, replace the setup
and revoke the old key with the Provider. Remove saved setups before uninstalling.
Account backups may retain encrypted files.

SDK mode runs the selected Node.js executable and loads the SDK from the
chosen project. Both must be trusted with the key. The collector passes
the agent ID and key to Node through standard input. Enterprise mode sends
the API key and member email over HTTPS to `api.cursor.com/teams/spend`.
The collector rejects redirects and ambiguous matches and stops on API
failure. Protect the original export and check Mobile Visibility before
sharing token counts or spending.

A collector launched separately uses the environment variables listed in
[the setup guide](USAGE-SOURCES.md#starting-the-collector-yourself) and
publishes a mode 0600 local reading. Disabling a Monitor leaves that process
running. Stop it separately and keep its environment out of GNOME Shell.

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
