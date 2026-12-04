# SPDX-License-Identifier: GPL-2.0-or-later
"""Register the transfer window with GNOME Shell's desktop application tracker."""

from pathlib import Path

from gi.repository import Gio, GLib

APP_ID = "io.github.yuelinxin.OwlyTransfer"
ROOT = Path(__file__).resolve().parent
ICON = ROOT / "icons" / "owly-symbolic.svg"


def register():
    # Desktop Exec has its own quoting rules. KeyFile handles the second
    # (key-file) layer of escaping when serializing the resulting string.
    helper = str(ROOT / "transfer.py").replace("%", "%%")
    for char in ('\\', '"', '$', '`'):
        helper = helper.replace(char, '\\' + char)
    entry = GLib.KeyFile()
    for key, value in {
        "Type": "Application",
        "Name": "Owly",
        "Exec": f'python3 "{helper}" receive awdl0',
        "Icon": str(ICON),
        "StartupWMClass": APP_ID,
    }.items():
        entry.set_string("Desktop Entry", key, value)
    entry.set_boolean("Desktop Entry", "NoDisplay", True)
    content, _length = entry.to_data()
    directory = Path(GLib.get_user_data_dir()) / "applications"
    directory.mkdir(parents=True, exist_ok=True)
    path = directory / (APP_ID + ".desktop")
    if not path.exists() or path.read_text() != content:
        Gio.File.new_for_path(str(path)).replace_contents(
            content.encode(), None, False, Gio.FileCreateFlags.REPLACE_DESTINATION, None)


if __name__ == "__main__":
    register()
