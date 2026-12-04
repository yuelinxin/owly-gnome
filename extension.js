import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';

import {Extension, gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as MessageTray from 'resource:///org/gnome/shell/ui/messageTray.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import * as QuickSettings from 'resource:///org/gnome/shell/ui/quickSettings.js';

Gio._promisify(Gio.Subprocess.prototype, 'communicate_utf8_async');
Gio._promisify(Gio.Subprocess.prototype, 'wait_async');

const INSTALL_GUIDE = 'https://github.com/t4t5/owly#install';
const SERVICE = 'io.github.t4t5.Owly';

export default class OwlyExtension extends Extension {
    enable() {
        this._cli = GLib.find_program_in_path('owly');
        this._checking = false;
        this._cancel = new Gio.Cancellable();
        this._windows = new Map();
        this._indicator = new QuickSettings.SystemIndicator();
        this._icon = this._indicator._addIndicator();
        const owl = new Gio.FileIcon({file: this.dir.resolve_relative_path('icons/owly-symbolic.svg')});
        this._icon.gicon = owl;
        this._tile = new QuickSettings.QuickMenuToggle({
            title: 'Owly', toggleMode: false,
        });
        this._tile.gicon = owl;
        this._tile.connect('clicked', () => this._toggle());
        this._tile.menu.setHeader(owl, 'Owly AirDrop', _('Share with nearby Apple devices'));
        this._indicator.quickSettingsItems.push(this._tile);
        Main.panel.statusArea.quickSettings.addExternalIndicator(this._indicator);

        this._panelButton = new PanelMenu.Button(0.5, 'Owly AirDrop');
        this._panelIcon = new St.Icon({
            gicon: owl,
            style_class: 'system-status-icon',
        });
        this._panelButton.add_child(this._panelIcon);
        this._radioSwitch = new PopupMenu.PopupSwitchMenuItem('Owly AirDrop', false);
        this._radioSwitch.connect('toggled', (_item, checked) => {
            if (checked !== (this._state() === 'up'))
                this._toggle();
        });
        this._panelButton.menu.addMenuItem(this._radioSwitch);
        this._panelButton.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        Main.panel.addToStatusArea(this.uuid, this._panelButton);

        this._menus = [this._tile.menu, this._panelButton.menu].map(menu => this._addActions(menu));
        this._settings = this.getSettings();
        this._settings.connectObject('changed::show-indicator', () => this._sync(),
            'changed::standalone-menu', () => this._syncPlacement(), this._tile);
        this._syncPlacement();
        this._checkBackend();
    }

    _notify(body) {
        const source = MessageTray.getSystemSource();
        source.addNotification(new MessageTray.Notification({
            source, title: 'Owly', body, gicon: this._icon.gicon, isTransient: true,
        }));
    }

    _notifyError(body) {
        console.warn(`Owly: ${body}`);
        this._notify(body);
    }

    _addActions(menu) {
        const guide = menu.addAction(_('Owly installation guide…'), () => this._openGuide(),
            'help-browser-symbolic');
        const retry = menu.addAction(_('Check installation again'), () => this._checkBackend(),
            'view-refresh-symbolic');
        menu.connectObject('open-state-changed', (_menu, open) => {
            if (open && this._cli !== GLib.find_program_in_path('owly'))
                this._checkBackend();
        }, this._tile);
        const receive = menu.addAction(_('Receive files…'), () => this._transfer('receive'),
            'folder-download-symbolic');
        const search = menu.addAction(_('Find devices to send to'), () => this._browse(),
            'edit-find-symbolic');
        const devices = new PopupMenu.PopupMenuSection();
        menu.addMenuItem(devices);
        menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        const prefs = menu.addAction(_('Preferences…'), () => this.openPreferences(),
            'preferences-system-symbolic');
        prefs.visible = Main.sessionMode.allowSettings;
        menu._settingsActions[this.uuid] = prefs;
        return {guide, retry, receive, search, devices};
    }

    _syncPlacement() {
        const standalone = this._settings.get_boolean('standalone-menu');
        if (standalone)
            this._tile.menu.close();
        else
            this._panelButton.menu.close();
        this._panelButton.container.visible = standalone;
        this._tile.visible = !standalone;
        this._sync();
    }

    _openGuide() {
        const cancel = this._cancel;
        Gio.AppInfo.launch_default_for_uri_async(INSTALL_GUIDE, global.create_app_launch_context(0, -1),
            cancel, (_source, result) => {
                try {
                    Gio.AppInfo.launch_default_for_uri_finish(result);
                } catch (e) {
                    if (!cancel.is_cancelled())
                        this._notifyError(e.message);
                }
            });
    }

    async _checkBackend() {
        if (this._checking)
            return;
        const cancel = this._cancel;
        this._cli = GLib.find_program_in_path('owly');
        this._checking = Boolean(this._cli);
        this._sync();
        if (!this._cli)
            return;
        try {
            const bus = await Gio.DBus.get(Gio.BusType.SYSTEM, cancel);
            const proxy = await Gio.DBusProxy.new(
                bus, Gio.DBusProxyFlags.NONE, null, SERVICE,
                '/io/github/t4t5/Owly', SERVICE + '.Radio1', cancel);
            if (cancel.is_cancelled())
                return;
            this._proxy?.disconnectObject(this._tile);
            this._proxy = proxy;
            proxy.connectObject('g-properties-changed', () => this._sync(),
                'notify::g-name-owner', () => this._sync(), this._tile);
        } catch (e) {
            if (!cancel.is_cancelled())
                console.warn(`Owly service unavailable: ${e.message}`);
        } finally {
            if (!cancel.is_cancelled()) {
                this._checking = false;
                this._sync();
            }
        }
    }

    _state() {
        return this._proxy?.g_name_owner
            ? this._proxy.get_cached_property('State')?.get_string()[0]
            : null;
    }

    _iface() {
        const link = this._proxy?.get_cached_property('Link');
        return link?.lookup_value('interface', null)?.get_string()[0] ?? 'awdl0';
    }

    _sync() {
        const state = this._state();
        const ready = Boolean(this._cli) && state === 'up' && !this._stopping;
        const subtitles = {
            idle: this._radio ? _('Starting…') : _('Off'),
            starting: _('Starting…'),
            up: this._radio ? _('On') : _('On · other session'),
            stopping: _('Stopping…'),
        };
        if (!this._cli)
            this._tile.subtitle = _('Owly is not installed');
        else if (this._checking && !state)
            this._tile.subtitle = _('Checking installation…');
        else
            this._tile.subtitle = this._stopping ? _('Stopping…') :
                subtitles[state] ?? _('Owly service unavailable');
        this._tile.checked = state === 'up';
        this._icon.visible = this._tile.visible && state === 'up' && this._settings.get_boolean('show-indicator');
        this._panelIcon.opacity = state === 'up' ? 255 : 170;
        this._panelButton.accessible_name = `Owly AirDrop · ${this._tile.subtitle}`;
        this._radioSwitch.setToggleState(state === 'up');
        const canToggle = Boolean(this._cli) && !this._stopping &&
            ((state === 'idle' && !this._radio) || (state === 'up' && Boolean(this._radio)));
        this._radioSwitch.setStatus(canToggle ? null : this._tile.subtitle);
        this._radioSwitch.setSensitive(canToggle);
        if (!ready)
            this._stopTransfers();
        for (const {guide, retry, receive, search, devices} of this._menus) {
            const needsSetup = !this._cli || (!state && !this._checking);
            guide.visible = retry.visible = needsSetup;
            receive.visible = search.visible = !needsSetup;
            receive.setSensitive(ready && !this._windows.has('receive'));
            search.setSensitive(ready && !this._scan);
            search.label.text = this._scan ? _('Searching…') : _('Find devices to send to');
            if (!ready)
                devices.removeAll();
        }
    }

    _toggle() {
        const state = this._state();
        if (!this._cli || !state) {
            this._tile.menu.open();
            return;
        }
        if (this._stopping || state === 'starting' || state === 'stopping')
            return;
        if (this._radio) {
            this._stopping = true;
            this._radio.send_signal(15);
            this._sync();
        } else if (state === 'idle') {
            this._startRadio(this._cancel);
        } else if (state === 'up') {
            this._notify(_('Stop the radio in the session that started it.'));
        }
    }

    async _startRadio(cancel) {
        let lastLine = '';
        try {
            const proc = Gio.Subprocess.new(['owly', 'radio', 'up'], Gio.SubprocessFlags.STDERR_PIPE);
            this._radio = proc;
            this._sync();
            const stream = new Gio.DataInputStream({base_stream: proc.get_stderr_pipe()});
            // The radio can run all day. Keep only the latest diagnostic.
            for (;;) {
                const [line] = await stream.read_line_async(GLib.PRIORITY_DEFAULT, null);
                if (line === null)
                    break;
                lastLine = new TextDecoder().decode(line);
            }
            await proc.wait_async(null);
            if (!cancel.is_cancelled() && !this._stopping && !proc.get_successful())
                this._notifyError(lastLine || _('Could not start the radio.'));
        } catch (e) {
            if (!cancel.is_cancelled())
                this._notifyError(e.message);
        } finally {
            if (!cancel.is_cancelled()) {
                this._radio = null;
                this._stopping = false;
                this._sync();
            }
        }
    }

    async _browse() {
        if (this._state() !== 'up' || this._scan)
            return;
        for (const {devices} of this._menus)
            devices.removeAll();
        let proc;
        try {
            proc = Gio.Subprocess.new(['owly', 'browse', '--iface', this._iface(), '--seconds', '6'],
                Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE);
            this._scan = proc;
            this._sync();
            const [output, error] = await proc.communicate_utf8_async(null, null);
            if (this._scan !== proc)
                return;
            if (!proc.get_successful())
                throw new Error(error.trim() || _('Discovery failed.'));
            let count = 0;
            for (const line of output.split('\n')) {
                // Owly 0.5 prints a service ID, a Rust debug-quoted name and a socket address.
                const match = line.match(/^(\S+)\s+"(.*)"\s+\(([^()]+)\)$/u);
                if (!match)
                    continue;
                const [, id, name] = match;
                for (const {devices} of this._menus)
                    devices.addAction(name || id, () => this._transfer('send', id, name));
                count++;
            }
            if (!count) {
                for (const {devices} of this._menus)
                    devices.addMenuItem(new PopupMenu.PopupMenuItem(_('No receivers found'), {reactive: false}));
            }
            this._notify(count ? _('Choose a device in the Owly menu to send files.') :
                _('No receivers found. Set AirDrop to Everyone for 10 Minutes and try again.'));
        } catch (e) {
            if (this._tile && (!proc || this._scan === proc))
                this._notifyError(e.message);
        } finally {
            if (this._scan === proc && this._tile) {
                this._scan = null;
                this._sync();
            }
        }
    }

    async _transfer(mode, id = '', name = '') {
        if (this._state() !== 'up' || this._windows.has(mode))
            return;
        let proc;
        const windows = this._windows;
        try {
            proc = Gio.Subprocess.new(['gjs', '-m', this.path + '/transfer.js', mode, this._iface(), id, name],
                Gio.SubprocessFlags.NONE);
            windows.set(mode, proc);
            this._sync();
            await proc.wait_async(null);
            if (windows.get(mode) === proc && !proc.get_successful())
                this._notifyError(_('Could not open the transfer window. Check the GTK and libadwaita dependencies.'));
        } catch (e) {
            if (windows === this._windows)
                this._notifyError(e.message);
        } finally {
            if (windows.get(mode) === proc) {
                windows.delete(mode);
                this._sync();
            }
        }
    }

    _stopTransfers() {
        if (this._scan) {
            this._scan.force_exit();
            this._scan = null;
        }
        for (const proc of this._windows.values())
            proc.send_signal(15);
        this._windows.clear();
    }

    disable() {
        this._cancel.cancel();
        this._stopTransfers();
        this._radio?.send_signal(15);
        this._radio = null;
        this._stopping = false;
        this._proxy = null;
        this._tile.destroy();
        this._settings = null;
        this._indicator.destroy();
        this._tile = this._indicator = this._icon = null;
        this._panelButton.destroy();
        this._panelButton = this._panelIcon = this._radioSwitch = this._menus = null;
        this._windows = this._cancel = null;
    }
}
