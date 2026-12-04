// SPDX-License-Identifier: GPL-2.0-or-later
const quoted = String.raw`"((?:[^"\\]|\\.)*)"`;
export const OFFER = new RegExp(`^${quoted} \\(${quoted}\\) wants to send:$`, 'u');
export const FILE = new RegExp(`^  ${quoted} ([\\w.+/-]+)(?: (\\d+) bytes)? *$`, 'u');
export const URL_ITEM = new RegExp(`^  ${quoted}$`, 'u');
export const TARGET = new RegExp(`^sending to ${quoted} at .+$`, 'u');
export const PROMPT = 'accept? [y/N] ';

export function displayName(token) {
    return token.replace(/\\(["\\])/gu, '$1');
}

export function allowedSender(token, names) {
    // Owly prints Rust debug strings. Never turn an escaped control into a name.
    return names.some(name => name.trim() && token === name.replace(/["\\]/gu, '\\$&'));
}

export class Records {
    constructor(stderr = false) {
        this.stderr = stderr;
        this.bytes = [];
        this.decoder = new TextDecoder();
    }

    *feed(chunk) {
        for (const byte of chunk) {
            if (byte === 10 || (this.stderr && byte === 13)) {
                yield this.decoder.decode(Uint8Array.from(this.bytes));
                this.bytes.length = 0;
            } else {
                this.bytes.push(byte);
                if (this.bytes.length > 128 * 1024)
                    throw new Error('Oversized Owly output record');
                // The interactive prompt has no trailing newline.
                if (this.stderr && this.bytes.length === PROMPT.length &&
                    this.bytes.every((b, i) => b === PROMPT.charCodeAt(i))) {
                    this.bytes.length = 0;
                    yield PROMPT;
                }
            }
        }
    }
}
