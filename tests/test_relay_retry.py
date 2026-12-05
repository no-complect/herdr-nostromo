"""Required behavior when a conversation emits an acknowledgment too early."""

from pathlib import Path
import runpy
import unittest


READER = Path(__file__).resolve().parents[1] / "mods/muthur-agents/relay_receipts.py"


class RelayRetry(unittest.TestCase):
    def test_acknowledgment_after_delivery_completes_handshake_after_early_reply(self):
        events = runpy.run_path(str(READER))["events"]
        source = "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa"
        dest = "bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb"
        nonce = "a" * 32
        hello = f"RELAY/1 HELLO {source} {dest} {nonce}"
        ack = f"RELAY/1 ACK {source} {dest} {nonce}"
        messages = [
            (source, "agentMessage", 100, "sent", hello),
            (dest, "agentMessage", 110, "early", ack),
            (dest, "userMessage", 120, "delivered", hello),
        ]
        addresses = {source: "t1", dest: "t2"}
        born = {"t1": 1, "t2": 1}
        endpoints = {"t1": {"space": "source"}, "t2": {"space": "dest"}}

        self.assertEqual(list(events(messages, addresses, born, endpoints, None)), [])
        messages.append((dest, "agentMessage", 130, "confirmed", ack))
        messages.append((dest, "agentMessage", 140, "duplicate", ack))
        received = list(events(messages, addresses, born, endpoints, None))
        self.assertEqual(
            [(event["source"], event["dest"], event["at"]) for event in received],
            [("t1", "t2", 100), ("t2", "t1", 130)],
        )
