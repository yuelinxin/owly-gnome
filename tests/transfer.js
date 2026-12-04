// SPDX-License-Identifier: GPL-2.0-or-later
import GLib from 'gi://GLib';
import {Transfer} from '../transfer.js';
import {allowedSender, displayName, FILE, OFFER, PROMPT, Records, URL_ITEM} from '../owlyOutput.js';

function equal(actual, expected) {
    if (JSON.stringify(actual) !== JSON.stringify(expected))
        throw new Error(`Expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

const sender = '"Jackie’s iPhone" ("iPhone") wants to send:';
const item = String.raw`  "春天 \"照片\".HEIC" public.heic 2017146 bytes`;
const message = new TextEncoder().encode([sender, item, PROMPT].join('\n'));
const records = new Records(true);
const lines = [];
for (const byte of message)
    lines.push(...records.feed([byte]));
equal(lines, [sender, item, PROMPT]);
equal(OFFER.exec(sender)[1], 'Jackie’s iPhone');
const [, name, kind, size] = FILE.exec(item);
equal([displayName(name), kind, size], ['春天 "照片".HEIC', 'public.heic', '2017146']);
equal(FILE.exec('  "folder" public.folder ').slice(1), ['folder', 'public.folder', undefined]);
equal(URL_ITEM.exec('  "https://example.org/"')[1], 'https://example.org/');
equal([...records.feed(new TextEncoder().encode('accepted\n\r12 / 100 bytes\r100 / 100 bytes\n'))],
    ['accepted', '', '12 / 100 bytes', '100 / 100 bytes']);
equal([...new Records().feed(new TextEncoder().encode(PROMPT + 'photo\n'))], [PROMPT + 'photo']);
equal(allowedSender(String.raw`A\"B\\C`, ['A"B\\C']), true);
equal(allowedSender(String.raw`A\nB`, ['A\\nB']), false);

const transfer = new Transfer(null, 'receive', 'awdl0');
let names = ['My iPhone'];
let answers = [];
transfer.settings = {get_strv: () => names};
transfer.items = {get_first_child: () => null};
transfer.detail = {};
transfer.actions = {};
transfer.scroll = {};
transfer.window = {present() {}};
transfer.addItem = () => {};
transfer.show = () => {};
transfer.proc = {get_stdin_pipe: () => ({write_all: data => answers.push(new TextDecoder().decode(data))})};
const file = '  "f" public.data 1 bytes';
const link = '  "https://example.org/"';
function offer(who = 'My iPhone', entries = [file]) {
    for (const line of [`"${who}" ("iPhone") wants to send:`, ...entries, PROMPT])
        transfer.receiveEvent(line);
}
function drain() {
    const context = GLib.MainContext.default();
    while (context.pending())
        context.iteration(false);
}
offer('My iPhone', [file, file]);
drain();
transfer.answer(true);
equal(answers, ['y\n']);
answers = [];
for (const [who, entries] of [['my iphone', [file]], ['My iPhone 2', [file]], ['My iPhone', [link]],
    ['My iPhone', [file, link]], ['My iPhone', []], ['My iPhone', ['unexpected', file]],
    ['Guest', [sender, file]]]) {
    offer(who, entries);
    drain();
    equal(answers, []);
}
offer();
names = [];
drain();
equal(answers, []);
names = ['My iPhone'];
for (const why of ['timed out', 'the request was withdrawn']) {
    offer();
    transfer.receiveEvent(why);
    drain();
    equal(answers, []);
}
offer();
offer('Guest');
drain();
equal(answers, []);
transfer.answer(false);
equal(answers, ['n\n']);
transfer.clearOffer();
print('PASS record boundaries, sender matching, consent, withdrawals and allowlist revocation');
