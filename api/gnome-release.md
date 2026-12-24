# GNOME extension release notes

## Release announcement

Provider Limits adds experimental remote monitoring in the **Mobile** tab.
Before enabling the server, turn off **Show on mobile** for any Monitor
you want to keep private. Then turn on **Enable Mobile server**.
Pair a phone by scanning a single-use QR that expires in 120 seconds.
You can revoke a device at any time. The phone reads
snapshots and cannot trigger a Provider Refresh or change Monitor settings.

The server is off by default and defaults to IPv4 loopback when enabled.
For a phone, choose **Local network** explicitly and use a trusted LAN or VPN.
The Remote API uses HTTP and never sends Provider credentials to the phone.
See the [Mobile setup guide](remote-monitoring.md).

## extensions.gnome.org review note

The extension creates an HTTP listener with GNOME's libsoup 3 only when the
user enables **Enable Mobile server** in preferences. The default scope is
`127.0.0.1`. The explicit **Local network** scope shares Monitor usage over
unencrypted HTTP on all IPv4 interfaces and displays a network exposure warning. The address selected in that mode
is used in the QR. It does not restrict the listener to that interface.
Access is intended for a trusted LAN or VPN. There is no relay, automatic port
forwarding, or TLS endpoint.

The QR is rendered locally using Cairo and contains a 120-second, single-use
Pairing Code. Pairing is the only POST and issues a device-specific bearer
token. The extension stores its SHA-256 digest and device metadata in
GSettings. Authenticated GET requests serve the extension's existing snapshots
for the Monitors shared in the **Mobile** tab. Disabling the extension or
Mobile server stops the listener and clears the transient pairing fields.

The ZIP ships the GSettings XML and compiled translation catalogs. Packaging
strictly compiles the archived schema for validation. On the supported GNOME
Shell versions, the installer compiles the schema from the XML when installing
the ZIP. The server and QR encoder use GNOME libraries and code shipped in the
extension. [GNOME schema installation documentation](https://gjs.guide/extensions/development/preferences.html#compiling-a-schema).

## Upgrade and downgrade

The first upgrade from a release without Mobile settings leaves the server
disabled and pairing fields and device list empty. Existing Monitor settings
are preserved. Existing Monitors that have no Mobile Visibility setting use
the schema default of true. Review **Show on mobile** before enabling the
server if only selected Monitors should be visible on the phone.

The older extension ignores the Mobile settings and has no listener, even if
the opt-in flag remains recorded on disk. Before downgrading, turn off
**Enable Mobile server** and use **Revoke all** if you want to remove the
pairings before a later upgrade. Version 0.4.5 reads its legacy per-Provider
preferences when reinstalled.

GNOME loads extension JavaScript once per Shell process. Restart GNOME Shell
or sign out and back in after changing the installed version. [GNOME extension reloading documentation](https://gjs.guide/extensions/development/debugging.html#reloading-extensions).

## Package validation

Installed and loaded the ZIP with `gnome-extensions install` on GNOME Shell
51.1 in an isolated headless profile. A fresh installation left the listener
off and the pairing fields and device list empty. After opt-in, a loopback
test client paired and fetched data, then fetched again after a Shell restart.
Revocation returned 401. Disabling and uninstalling stopped the listener and
cleared the pairing fields. In a separate test, a paired client retained access
after restarting both the Shell and the session D-Bus with the same profile.

In a separate isolated profile, upgrading from the published 0.4.5 ZIP
preserved the saved Codex display name, made the migrated Monitor visible to
Mobile, and left the listener disabled. Reinstalling 0.4.5 after opt-in loaded
with the legacy display name and no listener. Version 0.4.5 declares Shell
45 through 50, so the compatibility check was disabled only in that test
profile to exercise the old package on Shell 51.1.

On December 11, 2026, a separate GNOME Shell 51.1 profile loaded a package
built from tag `v0.5.0`, then the Mobile package, then the previous package
again. The disabled fixture Monitor retained its order, display name and
disabled state. On upgrade, Mobile Visibility defaulted to on, the listener
remained off with loopback selected, and the device list and pairing fields
were empty. The older version opened no listener even with the opt-in saved.

The GJS suite covers QR rendering and decoding. Physical phone pairing and
LAN and VPN validation are tracked in
[#127](https://github.com/FranciscoKnebel/gnome-provider-limits/issues/127).
See the [implementation review](mobile-review.md) for the scope of the
verified behavior and release evidence still pending.
