# SPDX-License-Identifier: GPL-2.0-or-later
"""Owly 0.5 prompts have no newline and progress updates use carriage returns."""

import unittest

from owly_output import FILE, OFFER, PROMPT, URL, Records, display_name


class OutputTests(unittest.TestCase):
    def test_fragmented_offer_and_prompt(self):
        sender = '"Jackie’s iPhone" ("iPhone") wants to send:'
        item = '  "春天 \\"照片\\".HEIC" public.heic 2017146 bytes'
        message = (sender + "\n" + item + "\n").encode() + PROMPT
        records = Records(stderr=True)
        lines = [line for byte in message for line in records.feed(bytes([byte]))]
        self.assertEqual(lines, [sender, item, PROMPT.decode()])
        self.assertEqual(OFFER.fullmatch(sender)[1], "Jackie’s iPhone")
        name, _kind, size = FILE.fullmatch(item).groups()
        self.assertEqual((display_name(name), size), ('春天 "照片".HEIC', "2017146"))

    def test_file_without_size_and_link(self):
        self.assertEqual(FILE.fullmatch('  "folder" public.folder ').groups(),
                         ("folder", "public.folder", None))
        self.assertEqual(URL.fullmatch('  "https://example.org/"')[1], "https://example.org/")

    def test_progress_and_stdout_boundaries(self):
        records = Records(stderr=True)
        self.assertEqual(list(records.feed(b"accepted\n\r12 / 100 bytes\r100 / 100 bytes\n")),
                         ["accepted", "", "12 / 100 bytes", "100 / 100 bytes"])
        records = Records()
        self.assertEqual(list(records.feed(PROMPT + b"photo\n")), [PROMPT.decode() + "photo"])
