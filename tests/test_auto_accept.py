# SPDX-License-Identifier: GPL-2.0-or-later
import unittest
from unittest.mock import Mock, patch

from transfer import GLib, Transfer
from owly_output import PROMPT


class AutoAcceptTests(unittest.TestCase):
    def setUp(self):
        self.names = ["My iPhone"]
        settings = Mock()
        settings.get_string.return_value = ""
        settings.get_strv.side_effect = lambda key: self.names
        with patch("transfer.receiver_settings", return_value=settings):
            self.app = Transfer("receive", "awdl0")
        for attr in ("actions", "window", "detail", "clear_items", "show_state", "add_item"):
            setattr(self.app, attr, Mock())
        self.app.proc = Mock()
        self.write = self.app.proc.get_stdin_pipe.return_value.write_all

    def tearDown(self):
        self.app.clear_offer()

    def offer(self, sender="My iPhone", records=('  "photo.jpg" public.jpeg 100 bytes',)):
        for line in (f'"{sender}" ("iPhone") wants to send:', *records, PROMPT.decode()):
            self.app.receive_event(line)

    def drain(self):
        context = GLib.MainContext.default()
        while context.pending():
            context.iteration(False)

    def test_exact_file_offer_is_accepted_once(self):
        self.offer(records=('  "first.jpg" public.jpeg 2 bytes', '  "second.jpg" public.jpeg 3 bytes'))
        self.drain()
        self.write.assert_called_once_with(b"y\n", self.app.cancel)
        self.app.window.present.assert_not_called()
        self.app.answer(True)
        self.assertEqual(self.write.call_count, 1)

    def test_other_names_links_and_malformed_offers_require_consent(self):
        for sender, items in [
            ("my iphone", ['  "f" public.data 1 bytes']),
            ("My iPhone 2", ['  "f" public.data 1 bytes']),
            ("My iPhone", ['  "https://example.org/"']),
            ("My iPhone", ['  "f" public.data 1 bytes', '  "https://example.org/"']),
            ("My iPhone", []),
            ("My iPhone", ['unexpected record', '  "f" public.data 1 bytes']),
            ("Other", ['"My iPhone" ("iPhone") wants to send:', '  "f" public.data 1 bytes']),
        ]:
            with self.subTest(sender=sender, items=items):
                self.offer(sender, items)
                self.drain()
                self.write.assert_not_called()

    def test_revocation_and_late_events_cancel_automatic_reply(self):
        self.offer()
        self.names.clear()
        self.drain()
        self.write.assert_not_called()
        self.names.append("My iPhone")
        for reason in ("timed out", "the request was withdrawn"):
            self.offer()
            self.app.receive_event(reason)
            self.drain()
            self.write.assert_not_called()
        self.offer()
        self.offer("Guest")
        self.drain()
        self.write.assert_not_called()
        self.app.answer(True)
        self.write.assert_called_once_with(b"y\n", self.app.cancel)
