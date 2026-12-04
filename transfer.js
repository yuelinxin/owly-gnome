#!@GJS@ -m
// SPDX-License-Identifier: GPL-2.0-or-later
import Adw from 'gi://Adw?version=1';
import Gdk from 'gi://Gdk?version=4.0';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GLibUnix from 'gi://GLibUnix';
import Gtk from 'gi://Gtk?version=4.0';
import Gettext from 'gettext';
import System from 'system';

import {allowedSender, displayName, FILE, OFFER, PROMPT, Records, TARGET, URL_ITEM} from './owlyOutput.js';

const ROOT = Gio.File.new_for_uri(import.meta.url).get_parent();
const APP_ID = 'io.github.yuelinxin.OwlyTransfer';
const DOMAIN = 'owly-gnome';
const _ = text => Gettext.dgettext(DOMAIN, text);
const priority = GLib.PRIORITY_DEFAULT;

function registerDesktop() {
    // Shell matches Wayland windows to desktop IDs, including after a ZIP install.
    const entry = new GLib.KeyFile();
    const helper = ROOT.get_child('transfer.js').get_path().replaceAll('%', '%%')
        .replace(/["`$\\]/gu, '\\$&');
    for (const [key, value] of Object.entries({
        Type: 'Application', Name: 'Owly', Exec: `gjs -m "${helper}" receive awdl0`,
        Icon: ROOT.resolve_relative_path('icons/owly-symbolic.svg').get_path(),
        StartupWMClass: APP_ID,
    }))
        entry.set_string('Desktop Entry', key, value);
    entry.set_boolean('Desktop Entry', 'NoDisplay', true);
    const directory = GLib.build_filenamev([GLib.get_user_data_dir(), 'applications']);
    GLib.mkdir_with_parents(directory, 0o755);
    const file = Gio.File.new_for_path(GLib.build_filenamev([directory, APP_ID + '.desktop']));
    const [content] = entry.to_data();
    if (!file.query_exists(null) || new TextDecoder().decode(file.load_contents(null)[1]) !== content)
        file.replace_contents(content, null, false, Gio.FileCreateFlags.REPLACE_DESTINATION, null);
}

export class Transfer {
    constructor(app, mode, iface, target, targetName) {
        this.app = app;
        this.receiving = mode === 'receive';
        this.iface = iface;
        this.target = target;
        this.targetName = targetName || target;
        this.cancel = new Gio.Cancellable();
        this.offer = null;
        this.deadline = this.timer = this.autoReply = 0;
        if (this.receiving) {
            const schemas = ROOT.get_child('schemas');
            if (schemas.get_child('gschemas.compiled').query_exists(null)) {
                const source = Gio.SettingsSchemaSource.new_from_directory(schemas.get_path(),
                    Gio.SettingsSchemaSource.get_default(), false);
                const schema = source.lookup('org.gnome.shell.extensions.owly', false);
                if (schema)
                    this.settings = new Gio.Settings({settings_schema: schema});
            }
            const custom = this.settings?.get_string('receive-folder');
            this.folder = custom && GLib.path_is_absolute(custom) ? custom :
                GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_DOWNLOAD) ||
                GLib.build_filenamev([GLib.get_home_dir(), 'Downloads']);
            this.folder = GLib.canonicalize_filename(this.folder, null);
        }
    }

    open() {
        const title = this.receiving ? _('Receive with Owly') : _('Send with Owly');
        this.window = new Adw.ApplicationWindow({application: this.app, title,
            default_width: 450, default_height: 340});
        const layout = new Adw.ToolbarView();
        layout.add_top_bar(new Adw.HeaderBar({title_widget: new Adw.WindowTitle({title})}));
        this.window.content = layout;
        const body = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 10,
            margin_top: 16, margin_bottom: 20, margin_start: 24, margin_end: 24});
        layout.content = body;
        this.icon = new Gtk.Image({pixel_size: 42, css_classes: ['accent']});
        this.title = new Gtk.Label({wrap: true, justify: Gtk.Justification.CENTER, css_classes: ['title-2']});
        this.detail = new Gtk.Label({wrap: true, justify: Gtk.Justification.CENTER, css_classes: ['dim-label']});
        this.items = new Gtk.ListBox({selection_mode: Gtk.SelectionMode.NONE, css_classes: ['boxed-list']});
        this.scroll = new Gtk.ScrolledWindow({child: this.items, propagate_natural_height: true,
            max_content_height: 180, hscrollbar_policy: Gtk.PolicyType.NEVER, visible: false});
        this.progress = new Gtk.ProgressBar({visible: false, show_text: true});
        this.actions = new Gtk.Box({spacing: 12, homogeneous: true, visible: false});
        for (const widget of [this.icon, this.title, this.detail, this.scroll, this.progress,
            new Gtk.Box({vexpand: true}), this.actions])
            body.append(widget);
        for (const [label, accept] of [[_('Decline'), false], [_('Accept'), true]]) {
            const button = new Gtk.Button({label, css_classes: accept ? ['pill', 'suggested-action'] : ['pill']});
            button.connect('clicked', () => this.answer(accept));
            this.actions.append(button);
        }
        this.window.present();
        if (this.receiving) {
            const open = new Gtk.Button({label: _('Open folder'), halign: Gtk.Align.CENTER,
                tooltip_text: this.folder, css_classes: ['flat']});
            open.connect('clicked', () => this.openFolder());
            body.append(open);
            if (GLib.mkdir_with_parents(this.folder, 0o755) !== 0) {
                this.show('dialog-error-symbolic', _('Cannot open receive folder'), this.folder);
                return;
            }
            this.show('network-receive-symbolic', _('Starting receiver…'));
            this.start(['receive', '--iface', this.iface, '--dir', this.folder]);
        } else {
            this.show('document-send-symbolic', _('Choose files'), this.targetName);
            this.chooseFiles();
        }
    }

    openFolder() {
        const launcher = new Gtk.FileLauncher({file: Gio.File.new_for_path(this.folder)});
        launcher.launch(this.window, this.cancel, (source, result) => {
            try {
                source.launch_finish(result);
            } catch (e) {
                if (!this.cancel.is_cancelled()) {
                    this.detail.label = e.message;
                    this.detail.visible = true;
                }
            }
        });
    }

    chooseFiles() {
        const dialog = new Gtk.FileDialog({title: _('Choose files to send')});
        dialog.open_multiple(this.window, this.cancel, (source, result) => {
            try {
                const files = source.open_multiple_finish(result);
                const paths = Array.from(files, file => file.get_path());
                if (!paths.length || paths.some(path => !path)) {
                    this.show('dialog-error-symbolic', _('Choose local files that Owly can read.'));
                    return;
                }
                for (const path of paths)
                    this.addItem(GLib.path_get_basename(path));
                this.show('edit-find-symbolic', _('Finding receiver…'), this.targetName);
                this.start(['send', '--iface', this.iface, '--to', this.target, '--', ...paths]);
            } catch (e) {
                if (this.cancel.is_cancelled() || e.matches?.(Gtk.DialogError, Gtk.DialogError.DISMISSED))
                    this.app.quit();
                else
                    this.show('dialog-error-symbolic', _('Cannot select files'), e.message);
            }
        });
    }

    show(icon, title, detail = '') {
        this.icon.icon_name = icon;
        this.title.label = title;
        this.detail.label = detail;
        this.detail.visible = Boolean(detail);
        this.progress.visible = false;
    }

    addItem(title, subtitle = '', icon = 'text-x-generic-symbolic') {
        const row = new Adw.ActionRow({title, subtitle, use_markup: false, title_lines: 2, subtitle_lines: 2});
        row.add_prefix(new Gtk.Image({icon_name: icon}));
        this.items.append(row);
        this.scroll.visible = true;
    }

    async readStream(stream, stderr) {
        const records = new Records(stderr);
        for (;;) {
            const bytes = await stream.read_bytes_async(8192, priority, this.cancel);
            if (!bytes.get_size())
                return;
            for (const line of records.feed(bytes.get_data())) {
                if (!line)
                    continue;
                if (!this.receiving)
                    this.sendEvent(line, stderr);
                else if (stderr)
                    this.receiveEvent(line);
                else if (!this.offer && !this.deadline &&
                    (line.startsWith(this.folder.replace(/\/$/u, '') + '/') || line.startsWith('"'))) {
                    const link = line.startsWith('"');
                    this.show('object-select-symbolic', _('Received'), link ? displayName(line.slice(1, -1)) :
                        _('Saved to %s').replace('%s', () => this.folder));
                    this.detail.selectable = link;
                }
            }
        }
    }

    async start(args) {
        let flags = Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE;
        if (this.receiving)
            flags |= Gio.SubprocessFlags.STDIN_PIPE;
        try {
            this.proc = Gio.Subprocess.new(['owly', ...args], flags);
        } catch (e) {
            this.show('dialog-error-symbolic', _('Could not start Owly'), e.message);
            return;
        }
        const proc = this.proc;
        try {
            await Promise.all([this.readStream(proc.get_stdout_pipe(), false),
                this.readStream(proc.get_stderr_pipe(), true)]);
            await proc.wait_async(this.cancel);
            this.clearOffer();
            if (this.receiving && proc.get_successful())
                this.show('network-offline-symbolic', _('Receiver stopped'));
            else if (proc.get_successful() && this.outcome === 'delivered')
                this.show('object-select-symbolic', _('Delivered'), this.targetName);
            else if (this.outcome === 'declined')
                this.show('dialog-information-symbolic', _('Recipient declined'), this.targetName);
            else
                this.show('dialog-error-symbolic', _('Transfer failed'), this.lastError || _('Check the Owly radio and try again.'));
        } catch (e) {
            if (!this.cancel.is_cancelled()) {
                this.clearOffer();
                this.cancel.cancel();
                proc.force_exit();
                this.show('dialog-error-symbolic', _('Transfer failed'), e.message);
            }
        } finally {
            this.proc = null;
        }
    }

    receiveEvent(line) {
        const match = line.match(OFFER);
        if (line === 'timed out' || line === 'the request was withdrawn') {
            this.expire();
        } else if (line.startsWith('transfer failed: ')) {
            this.clearOffer();
            this.show('dialog-error-symbolic', _('Transfer failed'), line.slice(17));
        } else if (!this.offer && match) {
            this.clearOffer();
            this.offer = [];
            this.invalid = false;
            this.rawSender = match[1];
            this.sender = displayName(this.rawSender);
            this.started = GLib.get_monotonic_time();
            while (this.items.get_first_child())
                this.items.remove(this.items.get_first_child());
            this.scroll.visible = this.detail.selectable = false;
            this.show('network-receive-symbolic', _('Incoming AirDrop'), this.sender);
        } else if (line === PROMPT) {
            if (this.offer?.length && !this.invalid)
                this.prompt();
            this.offer = null;
        } else if (this.offer) {
            const file = line.match(FILE);
            const link = line.match(URL_ITEM);
            if (file)
                this.offer.push({name: displayName(file[1]), info: file[3] ? GLib.format_size(Number(file[3])) : file[2], file: true});
            else if (link)
                this.offer.push({name: displayName(link[1]), info: _('Link'), file: false});
            else {
                this.invalid = true;
                this.show('dialog-warning-symbolic', _('Could not read this request'));
            }
        } else if (line.startsWith('receiving as ')) {
            this.show('network-receive-symbolic', _('Ready to receive'),
                _('Choose this computer in AirDrop on the sending device.'));
        } else if (line.startsWith('owly: ')) {
            this.lastError = line.slice(6);
        }
    }

    nameAllowed() {
        return allowedSender(this.rawSender, this.settings?.get_strv('auto-accept-names') ?? []);
    }

    prompt() {
        for (const item of this.offer)
            this.addItem(item.name, item.info, item.file ? 'text-x-generic-symbolic' : 'insert-link-symbolic');
        this.show('network-receive-symbolic', _('%s wants to share').replace('%s', () => this.sender));
        // Owly expires its stdin prompt after 15 seconds.
        this.deadline = GLib.get_monotonic_time() + 12 * GLib.USEC_PER_SEC;
        this.actions.visible = true;
        if (this.offer.every(item => item.file) && this.nameAllowed()) {
            this.autoReply = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
                this.autoReply = 0;
                if (this.nameAllowed() && GLib.get_monotonic_time() - this.started < 10 * GLib.USEC_PER_SEC)
                    this.answer(true);
                else
                    this.window.present();
                return GLib.SOURCE_REMOVE;
            });
        } else {
            this.window.present();
        }
        const tick = () => {
            const seconds = Math.ceil((this.deadline - GLib.get_monotonic_time()) / GLib.USEC_PER_SEC);
            if (seconds <= 0) {
                this.timer = 0;
                this.expire();
                return GLib.SOURCE_REMOVE;
            }
            this.detail.label = _('Respond within %s s').replace('%s', seconds);
            this.detail.visible = true;
            return GLib.SOURCE_CONTINUE;
        };
        tick();
        this.timer = GLib.timeout_add_seconds(priority, 1, tick);
    }

    expire() {
        this.clearOffer();
        this.show('appointment-soon-symbolic', _('Request expired'), _('Ready for another request.'));
    }

    clearOffer() {
        this.offer = null;
        this.deadline = 0;
        if (this.autoReply)
            GLib.Source.remove(this.autoReply);
        if (this.timer)
            GLib.Source.remove(this.timer);
        this.autoReply = this.timer = 0;
        if (this.actions)
            this.actions.visible = false;
    }

    answer(accept) {
        if (GLib.get_monotonic_time() >= this.deadline)
            return;
        this.clearOffer();
        try {
            this.proc.get_stdin_pipe().write_all(new TextEncoder().encode(accept ? 'y\n' : 'n\n'), this.cancel);
            if (accept)
                this.show('folder-download-symbolic', _('Receiving…'), this.sender);
            else
                this.show('network-receive-symbolic', _('Request declined'), _('Ready for another request.'));
        } catch (e) {
            this.show('dialog-error-symbolic', _('Could not answer request'), e.message);
        }
    }

    sendEvent(line, stderr) {
        if (!stderr) {
            if (line.startsWith('failed: '))
                this.lastError = line.slice(8);
            else if (line === 'delivered' || line === 'declined')
                this.outcome = line;
            return;
        }
        const target = line.match(TARGET);
        const progress = line.match(/^(\d+) \/ (\d+) bytes$/u);
        if (target) {
            this.targetName = displayName(target[1]);
            this.show('appointment-soon-symbolic', _('Waiting for acceptance'), this.targetName);
        } else if (line === 'accepted') {
            this.show('document-send-symbolic', _('Sending…'), this.targetName);
        } else if (progress) {
            const sent = Number(progress[1]);
            const total = Number(progress[2]);
            this.progress.fraction = total ? Math.min(1, sent / total) : 0;
            this.progress.text = _('%(sent)s of %(total)s').replace('%(sent)s', GLib.format_size(sent))
                .replace('%(total)s', GLib.format_size(total));
            this.progress.visible = true;
        } else if (line.startsWith('owly: ')) {
            this.lastError = line.slice(6);
        }
    }

    close() {
        this.cancel.cancel();
        this.clearOffer();
        this.proc?.send_signal(2);
    }
}

