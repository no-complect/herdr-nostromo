"""Coverage for the Nostromo installer and its runtime payload."""

from contextlib import ExitStack
import hashlib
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

    def test_replaces_a_known_preview_and_preserves_a_personal_one(self):
        previous = b"previous layout artwork"
        self.preview.parent.mkdir()
        self.preview.write_bytes(previous)
        known = {install.PREVIEW.as_posix(): [hashlib.sha256(previous).hexdigest()]}
        with patch.dict(install.PREVIOUS_FILES, known):
            self.install()
        self.assertEqual(self.preview.read_bytes(), self.gallery_preview)

        personal = b"personal layout artwork"
        self.preview.write_bytes(personal)
        with self.assertRaises(FileExistsError):
            self.install()
        self.assertEqual(self.preview.read_bytes(), personal)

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
        other = self.home / "layouts/keel.json"
        other.parent.mkdir()
        original = b'{"id":"keel"}\n'
        other.write_bytes(original)
        read_bytes = Path.read_bytes
        inspected = []

        def track_reads(path):
            if path == other:
                inspected.append(path)
            return read_bytes(path)

        with patch.object(Path, "read_bytes", track_reads):
            self.install("--archive-retired", running=True)

        self.assertEqual(inspected, [])
        self.assertEqual(other.read_bytes(), original)

    def test_retired_command_art_follows_the_same_opt_in_and_reference_checks(self):
        name = Path("mods/muthur-console/key-glass.png")
        artwork = self.home / name
        artwork.parent.mkdir(parents=True)
        artwork.write_bytes(b"previously shipped command artwork")
        known = {name.as_posix(): [hashlib.sha256(artwork.read_bytes()).hexdigest()]}
        config = self.home / "layouts/custom.json"
        config.parent.mkdir()
        config.write_text(json.dumps({"preview": name.as_posix()}))

        with patch.dict(install.PREVIOUS_FILES, known):
            self.install()
            self.assertTrue(artwork.is_file())
            self.install("--archive-retired")
            self.assertTrue(artwork.is_file())

            config.unlink()
            self.install("--archive-retired")

        self.assertFalse(artwork.exists())
        archive = next((self.home / "backups").glob("nostromo-retired-mods-*"))
        self.assertEqual((archive / name).read_bytes(), b"previously shipped command artwork")

    def test_retired_files_are_backed_up_once_and_customizations_stay_installed(self):
        mod = Path("mods/muthur-agents")
        retired = mod / "field/fix.svg"
        edited = mod / "tabs.js"
        referenced = mod / "providers/codex.svg"
        for name, content in (
            (retired, (install.ROOT / "tools/artwork/fix.svg").read_bytes()),
            (edited, b"edited locally"),
            (referenced, (install.ROOT / "tools/artwork/providers/codex.svg").read_bytes()),
        ):
            target = self.home / name
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(content)

        config = self.home / "layouts/custom.json"
        config.parent.mkdir()
        config.write_text(json.dumps({"preview": referenced.as_posix()}))

        self.install()
        self.assertTrue((self.home / retired).is_file())
        original = (self.home / retired).read_bytes()

        self.install("--archive-retired")
        self.install("--archive-retired")

        archives = list((self.home / "backups").glob("nostromo-retired-mods-*"))
        self.assertEqual(len(archives), 1)
        self.assertEqual((archives[0] / retired).read_bytes(), original)
        self.assertFalse((self.home / retired).exists())
        self.assertEqual((self.home / edited).read_bytes(), b"edited locally")
        self.assertTrue((self.home / referenced).is_file())

    def test_archives_the_legacy_spaces_mod_together_after_its_layout_is_removed(self):
        mod = Path("mods/muthur-spaces")
        known = {}
        (self.home / mod).mkdir(parents=True)
        for name in ("main.js", "mod.json", "LICENSE"):
            content = name.encode()
            (self.home / mod / name).write_bytes(content)
            known[(mod / name).as_posix()] = [hashlib.sha256(content).hexdigest()]

        config = self.home / "layouts/legacy.json"
        config.parent.mkdir()
        config.write_text(json.dumps({"content": {"mod": "muthur-spaces"}}))

        with patch.dict(install.PREVIOUS_FILES, known):
            self.install("--archive-retired")
            self.assertTrue((self.home / mod / "mod.json").is_file())

            config.unlink()
            local_file = self.home / mod / "extra.js"
            local_file.touch()
            self.install("--archive-retired")
            self.assertTrue((self.home / mod / "mod.json").is_file())

            local_file.unlink()
            self.install("--archive-retired")

        self.assertFalse((self.home / mod).exists())
        archived = next((self.home / "backups").glob("nostromo-retired-mods-*")) / mod
        self.assertEqual(
            {path.name for path in archived.iterdir()}, {"main.js", "mod.json", "LICENSE"}
        )

    def test_archive_preserves_equivalent_paths_from_other_layouts(self):
        asset = self.home / "mods/muthur-agents/field/fix.svg"
        asset.parent.mkdir(parents=True)
        asset.write_bytes((install.ROOT / "tools/artwork/fix.svg").read_bytes())
        config = self.home / "layouts/custom.json"
        config.parent.mkdir()
        config.write_text(json.dumps({"preview": "mods/muthur-agents/field/../field/./fix.svg"}))

        self.install("--archive-retired")
        self.assertTrue(asset.is_file())

    def test_interrupted_upgrade_leaves_loadable_mods_and_can_resume(self):
        old = {
            "mods/muthur-console/main.js": 'import "./changes.js"; export default class Console {}',
            "mods/muthur-console/changes.js": "export default class Changes {}",
            "mods/muthur-agents/main.js": (
                'import { agentThreadTitle, focusOrbitAgent, listenForBearings } from "./field.js"; '
                "export default [agentThreadTitle, focusOrbitAgent, listenForBearings];"
            ),
            "mods/muthur-agents/field.js": (
                "export function agentThreadTitle() {} export function focusOrbitAgent() {} "
                "export function listenForBearings() {}"
            ),
            "mods/muthur-agents/field-model.js": "export function agentOrder(agents) { return agents; }",
        }
        known = {name: [hashlib.sha256(text.encode()).hexdigest()] for name, text in old.items()}
        run_process = subprocess.run
        install_file = install.install_file

        def load_mods(home):
            result = run_process(
                [
                    "node",
                    "--import",
                    "./tests/support/register.mjs",
                    "--input-type=module",
                    "--eval",
                    'import { pathToFileURL } from "node:url"; '
                    "for (const path of process.argv.slice(1)) await import(pathToFileURL(path).href);",
                    *[str(home / "mods" / mod / "main.js") for mod in install.MODS],
                ],
                cwd=install.ROOT,
                capture_output=True,
                text=True,
                timeout=10,
            )
            self.assertEqual(result.returncode, 0, result.stderr)

        for checkpoint in ("mods/muthur-console/changes.js", "mods/muthur-agents/field.js"):
            with (
                self.subTest(checkpoint=checkpoint),
                tempfile.TemporaryDirectory(dir=self.home) as directory,
            ):
                home = Path(directory)
                for name, text in old.items():
                    target = home / name
                    target.parent.mkdir(parents=True, exist_ok=True)
                    target.write_text(text)

                def interrupted_copy(source, target):
                    install_file(source, target)
                    if target == home / checkpoint:
                        raise OSError("interrupted upgrade")

                with patch.object(self, "home", home), patch.dict(install.PREVIOUS_FILES, known):
                    with patch.object(install, "install_file", side_effect=interrupted_copy):
                        with self.assertRaisesRegex(OSError, "interrupted upgrade"):
                            self.install()
                    load_mods(home)
                    self.install()
                    load_mods(home)
                    self.assertEqual((home / install.PREVIEW).read_bytes(), self.gallery_preview)


if __name__ == "__main__":
    unittest.main()
