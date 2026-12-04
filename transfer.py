# SPDX-License-Identifier: GPL-2.0-or-later
"""Native GTK windows for Owly file and link transfers."""

import gettext
from pathlib import Path
import signal
import sys

import gi

gi.require_version("Adw", "1")
gi.require_version("Gtk", "4.0")
from gi.repository import Adw, Gdk, Gio, GLib, Gtk

from desktop import APP_ID, ICON
from owly_output import FILE, OFFER, PROGRESS, PROMPT, TARGET, URL, Records, display_name

_ = gettext.translation("owly-gnome", Path(__file__).parent / "locale", fallback=True).gettext


def receiver_settings():
    schemas = Path(__file__).resolve().parent / "schemas"
    if not (schemas / "gschemas.compiled").exists():
        return None
    source = Gio.SettingsSchemaSource.new_from_directory(
        str(schemas), Gio.SettingsSchemaSource.get_default(), False)
    schema = source.lookup("org.gnome.shell.extensions.owly", False)
    return Gio.Settings.new_full(schema, None, None)


def receive_folder(settings):
    default = Path(GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_DOWNLOAD)
                   or Path.home() / "Downloads")
    folder = Path(settings.get_string("receive-folder")) if settings else default
    return folder if folder.is_absolute() else default


class Transfer(Adw.Application):
    def __init__(self, mode, interface, target="", target_name=None):
        super().__init__(application_id=APP_ID,
                         flags=Gio.ApplicationFlags.NON_UNIQUE)
        self.receiving = mode == "receive"
        self.interface = interface
        self.target = target
        self.target_name = target_name or target
        self.settings = receiver_settings() if self.receiving else None
        self.folder = receive_folder(self.settings) if self.receiving else None
        self.auto_reply = 0
        self.cancel = Gio.Cancellable()
        self.proc = None
        self.offer = None
        self.respond_by = 0
        self.timer = 0
        self.last_error = ""
        self.outcome = None

    def do_startup(self):
        Adw.Application.do_startup(self)
        Gtk.IconTheme.get_for_display(Gdk.Display.get_default()).add_search_path(str(ICON.parent))
        Gtk.Window.set_default_icon_name(ICON.stem)

    def do_activate(self):
        window_title = _("Receive with Owly") if self.receiving else _("Send with Owly")
        self.window = Adw.ApplicationWindow(application=self, title=window_title,
                                            default_width=450, default_height=340)
        layout = Adw.ToolbarView()
        header = Adw.HeaderBar()
        header.set_title_widget(Adw.WindowTitle(title=window_title))
        layout.add_top_bar(header)
        self.window.set_content(layout)

        body = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=10,
                       margin_top=16, margin_bottom=20, margin_start=24, margin_end=24)
        layout.set_content(body)
        self.icon = Gtk.Image(pixel_size=42, css_classes=["accent"])
        self.title = Gtk.Label(wrap=True, justify=Gtk.Justification.CENTER, css_classes=["title-2"])
        self.detail = Gtk.Label(wrap=True, justify=Gtk.Justification.CENTER, css_classes=["dim-label"])
        for widget in (self.icon, self.title, self.detail):
            body.append(widget)
        self.items = Gtk.ListBox(selection_mode=Gtk.SelectionMode.NONE, css_classes=["boxed-list"])
        self.scroll = Gtk.ScrolledWindow(propagate_natural_height=True, max_content_height=180,
                                         hscrollbar_policy=Gtk.PolicyType.NEVER, visible=False)
        self.scroll.set_child(self.items)
        body.append(self.scroll)
        self.progress = Gtk.ProgressBar(visible=False, show_text=True)
        body.append(self.progress)
        body.append(Gtk.Box(vexpand=True))

        self.actions = Gtk.Box(spacing=12, homogeneous=True, visible=False)
        for label, accept in [(_("Decline"), False), (_("Accept"), True)]:
            button = Gtk.Button(label=label, css_classes=["pill", "suggested-action"] if accept else ["pill"])
            button.connect("clicked", lambda _btn, choice=accept: self.answer(choice))
            self.actions.append(button)
        body.append(self.actions)
        if self.receiving:
            folder_button = Gtk.Button(label=_("Open folder"),
                                       halign=Gtk.Align.CENTER, css_classes=["flat"])
            folder_button.set_tooltip_text(str(self.folder))
            folder_button.connect("clicked", self.open_folder)
            body.append(folder_button)

        self.window.present()
        GLib.unix_signal_add(GLib.PRIORITY_DEFAULT, signal.SIGTERM, self.quit)
        if self.receiving:
            try:
                self.folder.mkdir(parents=True, exist_ok=True)
            except OSError as error:
                self.show_state("dialog-error-symbolic", _("Cannot open receive folder"), str(error))
                return
            self.show_state("network-receive-symbolic", _("Starting receiver…"))
            self.start(["receive", "--iface", self.interface, "--dir", str(self.folder)])
        else:
            self.show_state("document-send-symbolic", _("Choose files"), self.target_name)
            dialog = Gtk.FileDialog(title=_("Choose files to send"))
            dialog.open_multiple(self.window, self.cancel, self.on_files)

    def show_state(self, icon, title, detail=""):
        self.icon.set_from_icon_name(icon)
        self.title.set_label(title)
        self.detail.set_label(detail)
        self.detail.set_visible(bool(detail))
        self.progress.set_visible(False)

    def clear_items(self):
        while row := self.items.get_first_child():
            self.items.remove(row)
        self.scroll.set_visible(False)

    def add_item(self, name, subtitle="", icon="text-x-generic-symbolic"):
        row = Adw.ActionRow(title=name, subtitle=subtitle, use_markup=False,
                            title_lines=2, subtitle_lines=2)
        row.add_prefix(Gtk.Image.new_from_icon_name(icon))
        self.items.append(row)
        self.scroll.set_visible(True)

    def open_folder(self, _button):
        launcher = Gtk.FileLauncher(file=Gio.File.new_for_path(str(self.folder)))
        launcher.launch(self.window, self.cancel, self.folder_opened)

    def folder_opened(self, launcher, result):
        try:
            launcher.launch_finish(result)
        except GLib.Error as error:
            if not self.cancel.is_cancelled():
                self.detail.set_label(error.message)
                self.detail.set_visible(True)

    def on_files(self, dialog, result):
        try:
            files = dialog.open_multiple_finish(result)
        except GLib.Error as error:
            if error.matches(Gtk.DialogError.quark(), Gtk.DialogError.DISMISSED) or self.cancel.is_cancelled():
                self.quit()
            else:
                self.show_state("dialog-error-symbolic", _("Cannot select files"), error.message)
            return
        paths = [item.get_path() for item in files]
        if not paths or not all(paths):
            self.show_state("dialog-error-symbolic", _("Choose local files that Owly can read."))
            return
        for path in paths:
            self.add_item(Path(path).name)
        self.show_state("edit-find-symbolic", _("Finding receiver…"), self.target_name)
        self.start(["send", "--iface", self.interface, "--to", self.target, "--", *paths])

    def start(self, args):
        try:
            flags = Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE
            if self.receiving:
                flags |= Gio.SubprocessFlags.STDIN_PIPE
            self.proc = Gio.Subprocess.new(["owly", *args], flags)
        except GLib.Error as error:
            self.show_state("dialog-error-symbolic", _("Could not start Owly"), error.message)
            return
        self.open_streams = 2
        for stream, stderr in [(self.proc.get_stdout_pipe(), False), (self.proc.get_stderr_pipe(), True)]:
            stream.read_bytes_async(8192, GLib.PRIORITY_DEFAULT, self.cancel,
                                    self.on_bytes, Records(stderr=stderr))

    def on_bytes(self, stream, result, records):
        try:
            data = stream.read_bytes_finish(result).get_data()
            if data:
                for line in records.feed(data):
                    if line:
                        self.handle(line, records.stderr)
                stream.read_bytes_async(8192, GLib.PRIORITY_DEFAULT, self.cancel, self.on_bytes, records)
                return
        except (GLib.Error, ValueError) as error:
            if self.cancel.is_cancelled():
                return
            self.last_error = str(error)
            self.clear_offer()
            self.proc.force_exit()
        self.open_streams -= 1
        if self.open_streams == 0:
            self.proc.wait_async(self.cancel, self.on_exit)

    def handle(self, line, stderr):
        if not self.receiving:
            self.send_event(line, stderr)
        elif stderr:
            self.receive_event(line)
        elif line.startswith(str(self.folder).rstrip("/") + "/") or line.startswith('"'):
            if self.offer is None and not self.actions.get_visible():
                self.show_state("object-select-symbolic", _("Received"), _("Ready for another request."))
                if line.startswith('"'):
                    self.detail.set_label(display_name(line[1:-1]))
                    self.detail.set_selectable(True)
                else:
                    self.detail.set_label(_("Saved to %s") % self.folder)

    def receive_event(self, line):
        if line.startswith("owly: "):
            self.last_error = line[6:]
        if line.startswith("receiving as "):
            self.show_state("network-receive-symbolic", _("Ready to receive"),
                            _("Choose this computer in AirDrop on the sending device."))
        elif (match := OFFER.fullmatch(line)) and self.offer is None:
            self.clear_offer()
            self.offer = []
            self.offer_invalid = False
            self.sender = display_name(match[1])
            self.raw_sender = match[1]
            self.offer_started = GLib.get_monotonic_time()
            self.clear_items()
            self.detail.set_selectable(False)
            self.show_state("network-receive-symbolic", _("Incoming AirDrop"), self.sender)
        elif line == PROMPT.decode():
            if self.offer:
                for name, info, is_file in self.offer:
                    self.add_item(name, info, "text-x-generic-symbolic" if is_file else "insert-link-symbolic")
                self.show_state("network-receive-symbolic", _("%s wants to share") % self.sender)
                # Owly expires its stdin prompt at 15 seconds. Stop accepting earlier.
                self.respond_by = GLib.get_monotonic_time() + 12 * GLib.USEC_PER_SEC
                files_only = all(is_file for _name, _info, is_file in self.offer)
                if files_only and self.name_allowed():
                    # Process any queued withdrawal, timeout or newer request first.
                    self.auto_reply = GLib.idle_add(self.auto_accept)
                else:
                    self.window.present()
                self.actions.set_visible(True)
                self.timer = GLib.timeout_add_seconds(1, self.tick)
                self.tick()
            self.offer = None
        elif self.offer is not None:
            if self.offer_invalid:
                return
            if match := FILE.fullmatch(line):
                size = GLib.format_size(int(match[3])) if match[3] else match[2]
                self.offer.append((display_name(match[1]), size, True))
            elif match := URL.fullmatch(line):
                self.offer.append((display_name(match[1]), _("Link"), False))
            else:
                self.offer.clear()
                self.offer_invalid = True
                self.show_state("dialog-warning-symbolic", _("Could not read this request"))
        elif line in ("timed out", "the request was withdrawn"):
            self.clear_offer()
            self.show_state("appointment-soon-symbolic", _("Request expired"), _("Ready for another request."))
        elif line.startswith("transfer failed: "):
            self.clear_offer()
            self.show_state("dialog-error-symbolic", _("Transfer failed"), line.removeprefix("transfer failed: "))

    def name_allowed(self):
        if not self.settings:
            return False
        # The backend prints Rust debug strings. Compare the original token so
        # escaped controls never collide with a literal user-entered name.
        return any(name.strip() and self.raw_sender == name.replace("\\", "\\\\").replace('"', '\\"')
                   for name in self.settings.get_strv("auto-accept-names"))

    def auto_accept(self):
        self.auto_reply = 0
        if (self.respond_by and self.name_allowed()
                and GLib.get_monotonic_time() - self.offer_started < 10 * GLib.USEC_PER_SEC):
            self.answer(True)
        return GLib.SOURCE_REMOVE

    def tick(self):
        remaining = self.respond_by - GLib.get_monotonic_time()
        if remaining <= 0:
            self.timer = 0
            self.clear_offer()
            self.show_state("appointment-soon-symbolic", _("Request expired"), _("Ready for another request."))
            return GLib.SOURCE_REMOVE
        seconds = (remaining + GLib.USEC_PER_SEC - 1) // GLib.USEC_PER_SEC
        self.detail.set_label(_("Respond within %s s") % seconds)
        self.detail.set_visible(True)
        return GLib.SOURCE_CONTINUE

    def clear_offer(self):
        self.offer = None
        self.respond_by = 0
        if self.auto_reply:
            GLib.source_remove(self.auto_reply)
            self.auto_reply = 0
        self.actions.set_visible(False)
        if self.timer:
            GLib.source_remove(self.timer)
            self.timer = 0

    def answer(self, accepted):
        if not self.respond_by or GLib.get_monotonic_time() >= self.respond_by:
            return
        self.clear_offer()
        try:
            self.proc.get_stdin_pipe().write_all(b"y\n" if accepted else b"n\n", self.cancel)
        except GLib.Error as error:
            self.show_state("dialog-error-symbolic", _("Could not answer request"), error.message)
            return
        if accepted:
            self.show_state("folder-download-symbolic", _("Receiving…"), self.sender)
        else:
            self.show_state("network-receive-symbolic", _("Request declined"), _("Ready for another request."))

    def send_event(self, line, stderr):
        if stderr:
            if match := TARGET.fullmatch(line):
                self.target_name = display_name(match[1])
                self.show_state("appointment-soon-symbolic", _("Waiting for acceptance"), self.target_name)
            elif line == "accepted":
                self.show_state("document-send-symbolic", _("Sending…"), self.target_name)
            elif match := PROGRESS.fullmatch(line):
                sent, total = map(int, match.groups())
                self.progress.set_fraction(min(1, sent / total) if total else 0)
                self.progress.set_text(_("%(sent)s of %(total)s") %
                                       {"sent": GLib.format_size(sent), "total": GLib.format_size(total)})
                self.progress.set_visible(True)
            elif line.startswith("owly: "):
                self.last_error = line[6:]
        elif line in ("delivered", "declined"):
            self.outcome = line
        elif line.startswith("failed: "):
            self.last_error = line[8:]

    def on_exit(self, proc, result):
        try:
            proc.wait_finish(result)
        except GLib.Error:
            return
        self.clear_offer()
        self.proc = None
        if self.receiving and proc.get_successful():
            self.show_state("network-offline-symbolic", _("Receiver stopped"))
        elif not self.receiving and proc.get_successful() and self.outcome == "delivered":
            self.show_state("object-select-symbolic", _("Delivered"), self.target_name)
        elif self.outcome == "declined":
            self.show_state("dialog-information-symbolic", _("Recipient declined"), self.target_name)
        else:
            self.show_state("dialog-error-symbolic", _("Transfer failed"), self.last_error or _("Check the Owly radio and try again."))

    def do_shutdown(self):
        self.cancel.cancel()
        self.clear_offer()
        if self.proc:
            if self.receiving:
                self.proc.get_stdin_pipe().close(None)
            self.proc.send_signal(signal.SIGINT)
        Adw.Application.do_shutdown(self)


if __name__ == "__main__":
    if not Gtk.init_check() or Gdk.Display.get_default() is None:
        sys.exit(1)
    GLib.set_prgname(APP_ID)
    GLib.set_application_name("Owly")
    sys.exit(Transfer(*sys.argv[1:]).run([]))
