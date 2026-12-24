Provider Limits for Android pairs with the GNOME extension through a QR code.
It displays Monitor snapshots and provides home-screen widgets.

Use a trusted LAN or restrict access to a VPN. In the extension's **Mobile**
tab, turn off **Show on mobile** for any Monitor you want to keep private.
Then turn on **Enable Mobile server** and set **Network scope** to **Local
network**. Select a desktop IPv4 address the phone can reach under **Pairing
address**, then generate the QR and scan it with the app. See the
[illustrated setup guide](https://github.com/FranciscoKnebel/gnome-provider-limits/blob/main/api/remote-monitoring.md#enable-the-server-and-check-the-address).

The app reads snapshots. Provider configuration and Refresh stay on the
desktop. Each paired device has a revocable credential stored with Android
Keystore protection.

Download the APK and its matching SHA-256 checksum from this release. Verify
the download before sideloading it. For an existing installation,
compare the signing certificate and version code before upgrading.
If the signing keys differ or the version code is lower, keep the existing
app and obtain a compatible build. Uninstalling erases pairing, cached
readings and widget associations.
