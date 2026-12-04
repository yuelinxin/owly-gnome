# SPDX-License-Identifier: GPL-2.0-or-later
"""Record boundaries and quoted fields used by the Owly 0.5 CLI."""

import re

PROMPT = b"accept? [y/N] "
QUOTED = r'"((?:[^"\\]|\\.)*)"'
OFFER = re.compile(QUOTED + r" \(" + QUOTED + r"\) wants to send:")
FILE = re.compile(r"  " + QUOTED + r" ([\w.+/-]+)(?: (\d+) bytes)? *")
URL = re.compile(r"  " + QUOTED)
PROGRESS = re.compile(r"(\d+) / (\d+) bytes")
TARGET = re.compile(r"sending to " + QUOTED + r" at .+")


def display_name(value):
    # Undo the printable Rust Debug escapes, keeping escaped controls visible.
    return re.sub(r'\\(["\\])', r'\1', value)


class Records:
    def __init__(self, *, stderr=False):
        self.buffer = b""
        self.stderr = stderr

    def feed(self, data):
        self.buffer += data
        while self.buffer:
            if self.stderr and self.buffer.startswith(PROMPT):
                self.buffer = self.buffer[len(PROMPT):]
                yield PROMPT.decode()
                continue
            boundary = re.search(br"[\r\n]" if self.stderr else br"\n", self.buffer)
            if boundary is None:
                if len(self.buffer) > 128 * 1024:
                    raise ValueError("Oversized Owly output record")
                break
            line = self.buffer[:boundary.start()]
            self.buffer = self.buffer[boundary.end():]
            yield line.decode(errors="replace")
