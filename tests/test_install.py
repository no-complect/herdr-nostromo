"""Coverage for the Nostromo installer and its runtime payload."""

from contextlib import ExitStack
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

import install


class InstallTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.home = Path(directory.name)
        self.preview = self.home / install.PREVIEW
        self.gallery_preview = (install.ROOT / "preview.png").read_bytes()

    def install(self, *options, running=False):
        def herdr(command, **_options):
            return subprocess.CompletedProcess(command, int(command[1] == "status" and not running))

        with ExitStack() as stack:
            stack.enter_context(patch.object(install, "HOME_DIR", self.home))
            stack.enter_context(patch.object(install.shutil, "which", return_value="herdr-app"))
            stack.enter_context(patch.object(install.subprocess, "run", side_effect=herdr))
            stack.enter_context(patch.object(install.sys, "argv", ["install.py", *options]))
            stack.enter_context(patch("builtins.print"))
            install.main()

    def test_copies_gallery_preview_to_layout_path_and_can_rerun(self):
        self.install()
        first = self.preview.stat()
        self.install()

        self.assertEqual(self.preview.read_bytes(), self.gallery_preview)
        self.assertEqual(self.preview.stat().st_mtime_ns, first.st_mtime_ns)
        self.assertFalse((self.home / "preview.png").exists())

    def test_installs_the_same_workspace_resolver_inside_each_mod_boundary(self):
        self.install()
        source = install.ROOT / "mods/muthur-console/agent-workspace.js"
        for mod in install.MODS:
            installed = self.home / "mods" / mod / "agent-workspace.js"
            self.assertEqual(installed.read_bytes(), source.read_bytes())

    def test_reports_all_conflicts_before_writing(self):
        previous = b"previous layout artwork"
        self.preview.parent.mkdir()
        self.preview.write_bytes(previous)
        layout = self.home / install.LAYOUT
        layout.write_bytes(b"custom layout")
        with self.assertRaisesRegex(FileExistsError, "Move the listed files") as error:
            self.install()
        self.assertIn(str(self.preview), str(error.exception))
        self.assertIn(str(layout), str(error.exception))
        self.assertEqual(self.preview.read_bytes(), previous)
        self.assertEqual(layout.read_bytes(), b"custom layout")
        self.assertFalse((self.home / "mods").exists())

    def test_payload_keeps_runtime_assets_and_excludes_artwork_masters(self):
        payload = set(install.package_files())
        for name in (
            "mods/muthur-agents/pixels/activity-working.gif",
            "mods/muthur-agents/pixels/lock.png",
            "mods/muthur-agents/providers/LICENSE",
            "mods/muthur-agents/agent-catalog.js",
            "mods/muthur-agents/orbit-drawing.js",
            "mods/muthur-console/pixels/phosphor-glass.png",
            "mods/muthur-console/agent-workspace.js",
            "mods/muthur-console/workspace/workspace_report.py",
            "mods/muthur-console/workspace/report.js",
            "mods/muthur-console/workspace/pi-workspace.js",
            "mods/muthur-console/workspace/grok-workspace.py",
            "mods/muthur-console/workspace/opencode/package.json",
            "mods/muthur-console/workspace/opencode/tui.js",
        ):
            self.assertIn(Path(name), payload)

        self.assertNotIn(Path("mods/muthur-agents/field/fix.svg"), payload)
        self.assertNotIn(Path("mods/muthur-console/tube-glass.png"), payload)

    def test_payload_skips_dependencies_and_python_caches(self):
        mod = Path("mods/muthur-agents")
        for name in ("main.js", "node_modules/example/index.js", "__pycache__/cache.pyc"):
            file = self.home / mod / name
            file.parent.mkdir(parents=True, exist_ok=True)
            file.touch()

        with patch.object(install, "ROOT", self.home):
            payload = list(install.package_files())
        self.assertEqual([path for path in payload if path.is_relative_to(mod)], [mod / "main.js"])

    def test_agents_payload_includes_the_complete_orbit_sprite_sets(self):
        mod = Path("mods/muthur-agents")
        payload = set(install.package_files())
        assets = {
            mod / "field/activity.svg",
            mod / "pixels/activity-working.gif",
            mod / "pixels/ring-bed.png",
            mod / "pixels/ring.gif",
        }
        for index in range(1, 5):
            assets.add(mod / "pixels" / f"star-systems-glow-{index}.png")
        self.assertNotIn(mod / "pixels/wave.gif", payload)
        for body, count in (("planet", 6), ("moon", 2)):
            for variant in range(count):
                for layer in ("", "-depth-1", "-depth-2"):
                    assets.add(mod / "pixels" / f"{body}-{variant}{layer}.png")
        for provider in ("antigravity", "claude", "codex", "grok"):
            assets.add(mod / "pixels/providers" / f"{provider}.png")
        self.assertEqual(assets - payload, set())

    def test_macos_shortcuts_are_added_without_replacing_user_bindings(self):
        keys = self.home / "keys.json"
        custom = {
            "global": {"cmd-1": "space.select:2"},
            "layout:nostromo": {"cmd-alt-f": "app.help"},
        }
        keys.write_text(json.dumps(custom))

        with patch.object(install.sys, "platform", "darwin"):
            self.install()

        installed = json.loads(keys.read_text())
        self.assertEqual(installed["global"], custom["global"])
        self.assertEqual(installed["layout:nostromo"]["cmd-alt-f"], "app.help")
        self.assertEqual(installed["layout:nostromo"]["cmd-alt-a"], "muthur-agents.toggle-activity")
        self.assertEqual(installed["layout:nostromo"]["cmd-alt-s"], "muthur-agents.toggle-scope")

    def test_installing_into_a_running_app_leaves_other_layouts_alone(self):
        other = self.home / "layouts/other.json"
        other.parent.mkdir()
        original = b'{"id":"other"}\n'
        other.write_bytes(original)
        read_bytes = Path.read_bytes
        inspected = []

        def track_reads(path):
            if path == other:
                inspected.append(path)
            return read_bytes(path)

        with patch.object(Path, "read_bytes", track_reads):
            self.install(running=True)

        self.assertEqual(inspected, [])
        self.assertEqual(other.read_bytes(), original)

if __name__ == "__main__":
    unittest.main()
