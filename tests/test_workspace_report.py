"""Check the workspace publisher's terminal binding and recovery behavior."""

import json
from pathlib import Path
import sys
import unittest
from unittest.mock import patch


sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "mods/muthur-console/workspace"))
import workspace_report


class WorkspaceReportTests(unittest.TestCase):
    def setUp(self):
        patcher = patch.dict(workspace_report.os.environ, {"HC_TERMINAL_ID": "t1"})
        patcher.start()
        self.addCleanup(patcher.stop)
        self.terminal = {
            "address": "t1",
            "state": "live",
            "created_ms": 1000,
            "foreground": {"pid": 25},
            "labels": {},
        }
        patcher = patch.object(workspace_report, "core", side_effect=self.command)
        self.command_mock = patcher.start()
        self.addCleanup(patcher.stop)

    def command(self, *args):
        if args == ("get", "t1", "--json"):
            return self.terminal
        if args[:2] == ("label", "t1"):
            key, _, value = args[2].partition("=")
            if value:
                self.terminal["labels"][key] = value
            else:
                self.terminal["labels"].pop(key, None)
            return {}
        self.fail(f"Unexpected Core command {args}")

    def report(self):
        return json.loads(self.terminal["labels"]["nostromo.workspace"])

    def test_publishes_a_session_and_replaces_it_when_the_same_process_switches(self):
        self.assertTrue(workspace_report.publish("pi", "one", "/work/tree-one", owner=25))
        self.assertEqual(
            self.report(),
            {
                "version": 1,
                "provider": "pi",
                "session": "one",
                "cwd": "/work/tree-one",
                "pid": 25,
                "created": 1000,
            },
        )
        self.assertTrue(workspace_report.publish("pi", "two", "/work/tree-two", owner=25))
        self.assertEqual(self.report()["session"], "two")
        self.assertEqual(self.report()["cwd"], "/work/tree-two")

        self.command_mock.reset_mock()
        self.assertTrue(workspace_report.publish("pi", "two", "/work/tree-two", owner=25))
        self.command_mock.assert_called_once_with("get", "t1", "--json")

    def test_never_writes_to_a_reused_terminal_or_clears_another_owner(self):
        with patch.object(workspace_report.time, "sleep"):
            self.assertFalse(workspace_report.publish("opencode", "obsolete", "/wrong", owner=10))
        self.assertEqual(self.terminal["labels"], {})
        workspace_report.publish("opencode", "new", "/correct", owner=25)
        with patch.object(workspace_report.time, "sleep"):
            self.assertFalse(workspace_report.publish("opencode", "", "", owner=10))
        self.assertEqual(self.report()["session"], "new")
        self.assertTrue(workspace_report.publish("opencode", "", "", owner=25))
        self.assertEqual(self.terminal["labels"], {})

    def test_grok_status_line_must_be_descended_from_the_foreground(self):
        with patch.object(workspace_report, "ancestors", return_value={7, 25}):
            self.assertTrue(workspace_report.publish("grok", "worktree", "/work/tree"))
        self.assertEqual(self.report()["pid"], 25)
        with patch.object(workspace_report, "ancestors", return_value={9, 10}):
            with patch.object(workspace_report.time, "sleep"):
                self.assertFalse(workspace_report.publish("grok", "obsolete", "/old"))
        self.assertEqual(self.report()["session"], "worktree")

    def test_ignores_invalid_paths_and_missing_terminal_environment(self):
        for path in ("../relative", "/contains\nnewline", ""):
            self.assertFalse(workspace_report.publish("pi", "one", path, owner=25))
        with patch.dict(workspace_report.os.environ, {"HC_TERMINAL_ID": ""}):
            self.assertFalse(workspace_report.publish("pi", "one", "/valid", owner=25))
        self.command_mock.assert_not_called()


if __name__ == "__main__":
    unittest.main()
