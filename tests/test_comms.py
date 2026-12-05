"""Receipt attribution and connection lifetime, using synthetic local Codex databases."""

import importlib.util
import fcntl
import json
import os
import shutil
import sqlite3
import subprocess
import sys
import tempfile
from contextlib import closing
from datetime import datetime
import unittest
from pathlib import Path
from unittest.mock import call, patch

mod = Path(__file__).resolve().parents[1] / "mods/muthur-agents/comms.py"
spec = importlib.util.spec_from_file_location("nostromo_comms", mod)
comms = importlib.util.module_from_spec(spec)
relay_spec = importlib.util.spec_from_file_location("nostromo_relay", mod.with_name("relay.py"))
relay = importlib.util.module_from_spec(relay_spec)
with patch.object(sys, "path", [str(mod.parent), *sys.path]):
    spec.loader.exec_module(comms)
    relay_spec.loader.exec_module(relay)


class Communications(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.cache = self.root / "links.sqlite3"
        self.now = 1000000000
        clock = patch.object(comms.time, "time", side_effect=lambda: self.now / 1000)
        clock.start()
        self.addCleanup(clock.stop)
        self.terms = [
            dict(address=t, space=s, app="codex", session=t, born=1)
            for t, s in [("t3", "space3"), ("t5", "space5"), ("t6", "space3")]
        ]
        with closing(sqlite3.connect(self.root / "state_5.sqlite")) as db, db:
            db.execute("CREATE TABLE threads(id, name, cwd, created_at_ms)")
        self.db = sqlite3.connect(self.root / "thread_history_1.sqlite")
        self.addCleanup(self.db.close)
        self.db.execute("""CREATE TABLE thread_items(thread_id, item_id, item_type, item_json,
                         rollout_ordinal INTEGER, created_at_ms INTEGER, completed_at_ms INTEGER)""")
        self.ordinal = 0

    def send(self, source="t3", dest="t5", body="'test payload'", receipt=None, code=0):
        self.ordinal += 1
        if receipt is None:
            receipt = {"started": True, "turn": self.ordinal}
        record = dict(
            command=f"hc send {dest} {body}", exitCode=code, aggregatedOutput=json.dumps(receipt)
        )
        self.db.execute(
            "INSERT INTO thread_items VALUES (?,?,?,?,?,?,?)",
            (
                source,
                str(self.ordinal),
                "commandExecution",
                json.dumps(record),
                self.ordinal,
                self.now,
                self.now,
            ),
        )
        self.db.commit()

    def snapshot(self):
        return comms.connection_snapshot(self.terms, self.root, self.cache)["rows"]

    def thread_send(self, source, dest, *, status="completed", delivered=None, error=False):
        self.ordinal += 1
        record = dict(
            server="codex_tui",
            tool="send_message_to_thread",
            status=status,
            arguments={"threadId": dest, "prompt": "thread-only message"},
            result={
                "isError": error,
                "content": [
                    {
                        "type": "text",
                        "text": json.dumps(
                            {"threadId": delivered if delivered is not None else dest}
                        ),
                    }
                ],
            },
        )
        self.db.execute(
            "INSERT INTO thread_items VALUES (?,?,?,?,?,?,?)",
            (
                source,
                str(self.ordinal),
                "mcpToolCall",
                json.dumps(record),
                self.ordinal,
                self.now,
                self.now,
            ),
        )
        self.db.commit()

    def test_resumed_sender_needs_a_unique_live_thread_and_a_receipt_from_this_process_lifetime(
        self,
    ):
        tid = "12345678-1234-4abc-8def-123456789abc"
        sender = self.terms[0]
        sender.update(
            session=None, pid=42, cwd="/repo", title="[ . ] Action Required | review | repo"
        )
        with closing(sqlite3.connect(self.root / "state_5.sqlite")) as db, db:
            db.execute("INSERT INTO threads VALUES (?, 'review', '/repo', 1)", (tid,))
        locks = self.root / "thread-writer-locks"
        locks.mkdir()
        writer = locks / (tid + ".lock")
        start = self.now + 10000
        self.send(source=tid)
        self.now = start + 60000
        self.send(source=tid)
        with writer.open("wb") as lock:
            os.utime(writer, (self.now / 1000, self.now / 1000))

            def read():
                return comms.observe(self.terms, self.root, snapshot=True, starts={42: start})

            self.assertFalse(read()["rows"], "an abandoned writer file cannot identify a terminal")
            fcntl.flock(lock, fcntl.LOCK_EX)
            result = read()
            self.assertEqual([(r["source"], r["sent"]) for r in result["rows"]], [("t3", 1)])
            self.assertEqual(result["bindings"]["t3"]["thread"], tid)
            os.utime(writer, (1, 1))
            self.assertFalse(
                read()["rows"],
                "another process already had the thread before this terminal started",
            )
            os.utime(writer, (self.now / 1000, self.now / 1000))
            other = "22345678-1234-4abc-8def-123456789abc"
            with closing(sqlite3.connect(self.root / "state_5.sqlite")) as db, db:
                db.execute("INSERT INTO threads VALUES (?, 'review', '/repo', 2)", (other,))
            self.assertEqual(read()["bindings"]["t3"]["thread"], tid)
            other_writer = locks / (other + ".lock")
            with other_writer.open("wb") as other_lock:
                os.utime(other_writer, (self.now / 1000, self.now / 1000))
                fcntl.flock(other_lock, fcntl.LOCK_EX)
                self.assertFalse(read()["rows"], "two active writers are ambiguous")

    def test_concurrent_peers_and_both_transports_keep_distinct_durable_links(self):
        self.terms.append(
            dict(address="t7", space="space7", app="codex", session="thread7", born=1)
        )
        self.send("t3", "t5")
        self.thread_send("t5", "t3")
        self.thread_send("t3", "thread7")
        self.thread_send("thread7", "t5")
        rows = {(r["source"], r["dest"]): r for r in self.snapshot()}
        self.assertEqual(set(rows), {("t3", "t5"), ("t5", "t3"), ("t3", "t7"), ("t7", "t5")})
        self.assertEqual(len({r["link"]["key"] for r in rows.values()}), 3)
        self.assertNotIn("thread-only message", json.dumps(rows.values(), default=list))
        events = comms.observe(self.terms, self.root, ["t3", "t7"])["events"]
        self.assertEqual(
            [(e["source"], e["dest"], e["body"], e["turn"]) for e in events],
            [("t3", "t7", "thread-only message", None)],
        )
        comms.stop_link(self.cache, rows["t3", "t5"]["link"]["key"])
        self.now += 86401000
        self.assertEqual(sum(r["link"]["open"] for r in self.snapshot()), 2)

    def test_thread_messages_require_confirmed_delivery_to_an_identified_peer_in_another_space(
        self,
    ):
        self.thread_send("t3", "t5", status="inProgress")
        self.thread_send("t3", "t5", error=True)
        self.thread_send("t3", "t5", delivered="other")
        self.thread_send("t3", "unmapped")
        self.thread_send("t3", "t6")
        self.assertEqual(self.snapshot(), [])
        self.terms.append(dict(address="t7", space="space7", app="codex", session="t5", born=1))
        self.thread_send("t3", "t5")
        self.assertEqual(self.snapshot(), [])

    def test_role_send_receipt_must_match_current_thread_address_and_lifetime(self):
        command = "python3 /mods/muthur-agents/relay.py send team/sdk 'review task 42'"
        for ordinal, changes in enumerate(
            (
                {},
                {"threadId": "old-conversation"},
                {"terminal": "t9"},
                {"terminalCreatedMs": 0},
                {"target": "team/site"},
                {"started": False},
            ),
            1,
        ):
            ack = dict(
                started=True,
                threadId="t5",
                terminal="t5",
                terminalCreatedMs=1,
                target="team/sdk",
                turn=11,
            )
            ack.update(changes)
            record = dict(command=command, exitCode=0, aggregatedOutput=json.dumps(ack))
            self.db.execute(
                "INSERT INTO thread_items VALUES (?,?,?,?,?,?,?)",
                (
                    "t3",
                    str(ordinal),
                    "commandExecution",
                    json.dumps(record),
                    ordinal,
                    self.now,
                    self.now,
                ),
            )
        self.db.commit()
        (row,) = self.snapshot()
        self.assertEqual((row["source"], row["dest"], row["sent"]), ("t3", "t5", 1))
        (message,) = comms.observe(self.terms, self.root, ["t3", "t5"])["events"]
        self.assertEqual((message["body"], message["turn"]), ("review task 42", 11))

    def test_tether_outlives_history_window_and_reopens_database(self):
        self.send()
        first = self.snapshot()[0]
        self.assertTrue(first["link"]["open"])
        self.now += 86401000
        saved = self.snapshot()[0]
        self.assertTrue(saved["link"]["open"])
        self.assertEqual(saved["link"]["key"], first["link"]["key"])
        self.assertEqual(saved["accepted"], [])
        self.assertEqual(saved["sent"], 0)
        self.assertNotIn("test payload", json.dumps(saved))

    def test_ordinary_work_can_evict_a_receipt_without_dropping_the_tether(self):
        self.send()
        key = self.snapshot()[0]["link"]["key"]
        self.db.executemany(
            "INSERT INTO thread_items VALUES (?,?,?,?,?,?,?)",
            [("t3", str(i), "note", "{}", i, self.now, self.now) for i in range(2, 515)],
        )
        self.db.commit()
        row = self.snapshot()[0]
        self.assertEqual(row["accepted"], [])
        self.assertEqual(row["link"]["key"], key)
        self.assertTrue(row["link"]["open"])

    def test_saved_link_is_available_after_restart_when_history_is_offline(self):
        self.send()
        key = self.snapshot()[0]["link"]["key"]
        with patch.object(
            comms, "connect", side_effect=sqlite3.OperationalError("history unavailable")
        ):
            snapshot = comms.connection_snapshot(self.terms, self.root, self.cache)
        self.assertTrue(snapshot["historyUnavailable"])
        row = snapshot["rows"][0]
        self.assertTrue(row["link"]["open"])
        self.assertEqual(row["link"]["key"], key)
        self.assertEqual(row["accepted"], [])

    def test_stop_is_bidirectional_idempotent_and_requires_new_confirmation_to_reopen(self):
        self.send()
        self.send("t5", "t3")
        rows = self.snapshot()
        key = rows[0]["link"]["key"]
        self.now += 10
        comms.stop_link(self.cache, key)
        stopped = self.snapshot()
        self.assertTrue(all(not r["link"]["open"] for r in stopped))
        closed_at = stopped[0]["link"]["closedAt"]
        self.now += 20
        comms.stop_link(self.cache, key)
        self.send(receipt={"error": {"kind": "blocked"}}, code=9)
        self.assertTrue(
            all(
                r["link"]["closedAt"] == closed_at and not r["link"]["open"]
                for r in self.snapshot()
            )
        )
        self.send("t5", "t3")
        self.assertTrue(all(r["link"]["open"] for r in self.snapshot()))

    def test_replacement_cannot_inherit_an_old_tether_or_stop_a_new_one(self):
        self.send()
        old_key = self.snapshot()[0]["link"]["key"]
        self.now += 20
        self.terms[1].update(session="replacement", born=self.now)
        self.assertEqual(self.snapshot(), [])
        self.send()
        self.assertNotEqual(self.snapshot()[0]["link"]["key"], old_key)
        comms.stop_link(self.cache, old_key)
        self.assertTrue(self.snapshot()[0]["link"]["open"])

    def test_same_explicit_session_survives_a_foreground_pid_change(self):
        self.send()
        self.terms[0]["pid"] = 55
        with patch.object(comms, "process_starts", return_value={55: 5000}):
            link = self.snapshot()[0]["link"]
        self.now += 86401000
        self.terms[0]["pid"] = 66
        with patch.object(comms, "process_starts", return_value={66: 6000}):
            self.assertEqual(self.snapshot()[0]["link"], link)

    def test_agents_can_close_the_exact_live_pair_by_address_in_either_order(self):
        self.send()
        self.snapshot()
        facts = {
            t["address"]: dict(
                address=t["address"],
                created_ms=t["born"],
                labels={"herdr.space": t["space"], "agent.session": t["session"]},
                foreground={},
            )
            for t in self.terms
        }

        def get(*args, **kwargs):
            command = args[0]
            self.assertEqual(command[:2], ["hc", "get"])
            return json.dumps(facts[command[2]])

        with patch.object(comms.subprocess, "check_output", side_effect=get):
            with self.assertRaises(ValueError):
                comms.stop_between(self.cache, "t6", "t5")
            self.assertTrue(self.snapshot()[0]["link"]["open"])
            comms.stop_between(self.cache, "t5", "t3")
        self.assertFalse(self.snapshot()[0]["link"]["open"])

    def test_no_tether_for_refused_unconfirmed_unknown_or_same_space(self):
        self.send(receipt={"error": {"kind": "blocked"}}, code=9)
        self.send(receipt={"started": False})
        self.send(dest="t9")
        self.send(dest="t6")
        rows = self.snapshot()
        self.assertEqual([(r["sent"], r["refused"]) for r in rows], [(0, 1)])
        self.assertFalse(rows[0].get("link"))

    def test_log_only_shows_scoped_literal_messages_and_refusals(self):
        self.send()
        self.send("t5", "t3", body='"$SECRET"')
        self.send(receipt={"error": {"kind": "blocked"}}, code=9)
        self.send("t6", "t5", body="'unrelated message'")
        self.assertNotIn("test payload", json.dumps(comms.observe(self.terms, self.root)))
        log = comms.observe(self.terms, self.root, ["t3", "t5"])
        self.assertEqual(log["count"], 3)
        self.assertEqual([e["body"] for e in log["events"]], ["test payload", None, "test payload"])
        self.assertEqual(log["events"][-1]["reason"], "blocked")

    def test_cold_lookup_with_help_caption_and_ambiguous_or_reused_process(self):
        with closing(sqlite3.connect(self.root / "state_5.sqlite")) as db, db:
            db.execute("INSERT INTO threads VALUES ('id','test','/project',12000)")
            t = dict(pid=3, cwd="/project", title="⠉ [!] Action Required | test | folder")
            self.assertEqual(
                comms.thread_ids(db, [dict(t, address="t3")], {3: 10000}, self.root)["t3"], "id"
            )
            db.execute("INSERT INTO threads VALUES ('different','test','/project',12500)")
            self.assertIsNone(
                comms.thread_ids(db, [dict(t, address="t3")], {3: 10000}, self.root)["t3"]
            )
            t.update(title="attention", binding={"thread": "id", "start": 10000})
            self.assertIsNone(
                comms.thread_ids(db, [dict(t, address="t3")], {3: 10000}, self.root)["t3"]
            )
            self.assertEqual(comms.cached_thread(t, {3: 10000}), "id")
            self.assertIsNone(comms.cached_thread(t, {3: 50000}))

    def test_same_process_resume_does_not_reuse_address_receipts_or_the_previous_tether(self):
        first = "12345678-1234-4abc-8def-123456789abc"
        second = "22345678-1234-4abc-8def-123456789abc"
        obsolete = "32345678-1234-4abc-8def-123456789abc"
        peer = self.terms[1]
        peer.update(session=None, pid=42, cwd="/repo", title="first | repo")
        start = self.now - 60000
        with closing(sqlite3.connect(self.root / "state_5.sqlite")) as db, db:
            db.execute("ALTER TABLE threads ADD COLUMN archived INTEGER NOT NULL DEFAULT 0")
            db.executemany(
                "INSERT INTO threads VALUES (?, ?, '/repo', 1, ?)",
                [(first, "first", 0), (second, "second", 0), (obsolete, "second", 1)],
            )

        locks = self.root / "thread-writer-locks"
        locks.mkdir()
        with (
            (locks / f"{first}.lock").open("wb") as old,
            (locks / f"{second}.lock").open("wb") as new,
        ):
            for lock in (old, new):
                os.utime(lock.name, (self.now / 1000, self.now / 1000))
                fcntl.flock(lock, fcntl.LOCK_EX)
            with patch.object(comms, "process_starts", return_value={42: start}):
                self.assertEqual(self.snapshot(), [])
                self.now += 10
                self.send(body="'old conversation'")
                initial = comms.connection_snapshot(self.terms, self.root, self.cache)
                old_key = initial["rows"][0]["link"]["key"]
                peer["binding"] = initial["bindings"]["t5"]

                self.now += 10
                peer["title"] = "second | repo"
                log = comms.observe(self.terms, self.root, ["t3", "t5"], cache=self.cache)
                self.assertEqual(log["events"], [])
                resumed = comms.connection_snapshot(self.terms, self.root, self.cache)
                self.assertEqual(resumed["bindings"]["t5"]["thread"], second)
                self.assertEqual(resumed["rows"], [])

                self.now += 10
                self.send(body="'new conversation'")
                (row,) = self.snapshot()
                self.assertNotEqual(row["link"]["key"], old_key)
                log = comms.observe(self.terms, self.root, ["t3", "t5"], cache=self.cache)
                self.assertEqual([event["body"] for event in log["events"]], ["new conversation"])

                facts = {
                    "t3": {
                        "address": "t3",
                        "created_ms": 1,
                        "labels": {"herdr.space": "space3", "agent.session": "t3"},
                    },
                    "t5": {
                        "address": "t5",
                        "created_ms": 1,
                        "labels": {"herdr.space": "space5"},
                        "foreground": {
                            "pid": 42,
                            "cwd": "/launcher",
                            "argv": ["codex", "-C", "/repo"],
                        },
                        "report": {"title": "second | repo"},
                    },
                }
                with patch.object(
                    comms.subprocess,
                    "check_output",
                    side_effect=lambda args, **_: json.dumps(facts[args[-1]]),
                ):
                    comms.stop_between(self.cache, "t3", "t5", root=self.root)
                self.assertFalse(self.snapshot()[0]["link"]["open"])

    def test_address_only_receipts_require_a_previous_occupancy_observation_even_with_a_label(self):
        self.send(body="'before first observation'")
        self.now += 10
        self.assertEqual(
            comms.observe(self.terms, self.root, ["t3", "t5"], cache=self.cache)["events"], []
        )
        self.assertEqual(self.snapshot(), [])

        self.now += 10
        self.send(body="'after first observation'")
        (row,) = self.snapshot()
        self.assertEqual(row["sent"], 1)
        log = comms.observe(self.terms, self.root, ["t3", "t5"], cache=self.cache)
        self.assertEqual([event["body"] for event in log["events"]], ["after first observation"])

    def test_standalone_reader_requires_matching_public_handshake(self):
        source = "12345678-1234-4abc-8def-123456789abc"
        dest = "22345678-1234-4abc-8def-123456789abc"
        self.terms[0]["session"] = source
        self.terms[1]["session"] = dest
        self.now = int(datetime.now().timestamp() * 1000)
        app_home = self.root / "herdr"
        mod_path = app_home / "mods/muthur-agents"
        mod_path.mkdir(parents=True)
        for name in ("comms.py", "codex_identity.py", "comms_links.py", "relay_receipts.py"):
            shutil.copyfile(mod.with_name(name), mod_path / name)

        def read(*args):
            result = subprocess.run(
                [sys.executable, str(mod_path / "comms.py"), json.dumps(self.terms), *args],
                env={**os.environ, "CODEX_HOME": str(self.root), "HERDR_APP_HOME": str(app_home)},
                capture_output=True,
                text=True,
                timeout=5,
                check=True,
            )
            return json.loads(result.stdout)

        def record(thread, kind, at, data):
            self.ordinal += 1
            self.db.execute(
                "INSERT INTO thread_items VALUES (?,?,?,?,?,?,?)",
                (thread, str(self.ordinal), kind, json.dumps(data), self.ordinal, at, None),
            )
            self.db.commit()

        nonce = "7" * 32
        hello = f"HELLO {source} {dest} {nonce}"
        record(
            source,
            "agentMessage",
            self.now - 20,
            dict(phase="final_answer", text=f"RELAY/1 {hello}"),
        )
        record(
            dest,
            "userMessage",
            self.now - 15,
            {"content": [{"type": "text", "text": f"OTHER/1 {hello}"}]},
        )
        record(
            dest,
            "agentMessage",
            self.now,
            dict(phase="final_answer", text=f"RELAY/1 ACK {source} {dest} {nonce}"),
        )
        self.assertEqual(read(), [], "delivery must match the protocol marker")

        record(
            dest,
            "userMessage",
            self.now - 10,
            {"content": [{"type": "text", "text": f"RELAY/1 {hello}"}]},
        )
        report = read("--snapshot", str(self.cache))
        self.assertEqual(
            {(row["source"], row["dest"], row["sent"]) for row in report["rows"]},
            {("t3", "t5", 1), ("t5", "t3", 1)},
        )
        self.assertTrue(all(row["link"]["open"] for row in report["rows"]))
        self.assertNotIn("Relay handshake", json.dumps(report))

        inspected = read(json.dumps(["t3", "t5"]))
        self.assertEqual(
            [event["body"] for event in inspected["events"]],
            ["Relay handshake sent", "Relay handshake acknowledged"],
        )
        self.assertEqual({event["transport"] for event in inspected["events"]}, {"relay-handshake"})
        self.assertNotIn("RELAY/1", json.dumps(inspected))


class RelayRouting(unittest.TestCase):
    source = "12345678-1234-4abc-8def-123456789abc"
    sdk = "22345678-1234-4abc-8def-123456789abc"
    replacement = "32345678-1234-4abc-8def-123456789abc"

    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.roles = self.root / "roles.json"
        self.roles.write_text(json.dumps({"team/sdk": self.sdk, "team/comms": self.source}))
        self.panes = {
            "t3": self.pane("t3", "comms", self.source, 31),
            "t5": self.pane("t5", "sdk", self.sdk, 51),
        }
        with closing(sqlite3.connect(self.root / "state_5.sqlite")):
            pass
        self.core = self.start_patch("hc", side_effect=self.command)
        self.start_patch(
            "process_starts", side_effect=lambda pids: {pid: pid * 1000 for pid in pids}
        )
        self.start_patch("live_writer", return_value=True)

    def start_patch(self, name, **kwargs):
        mock = patch.object(relay, name, **kwargs)
        self.addCleanup(mock.stop)
        return mock.start()

    @staticmethod
    def pane(address, space, thread, pid):
        return dict(
            address=address,
            created_ms=pid * 10,
            labels={"herdr.space": space, "agent.session": thread},
            foreground={"pid": pid},
            status={"app": "codex"},
        )

    def command(self, cmd, *args):
        if cmd == "ls":
            return {
                "terminals": [
                    dict(address=address, agent="codex", state="live", status="done")
                    for address in self.panes
                ]
            }
        if cmd == "get":
            return self.panes[args[0]]
        self.assertEqual(cmd, "send")
        return {"started": True, "turn": 7}

    def test_same_role_follows_reopened_pane_and_accepts_reply(self):
        args = (self.root, self.roles)
        original = relay.deliver(self.source, "team/sdk", "task 42", *args)
        self.assertEqual(original["terminal"], "t5")
        self.panes["t5"] = self.pane("t5", "other", self.replacement, 52)
        self.panes["t9"] = self.pane("t9", "sdk", self.sdk, 81)
        next_send = relay.deliver(self.source, "team/sdk", "task 43", *args)
        self.assertEqual(
            (next_send["threadId"], next_send["terminal"], next_send["terminalCreatedMs"]),
            (self.sdk, "t9", 810),
        )
        reply = relay.deliver(self.sdk, "team/comms", "task 43 done", *args)
        self.assertEqual(reply["terminal"], "t3")
        self.assertEqual(
            [c for c in self.core.call_args_list if c.args[0] == "send"],
            [
                call("send", "--json", "t5", "task 42"),
                call("send", "--json", "t9", "task 43"),
                call("send", "--json", "t3", "task 43 done"),
            ],
        )

    def test_role_replacement_requires_explicit_rebinding(self):
        self.panes["t5"] = self.pane("t5", "sdk", self.replacement, 52)
        with self.assertRaisesRegex(ValueError, "one live local Codex pane"):
            relay.deliver(self.source, "team/sdk", "task", self.root, self.roles)
        self.assertFalse(any(c.args[0] == "send" for c in self.core.call_args_list))
        self.roles.write_text(json.dumps({"team/sdk": self.replacement}))
        ack = relay.deliver(self.source, "team/sdk", "task", self.root, self.roles)
        self.assertEqual(ack["threadId"], self.replacement)

    def test_conflicting_live_bindings_hold_the_message(self):
        self.panes["t9"] = self.pane("t9", "sdk", self.sdk, 81)
        with self.assertRaisesRegex(ValueError, "one live local Codex pane"):
            relay.deliver(self.source, self.sdk, "task", self.root, self.roles)
        self.assertFalse(any(c.args[0] == "send" for c in self.core.call_args_list))

    def test_recipient_switch_after_lookup_holds_the_message(self):
        def change_on_second_read(cmd, *args):
            if cmd == "get" and args == ("t5",):
                if self.core.call_args_list.count(call("get", "t5")) == 2:
                    self.panes["t5"] = self.pane("t5", "sdk", self.replacement, 51)
            return self.command(cmd, *args)

        self.core.side_effect = change_on_second_read
        with self.assertRaisesRegex(ValueError, "changed before delivery"):
            relay.deliver(self.source, self.sdk, "task", self.root, self.roles)
        self.assertFalse(any(c.args[0] == "send" for c in self.core.call_args_list))


class RelayErrors(unittest.TestCase):
    def test_permission_error_on_stderr_names_the_failed_preflight(self):
        process = relay.subprocess.CompletedProcess(
            ["hc", "ls"],
            5,
            "",
            json.dumps(
                {
                    "error": {
                        "kind": "unavailable",
                        "message": "cannot open core start lock: Operation not permitted",
                    }
                }
            ),
        )
        with patch.object(relay.subprocess, "run", return_value=process):
            with self.assertRaisesRegex(ValueError, "Herdr ls failed.*Operation not permitted"):
                relay.hc("ls")