if (Gio.File.new_for_uri(import.meta.url).equal(Gio.File.new_for_path(System.programPath))) {
    Gettext.bindtextdomain(DOMAIN, ROOT.get_child('locale').get_path());
    GLib.set_prgname(APP_ID);
    GLib.set_application_name('Owly');
    Gio._promisify(Gio.InputStream.prototype, 'read_bytes_async');
    Gio._promisify(Gio.Subprocess.prototype, 'wait_async');
    const app = new Adw.Application({application_id: APP_ID, flags: Gio.ApplicationFlags.NON_UNIQUE});
    const transfer = new Transfer(app, ...ARGV);
    let signal = 0;
    app.connect('startup', () => {
        try {
            registerDesktop();
        } catch (e) {
            console.warn(`Owly desktop registration failed: ${e.message}`);
        }
        Gtk.IconTheme.get_for_display(Gdk.Display.get_default()).add_search_path(ROOT.get_child('icons').get_path());
        Gtk.Window.set_default_icon_name('owly-symbolic');
        signal = GLibUnix.signal_add(priority, 15, () => {
            signal = 0;
            app.quit();
            return GLib.SOURCE_REMOVE;
        });
    });
    app.connect('activate', () => transfer.open());
    app.connect('shutdown', () => {
        transfer.close();
        if (signal)
            GLib.Source.remove(signal);
    });
    System.exit(await app.runAsync([]));
}
