# Mobile remote monitoring

Provider Limits can share the latest usage snapshot from GNOME with an Android
phone and its home-screen widgets. You choose which Monitors to share. The Remote
API excludes Provider credentials and raw Provider responses. The phone reads
results from the desktop's existing Refresh cycle. It cannot configure
Monitors or start a Provider Refresh.

## Enable the server and check the address

1. Enable Provider Limits in GNOME Extensions and open its preferences. You can
   also open preferences from a terminal:

   ```sh
   gnome-extensions prefs gnome-provider-limits@franciscoknebel.com
   ```

2. Open **Mobile**. The server is off by default. Before turning it on,
   review the names under **Monitors shared with all paired devices**.
   Turn off **Show on mobile** for every Monitor you want to keep private.
   By default, every paired device can see all Monitors. The Android Client
   can save its first snapshot as soon as you pair.
3. Turn on **Enable Mobile server**. Leave **Network scope** on
   **This computer only** for local testing, or choose **Local network**
   to connect a phone. Local network mode uses unencrypted HTTP on all IPv4
   interfaces. Use a trusted LAN or [restrict access to a VPN](#firewall-and-vpn).
4. Keep **Port** at TCP 47821 or choose a free port. In **Local network** mode,
   choose the desktop IPv4 address your phone can reach under **Pairing address**.
   For Wi-Fi or Ethernet, select the address on the phone's network. Compare the
   choices with the IPv4 addresses shown by `ip -4 -br addr` on the desktop.
   For a VPN, choose the desktop's VPN address.
5. Confirm that **Server status** shows the listener address and port. On the
   desktop, you can test the default loopback address:

   ```sh
   curl --noproxy '*' --fail --silent --show-error --max-time 5 http://127.0.0.1:47821/api/v1/health
   ```

   A reachable listener returns HTTP 200 and `{"apiVersion":1,"status":"ok"}`.
   In **Local network** mode, repeat the check from another device on the same
   network that can run curl. Replace `127.0.0.1:47821` with the address shown
   in **Server status**. This check needs no pairing.

![Mobile preferences showing the pairing address and per-Monitor sharing switches](../pages/assets/images/mobile-preferences.png)

## Pair a phone

Keep the phone connected to the trusted LAN or VPN. In the desktop's **Mobile**
tab, select **Generate pairing QR**. Open the pairing scanner in Provider Limits
for Android and point it at the QR. The app accepts pairing only through its
scanner. The code is valid for 120 seconds and can be exchanged once. Each device
receives its own token so you can revoke it individually. Generate a fresh QR
for each phone. Use **Cancel** if you change your mind or **Regenerate** if you
need a new code.

![The unpaired Android Setup screen with the Scan QR code button](../pages/assets/images/mobile-android-setup.png)

Check the desktop name and address on the confirmation screen before you
select **Pair device**. Cancel if the address differs from the one you expect.

Under **Paired devices**, verify that the phone appears. The list shows device
metadata and last use. Select **Revoke** next to a device or **Revoke all** to
clear the list. A revoked device is refused on its next request and needs a new
QR to reconnect.

Check that the phone lists only the Monitors you chose. If you turn off
**Show on mobile** later, the server omits that Monitor from subsequent
snapshots and its detail endpoint returns 404. An offline phone can still
hold an older snapshot until it reconnects.

## Add a home-screen widget

After pairing, open your launcher’s widget picker and find **Provider Limits**.
Add **Monitor widget** for one Monitor or **Monitor list widget** for two to
six. Choose the Monitors, theme and reset-time visibility, then save. The
widget opens the corresponding Monitor detail on tap. On Android 8 through
11, tap **Next** to cycle through the selected rows. On Android 12 and later,
scroll to reach additional rows.

While the widget loads, setup distinguishes an offline phone from an empty
list. You can select saved Monitors while offline. Check the snapshot time
before saving your selection. If a widget reports that the snapshot is too
large, turn off **Show on mobile** for some Monitors and refresh the app.

Each Monitor shows its own last update in phone time. A warning symbol flags
saved or offline readings. If a stale reading has no timestamp, the widget
labels the snapshot time separately. A stale row can belong to a recently
fetched snapshot. The list footer shows when the phone fetched that snapshot.
If enabled, the reset time is a clock time. A widget shows **Reset due** on
the first render at or after that time if the desktop still reports that
reset. Open the detail screen for a live countdown.

The list widget’s **Update** button re-fetches the desktop snapshot, at most
once every 30 seconds. Widgets check connectivity when they redraw.
After a connection drops, the previous status may remain visible until
the next update. Tap **Update** on the list to check both widgets.
When the desktop is unavailable, a widget can show saved data with a
stale timestamp. **Pair again** opens QR setup after
revocation.

## Firewall and VPN

In **Local network** mode the listener binds to all IPv4 interfaces and shares
Monitor usage over unencrypted HTTP. The pairing address only sets the QR
URL. Use a trusted LAN or restrict access to a VPN. Use the desktop firewall to
allow the selected TCP port only from trusted phones or their trusted subnet.
The commands below use an example phone address of `192.168.1.42` and the
default port. Substitute the actual source address and port.

On a desktop using ufw:

```sh
sudo ufw allow proto tcp from 192.168.1.42 to any port 47821
```

On a desktop using firewalld, get the active zone and choose the one receiving
traffic from the phone. In this example the zone is `home`. The first rule
applies immediately and the second retains it across firewall reloads.

```sh
sudo firewall-cmd --get-active-zones
rule='rule family="ipv4" source address="192.168.1.42" port port="47821" protocol="tcp" accept'
sudo firewall-cmd --zone=home --add-rich-rule="$rule"
sudo firewall-cmd --permanent --zone=home --add-rich-rule="$rule"
```

[Ubuntu firewall reference](https://documentation.ubuntu.com/security/security-features/network/firewall/)
and [firewalld rich rule reference](https://firewalld.org/documentation/man-pages/firewalld.richlanguage.html).

The extension uses plaintext HTTP. Outside a trusted LAN, join the phone and
desktop to the same WireGuard or Tailscale network, allow the port from the
phone's VPN address, and select the desktop's VPN IPv4 address before generating
the QR. Keep the listener off the public internet and leave router port
forwarding disabled. [WireGuard setup](https://www.wireguard.com/quickstart/)
and [Tailscale device addresses](https://tailscale.com/docs/how-to/connect-to-devices).

## Troubleshooting

| Symptom                                         | What to check                                                                                                                                                       |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **This port is already in use**                 | Pick a different **Port**, verify **Server status**, and generate a QR with the new address and port. A phone paired to the old URL needs to pair again.            |
| The phone cannot reach the address              | Check **Pairing address** against the desktop's Wi-Fi, Ethernet, or VPN address. Verify that **Local network** is selected and the firewall allows the chosen port. |
| The phone is on a guest network or another VLAN | Move both devices to a trusted network with peer-to-peer connectivity or connect both to the same VPN. Client isolation on guest Wi-Fi can block the connection.    |
| **Server status** is **Stopped**                | Enable Provider Limits in GNOME Extensions and turn on **Enable Mobile server** in **Mobile**.                                                                      |
| The desktop is asleep                           | Wake the desktop and let the phone reconnect. The server runs in the GNOME Shell session.                                                                           |
| The QR expired or was already used              | Generate a fresh QR and scan it within 120 seconds.                                                                                                                 |
| The phone was revoked                           | Confirm the device is gone from **Paired devices**, then generate and scan a fresh QR.                                                                              |
| Usage is stale                                  | Check the phone's connection and the Monitor's last update on the desktop. The app can fetch the current snapshot, and only the desktop runs the Provider Refresh.  |

The [end-to-end validation report](mobile-e2e.md) records the isolated LAN,
firewall, and WireGuard outcomes and the physical device cases still open.
The [implementation review](mobile-review.md) lists the release checks and
follow-up work.

## Turn off mobile access

Turn off **Enable Mobile server** to stop listening and cancel the pending QR.
Paired devices remain on record so they can reconnect if you enable the server
again. To also remove their access, select **Revoke all** and confirm. Remove
any firewall rule for the Mobile port if you no longer need it.

See the [Remote API reference](README.md) for endpoints and the
[security notes](../SECURITY.md#mobile-remote-api) for the network and
credential model.
