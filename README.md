# Owly AirDrop for GNOME

Control [Owly](https://github.com/t4t5/owly) from GNOME Quick Settings. The tile shows the radio state, and a top-bar indicator appears while the radio is on. You can hide the icon using **Show active icon in top bar** in Preferences.

## Install

Requires GNOME Shell 51, GJS, GTK 4.10 or newer, libadwaita 1.4 or newer, and the Owly CLI and `owlyd` service. For the backend version used by this extension, see the [Owly v0.5.0 release and packages](https://github.com/t4t5/owly/releases/tag/v0.5.0). If Owly is missing, open the Owly menu and choose **Owly installation guide…** for your distribution. After installation choose **Check installation again**. If only the daemon is unavailable, the menu shows **Owly service unavailable**. Building the extension bundle also uses `make`, `gnome-extensions` and `msgfmt`.

```sh
make install
```

Sign out and back in so GNOME Shell discovers the extension. Then run:

```sh
gnome-extensions enable owly@yuelinxin.github.io
```

### Build the pinned backend from source

The `vendor/owly` Git submodule pins the source for both `owly` and `owlyd`. From the root of a checkout, run the following to fetch the recorded commit and build both binaries using its Cargo lockfile:

```sh
git submodule update --init --recursive
(cd vendor/owly && cargo build --release --locked -p owly-cli -p owlyd)
```

For a fresh checkout, `git clone --recurse-submodules https://github.com/yuelinxin/owly-gnome.git` also fetches the pinned source. Follow the [upstream installation steps](https://github.com/t4t5/owly/blob/v0.5.0/README.md#install) from `vendor/owly` to install the binaries and system service. The extension ZIP contains the GNOME interface and uses the system-installed backend at runtime. System package updates are managed by your distribution.

## Share files

1. Open the top-right system menu and click **Owly** to start the radio. Exclusive-mode adapters can temporarily disconnect Wi-Fi. Click again when finished to return the adapter to normal use.
2. **Send** — Set the Apple device to **Everyone for 10 Minutes**. In the arrow menu beside Owly, select **Find devices to send to**. After discovery, reopen the menu, select the receiver and choose one or more local files. The transfer window shows progress and the result.
3. **Receive** — Select **Receive files…**. Leave the window open. Review the sender, file names and sizes, then click **Accept** or **Decline** before the request expires. Received files go to your XDG Downloads folder by default. Close the window to stop receiving.

If the radio is already on in another session, the menu can use it to transfer files. The original session controls when it shuts down. Turning off the radio or disabling the extension closes its transfer windows. The tile follows owlyd’s system D-Bus properties, and uses `owly radio up` to preserve the backend’s Wi-Fi restoration behavior.

## Preferences

Open the gear beside Owly AirDrop in GNOME Extensions, or choose **Preferences…** in the Owly menu. Turn on **Standalone top-bar menu** under **Appearance** to move the Owly controls from Quick Settings to a dedicated owl icon. Click it to toggle the radio, receive files, find nearby devices or open preferences. The icon stays available while the radio is off. Switching back restores the Quick Settings tile and your previous active-icon preference. The receive folder applies the next time you open the receiver. Use the undo button beside a custom folder to return to Downloads.

Under **Auto-accept files**, enter the exact name shown on an incoming AirDrop request and click **+**. Remove a name with **−**. Changes apply to subsequent requests while the receiver is open. Every device reporting a listed name can send files automatically. Owly 0.5 exposes a self-reported name, so this list cannot verify a physical device. The list starts empty and link requests always require a response.

## License

GPL-2.0-or-later.
