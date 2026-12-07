#!/usr/bin/env python3
"""Install Nostromo and select it in an open Herdr window."""

import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory


ROOT = Path(__file__).resolve().parent
HOME_DIR = Path(os.environ.get("HERDR_APP_HOME", "~/.config/herdr-app")).expanduser()
MODS = ("muthur-console", "muthur-agents")
LAYOUT = Path("layouts/nostromo.json")
PREVIEW = LAYOUT.with_suffix(".png")
PACKAGE_COPIES = {
    PREVIEW: Path("preview.png"),
    # Herdr restricts imports to a single mod. Keep one source for both views.
    Path("mods/muthur-agents/agent-workspace.js"): Path("mods/muthur-console/agent-workspace.js"),
}


def package_files():
    """List the app-home paths in installation order."""
    for mod in MODS:
        paths = {
            target
            for target, source in PACKAGE_COPIES.items()
            if target.parts[:2] == ("mods", mod) and (ROOT / source).is_file()
        }
        for directory, children, files in os.walk(ROOT / "mods" / mod):
            children[:] = [name for name in children if name not in {"node_modules", "__pycache__"}]
            for name in files:
                path = Path(directory) / name
                if path.is_file() and (
                    name in {"mod.json", "package.json", "LICENSE"}
                    or path.suffix in {".js", ".py", ".svg", ".png", ".gif", ".otf", ".mp3"}
                ):
                    paths.add(path.relative_to(ROOT))

        # Make the images available before the live watcher sees the new entry point.
        yield from sorted(paths, key=lambda path: (path.name == "main.js", path))

    # Publish the layout last so a running window can resolve all its references.
    yield Path("themes/nostromo.json")
    yield PREVIEW
    yield LAYOUT


def publication_order(payload):
    def phase(path):
        if path.parts[0] != "mods":
            return 3
        if path.name == "main.js":
            return 2
        # Publish new dependencies and the backwards-compatible model exports before their callers.
        if path == Path("mods/muthur-agents/field-model.js") or not (HOME_DIR / path).exists():
            return 0
        return 1

    return sorted(payload, key=phase)


def needs_install(source, target):
    if not target.is_symlink():
        if not target.exists():
            return True
        if target.is_file() and target.read_bytes() == source.read_bytes():
            return False
    raise FileExistsError(f"Nostromo would overwrite a different file at {target}.")


def install_file(source, target):
    if not needs_install(source, target):
        return
    target.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=target.parent) as directory:
        staged = Path(directory) / "payload"
        shutil.copyfile(source, staged)
        staged.chmod(0o600)
        try:
            os.link(staged, target)
        except FileExistsError:
            if needs_install(source, target):
                shutil.copymode(target, staged)
                os.replace(staged, target)


def default_bindings():
    bindings = {
        f"ctrl-{shift}{i}": f"muthur-agents.{kind}-{i}"
        for i in range(1, 10)
        for shift, kind in (("", "space"), ("shift-", "agent"))
    }
    if sys.platform == "darwin":
        bindings["cmd-n"] = "muthur-agents.new-space"
        bindings["cmd-alt-f"] = "muthur-agents.toggle-files"
        bindings["cmd-alt-c"] = "muthur-agents.toggle-changes"
        bindings["cmd-alt-a"] = "muthur-agents.toggle-activity"
        bindings["cmd-alt-s"] = "muthur-agents.toggle-scope"
        bindings["cmd-alt-enter"] = "muthur-agents.orient-agent"
        bindings["cmd-alt-]"] = "muthur-agents.next-contact"
        bindings["cmd-alt-["] = "muthur-agents.previous-contact"
        bindings.update(
            {
                f"{modifier}-alt-{i}": f"muthur-agents.{kind}-{i}"
                for i in range(10)
                for modifier, kind in (("cmd", "space"), ("ctrl", "agent"))
            }
        )
    return bindings


def install_bindings(write=False):
    # A keys file replaces Herdr's whole keymap. Seed a new home with Herdr
    # Desktop 0.1.18's platform defaults, as an ordinary first launch would.
    target = (HOME_DIR / "keys.json").resolve()
    default = "keys.macos.json" if sys.platform == "darwin" else "keys.json"
    original = target.read_bytes() if target.exists() else None
    config = json.loads(
        original if original is not None else (ROOT / "defaults" / default).read_bytes()
    )
    section_name = "layout:" + LAYOUT.stem
    if not isinstance(config, dict) or not isinstance(config.get(section_name, {}), dict):
        raise ValueError(f"Expected a {section_name} key binding section in {target}.")
    section = config.get(section_name, {})
    merged = default_bindings() | section
    if write and merged != section:
        config[section_name] = merged
        write_config(target, original, config)


def write_config(target, original, config):
    target.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=target.parent) as directory:
        staged = Path(directory) / target.name
        staged.write_text(json.dumps(config, ensure_ascii=False, indent=2) + "\n")
        staged.chmod(0o600)
        if original is None:
            os.link(staged, target)
        else:
            if target.read_bytes() != original:
                raise RuntimeError(
                    f"{target} changed during installation. Run the installer again."
                )
            shutil.copymode(target, staged)
            os.replace(staged, target)


def install_sounds():
    target = (HOME_DIR / "settings.json").resolve()
    original = target.read_bytes() if target.exists() else None
    config = json.loads(original) if original is not None else {}
    if not isinstance(config, dict) or not isinstance(config.get("sounds", {}), dict):
        raise ValueError(f"Expected a sound settings object in {target}")
    sounds = config.setdefault("sounds", {})
    cues = {
        "done": "mods/muthur-console/sounds/blip.mp3",
        "blocked": "mods/muthur-console/sounds/zap.mp3",
    }
    if any(sounds.get(event) != path for event, path in cues.items()):
        sounds.update(cues)
        write_config(target, original, config)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--arcade-sounds",
        action="store_true",
        help="Use the Nostromo blip and rising three-blip alert as Herdr's personal sounds.",
    )
    options = parser.parse_args(argv)
    app = shutil.which("herdr-app")
    if not app:
        raise RuntimeError("Install Herdr Desktop and make herdr-app available on PATH.")
    payload = {file: ROOT / PACKAGE_COPIES.get(file, file) for file in package_files()}
    conflicts = []
    for file, source in payload.items():
        try:
            needs_install(source, HOME_DIR / file)
        except FileExistsError as error:
            conflicts.append(str(error))
    if conflicts:
        conflicts.append("Move the listed files to a backup location before retrying.")
        raise FileExistsError("\n".join(conflicts))

    install_bindings()

    # Stage the mods together so the checker can resolve their dependencies.
    with TemporaryDirectory() as directory:
        stage = Path(directory)
        for file, source in payload.items():
            if file.parts[0] == "mods":
                (stage / file).parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(source, stage / file)
        for mod in MODS:
            subprocess.run([app, "check", str(stage / "mods" / mod)], check=True)

    for file in publication_order(payload):
        if file == LAYOUT:
            install_bindings(write=True)
        install_file(payload[file], HOME_DIR / file)

    if options.arcade_sounds:
        install_sounds()

    if subprocess.run([app, "status"], capture_output=True).returncode:
        print("Installed Nostromo. Open Herdr and select nostromo in Settings → Look.")
        return False

    subprocess.run([app, "do", "layout.switch", "--name", LAYOUT.stem], check=True)
    print("Selected Nostromo. Choose main in Settings → Look to switch back.")
    return True


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, RuntimeError, subprocess.CalledProcessError) as error:
        sys.exit(str(error))
