import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';

import {ExtensionPreferences, gettext as _} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

export default class OwlyPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        window.set_default_size(540, 560);
        const settings = this.getSettings();
        Gtk.IconTheme.get_for_display(window.get_display()).add_search_path(this.dir.get_child('icons').get_path());
        window.icon_name = 'owly-symbolic';
        const page = new Adw.PreferencesPage({title: _('General'), icon_name: 'owly-symbolic'});
        window.add(page);

        const appearance = new Adw.PreferencesGroup({title: _('Appearance')});
        page.add(appearance);
        const standalone = new Adw.SwitchRow({
            title: _('Standalone top-bar menu'),
            subtitle: _('Open Owly from its own top-bar icon, even when the radio is off.'),
        });
        appearance.add(standalone);
        settings.bind('standalone-menu', standalone, 'active', Gio.SettingsBindFlags.DEFAULT);
        const indicator = new Adw.SwitchRow({title: _('Show active icon in top bar')});
        appearance.add(indicator);
        settings.bind('show-indicator', indicator, 'active', Gio.SettingsBindFlags.DEFAULT);
        settings.bind('standalone-menu', indicator, 'visible',
            Gio.SettingsBindFlags.GET | Gio.SettingsBindFlags.INVERT_BOOLEAN);

        const transfers = new Adw.PreferencesGroup({title: _('File transfers')});
        page.add(transfers);
        const folder = new Adw.ActionRow({title: _('Receive folder'), use_markup: false});
        transfers.add(folder);
        const reset = new Gtk.Button({
            icon_name: 'edit-undo-symbolic', tooltip_text: _('Use default Downloads folder'),
            valign: Gtk.Align.CENTER, css_classes: ['flat'],
        });
        const choose = new Gtk.Button({
            icon_name: 'folder-open-symbolic', tooltip_text: _('Choose a folder'),
            valign: Gtk.Align.CENTER, css_classes: ['flat'],
        });
        folder.add_suffix(reset);
        folder.add_suffix(choose);
        folder.activatable_widget = choose;

        const defaultFolder = GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_DOWNLOAD)
            || GLib.build_filenamev([GLib.get_home_dir(), 'Downloads']);
        const updateFolder = () => {
            const path = settings.get_string('receive-folder');
            folder.subtitle = path || defaultFolder;
            reset.visible = Boolean(path);
        };
        updateFolder();
        const changed = settings.connect('changed::receive-folder', updateFolder);
        reset.connect('clicked', () => settings.reset('receive-folder'));

        const cancel = new Gio.Cancellable();
        choose.connect('clicked', () => {
            const dialog = new Gtk.FileDialog({
                title: _('Choose a folder'),
                initial_folder: Gio.File.new_for_path(folder.subtitle),
            });
            dialog.select_folder(window, cancel, (source, result) => {
                try {
                    const path = source.select_folder_finish(result).get_path();
                    if (path)
                        settings.set_string('receive-folder', path === defaultFolder ? '' : path);
                    else
                        window.add_toast(new Adw.Toast({title: _('Choose a local folder')}));
                } catch (e) {
                    if (!cancel.is_cancelled() && !e.matches(Gtk.DialogError, Gtk.DialogError.DISMISSED))
                        window.add_toast(new Adw.Toast({title: e.message}));
                }
            });
        });
        const allowlist = new Adw.PreferencesGroup({
            title: _('Auto-accept files'),
            description: _('Files from these exact AirDrop names are accepted automatically while the receiver is open. Another device can use the same name. Links always ask.'),
        });
        page.add(allowlist);
        const entry = new Adw.EntryRow({title: _('AirDrop device name')});
        const add = new Gtk.Button({
            icon_name: 'list-add-symbolic', tooltip_text: _('Add name'),
            valign: Gtk.Align.CENTER, css_classes: ['flat'], sensitive: false,
        });
        entry.add_suffix(add);
        allowlist.add(entry);

        const rows = [];
        const names = () => settings.get_strv('auto-accept-names');
        const canAdd = () => entry.text.trim().length > 0 && !names().includes(entry.text);
        const addName = () => {
            if (canAdd()) {
                settings.set_strv('auto-accept-names', [...names(), entry.text]);
                entry.text = '';
            }
        };
        entry.connect('changed', () => { add.sensitive = canAdd(); });
        entry.connect('entry-activated', addName);
        add.connect('clicked', addName);

        const refreshNames = () => {
            for (const row of rows)
                allowlist.remove(row);
            rows.length = 0;
            for (const name of names()) {
                const row = new Adw.ActionRow({title: name, use_markup: false});
                const remove = new Gtk.Button({
                    icon_name: 'list-remove-symbolic', tooltip_text: _('Remove name'),
                    valign: Gtk.Align.CENTER, css_classes: ['flat'],
                });
                remove.connect('clicked', () => {
                    settings.set_strv('auto-accept-names', names().filter(item => item !== name));
                });
                row.add_suffix(remove);
                allowlist.add(row);
                rows.push(row);
            }
            add.sensitive = canAdd();
        };
        refreshNames();
        const namesChanged = settings.connect('changed::auto-accept-names', refreshNames);
        window.connect('close-request', () => {
            cancel.cancel();
            settings.disconnect(changed);
            settings.disconnect(namesChanged);
            return false;
        });
    }
}
