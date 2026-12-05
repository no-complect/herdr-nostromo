import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest


AGENTS = Path(__file__).resolve().parents[1] / "mods/muthur-agents"
spec = importlib.util.spec_from_file_location("orbit_context", AGENTS / "orbit_context.py")
context = importlib.util.module_from_spec(spec)
spec.loader.exec_module(context)


class ContextTests(unittest.TestCase):
    def test_counts_only_the_current_segment_and_latest_persistent_snapshot(self):
        result = context.reading(
            {
                "path": "fixture",
                "latest_segment": 1,
                "persistent": {"policy": "new"},
                "events": [
                    {"id": "old", "persistent": "policy", "category": "memory", "tokens": 100},
                    {"id": "new", "persistent": "policy", "category": "memory", "tokens": 9},
                    {"segment": 0, "category": "user", "tokens": 55},
                    {"segment": 1, "category": "user", "tokens": 8},
                    {"segment": 1, "category": "calls", "tokens": 5},
                ],
                "reported": {"input": 22, "window": 100, "kind": "context"},
            }
        )
        self.assertEqual(result["counts"], {"files": 0, "tools": 5, "setup": 9, "chat": 8})
        self.assertEqual((result["input"], result["window"], result["estimated"]), (22, 100, True))

    def test_optional_reader_failure_states(self):
        for data, state in [
            ({}, "unmatched"),
            ({"unchanged": True}, "unchanged"),
            ({"error": "unreadable"}, "unavailable"),
        ]:
            with self.subTest(data=data):
                self.assertEqual(context.reading(data), {"state": state})

    def test_missing_optional_mod_through_installed_script(self):
        with tempfile.TemporaryDirectory() as directory:
            script = Path(directory) / "mods/muthur-agents/orbit_context.py"
            script.parent.mkdir(parents=True)
            shutil.copyfile(AGENTS / "orbit_context.py", script)
            result = subprocess.check_output(
                [sys.executable, str(script), "{}"], text=True, timeout=5
            )
            self.assertEqual(json.loads(result), {"state": "missing"})


class CatalogTests(unittest.TestCase):
    def run_reader(self, provider, **env):
        with tempfile.TemporaryDirectory() as directory:
            executable = Path(directory) / "agent with spaces"
            shutil.copyfile(Path(__file__).parent / "support/catalog-cli.py", executable)
            executable.chmod(0o755)
            return subprocess.run(
                [sys.executable, str(AGENTS / "agent-models.py"), provider, str(executable)],
                env={**os.environ, "FIXTURE_PROVIDER": provider, **env},
                capture_output=True,
                text=True,
                timeout=20,
            )

    def test_catalogs_through_all_supported_cli_protocols(self):
        expected = {
            "codex": ["alpha", "beta"],
            "claude": ["alpha"],
            "pi": ["fixture/alpha"],
            "hermes": ["fixture/alpha"],
            "opencode": ["fixture/alpha"],
            "grok": ["alpha"],
            "antigravity": ["alpha"],
        }
        for provider, ids in expected.items():
            with self.subTest(provider=provider):
                result = self.run_reader(provider)
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertEqual([m["id"] for m in json.loads(result.stdout)], ids)

    def test_repeating_cursor_fails_without_emitting_partial_catalog(self):
        result = self.run_reader("codex", REPEAT_CURSOR="1")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("Could not read", result.stderr)
        self.assertEqual(result.stdout, "")
