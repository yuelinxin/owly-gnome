# SPDX-License-Identifier: GPL-2.0-or-later
"""Run Owly in a GTK window so its interactive consent prompt stays intact."""

import gettext
import os
from pathlib import Path
import signal
import sys

import gi

gi.require_version("Gtk", "4.0")
gi.require_version("Vte", "3.91")
from gi.repository import Gio, GLib, Gtk, Vte

_ = gettext.translation(
    "owly-gnome", Path(__file__).parent / "locale", fallback=True
).gettext


class Transfer(Gtk.Application):
    def __init__(self, mode, interface, target):
        super().__init__(application_id="io.github.yuelinxin.OwlyTransfer",
                         flags=Gio.ApplicationFlags.NON_UNIQUE)
        self.mode = mode
        self.interface = interface
        self.target = target
        self.pid = None
        self.cancel = Gio.Cancellable()

    def do_activate(self):
        receiving = self.mode == "receive"
        self.window = Gtk.ApplicationWindow(
            application=self, title=_("Receive with Owly") if receiving else _("Send with Owly"),
            default_width=640, default_height=360)
        box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=12,
                      margin_top=16, margin_bottom=16, margin_start=16, margin_end=16)
        self.window.set_child(box)
        self.status = Gtk.Label(xalign=0, wrap=True, selectable=True)
        box.append(self.status)
        self.terminal = Vte.Terminal(hexpand=True, vexpand=True)
        self.terminal.connect("child-exited", self.on_exit)
        box.append(self.terminal)
        self.window.present()
        GLib.unix_signal_add(GLib.PRIORITY_DEFAULT, signal.SIGTERM, self.quit)
        if receiving:
            folder = Path(GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_DOWNLOAD)
                          or Path.home() / "Downloads")
            try:
                folder.mkdir(parents=True, exist_ok=True)
            except OSError as error:
                self.status.set_label(str(error))
                return
            self.status.set_label(_("Save to %s. Type y and press Enter to accept a request.") % folder)
            self.start(["receive", "--iface", self.interface, "--dir", str(folder)])
        else:
            self.status.set_label(_("Choose files to send."))
            dialog = Gtk.FileDialog(title=_("Choose files to send"))
            dialog.open_multiple(self.window, self.cancel, self.on_files)

    def on_files(self, dialog, result):
        try:
            files = dialog.open_multiple_finish(result)
        except GLib.Error as error:
            if error.matches(Gtk.DialogError.quark(), Gtk.DialogError.DISMISSED) or self.cancel.is_cancelled():
                self.quit()
            else:
                self.status.set_label(error.message)
            return
        paths = [item.get_path() for item in files]
        if not paths or not all(paths):
            self.status.set_label(_("Choose local files that Owly can read."))
            return
        self.status.set_label(_("Sending files. The recipient must accept the request."))
        self.start(["send", "--iface", self.interface, "--to", self.target, "--", *paths])

    def start(self, args):
        self.terminal.grab_focus()
        self.terminal.spawn_async(Vte.PtyFlags.DEFAULT, None, ["owly", *args], None,
                                  GLib.SpawnFlags.SEARCH_PATH, None, None, -1,
                                  self.cancel, self.on_spawn, None)

    def on_spawn(self, _terminal, pid, error, _data):
        if error:
            self.status.set_label(error.message)
        else:
            self.pid = pid

    def on_exit(self, _terminal, status):
        self.pid = None
        if os.waitstatus_to_exitcode(status) == 0:
            self.status.set_label(_("Delivered.") if self.mode == "send" else _("Receiver stopped."))
        else:
            self.status.set_label(_("Owly stopped. See the message below."))

    def do_shutdown(self):
        self.cancel.cancel()
        if self.pid:
            try:
                os.kill(self.pid, signal.SIGINT)
            except ProcessLookupError:
                pass
        Gtk.Application.do_shutdown(self)


if __name__ == "__main__":
    mode, interface, target = sys.argv[1:]
    sys.exit(Transfer(mode, interface, target).run([]))
