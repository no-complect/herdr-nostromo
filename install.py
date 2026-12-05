#!/usr/bin/env python3
"""Install Nostromo and select it in an open Herdr window."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory, mkdtemp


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
LEGACY_LAYOUT = Path("layouts/muthur.json")
LEGACY_SPACES_MOD = Path("mods/muthur-spaces")
# Replace or archive a file only when it matches a previously shipped version.
PREVIOUS_FILES = json.loads((ROOT / "install-history.json").read_text())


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
        if target.is_file():
            content = target.read_bytes()
            if content == source.read_bytes():
                return False
            previous = PREVIOUS_FILES.get(target.relative_to(HOME_DIR).as_posix(), ())
            if previous and hashlib.sha256(content).hexdigest() in previous:
                return True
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


def known_previous_file(relative):
    target = HOME_DIR / relative
    hashes = PREVIOUS_FILES.get(relative.as_posix())
    if not hashes:
        return False
    return (
        not target.is_symlink()
        and target.is_file()
        and not any(
            (HOME_DIR / directory).is_symlink() for directory in relative.parents if directory.parts
        )
        and hashlib.sha256(target.read_bytes()).hexdigest() in hashes
    )


def install_bindings(write=False, retire_previous=False):
    # A keys file replaces Herdr's whole keymap. Seed a new home with Herdr
    # Desktop 0.1.18's platform defaults, as an ordinary first launch would.
    target = (HOME_DIR / "keys.json").resolve()
    default = "keys.macos.json" if sys.platform == "darwin" else "keys.json"
    original = target.read_bytes() if target.exists() else None
    config = json.loads(
        original if original is not None else (ROOT / "defaults" / default).read_bytes()
    )
    section_name = "layout:" + LAYOUT.stem
    previous_name = "layout:" + LEGACY_LAYOUT.stem
    if not isinstance(config, dict) or not all(
        isinstance(config.get(name, {}), dict) for name in (section_name, previous_name)
    ):
        raise ValueError(f"Expected key binding sections in {target}")
    legacy = HOME_DIR / LEGACY_LAYOUT
    migrate_previous = known_previous_file(LEGACY_LAYOUT) or (
        not legacy.exists() and not legacy.is_symlink()
    )
    previous = config.get(previous_name, {}) if migrate_previous else {}
    section = config.get(section_name, {})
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
    merged = bindings | previous | section
    retire = migrate_previous and retire_previous and previous_name in config
    if not write or (merged == section and not retire):
        return
    config[section_name] = merged
    if retire:
        del config[previous_name]
    write_config(
        target, original, config, backup_prefix="before-nostromo-keys-" if retire else None
    )


def write_config(target, original, config, backup_prefix=None):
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
            if backup_prefix:
                backups = HOME_DIR / "backups"
                backups.mkdir(exist_ok=True)
                backup = Path(mkdtemp(prefix=backup_prefix, dir=backups)) / target.name
                shutil.copy2(target, backup)
                print(f"Saved the previous layout keymap in {backup}.")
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


def archive_muthur_layout():
    if not known_previous_file(LEGACY_LAYOUT):
        return
    preview = LEGACY_LAYOUT.with_suffix(".png")
    theme = Path("themes/muthur.json")
    candidates = [LEGACY_LAYOUT]
    # Keep any artwork another layout or the user's theme setting still uses.
    configs = [HOME_DIR / "settings.json", *(HOME_DIR / "layouts").glob("*.json")]
    try:
        values = [
            json.loads(file.read_text())
            for file in configs
            if file.exists() and file != HOME_DIR / LEGACY_LAYOUT
        ]
    except (OSError, ValueError):
        values = None
    if values is not None and all(isinstance(value, dict) for value in values):
        if not any(value.get("preview") == preview.as_posix() for value in values):
            candidates.append(preview)
        themes = [value.get("theme") for value in values]
        if not any(
            theme.stem in (choice.values() if isinstance(choice, dict) else (choice,))
            for choice in themes
        ):
            candidates.append(theme)
    backups = HOME_DIR / "backups"
    backups.mkdir(exist_ok=True)
    archive = Path(mkdtemp(prefix="muthur-before-nostromo-", dir=backups))
    for name in candidates:
        if known_previous_file(name):
            target = archive / name
            target.parent.mkdir(exist_ok=True)
            (HOME_DIR / name).rename(target)
    print(f"Archived the previous MU/TH/UR layout in {archive}.")


def archive_paths(retired, prefix):
    backups = HOME_DIR / "backups"
    backups.mkdir(exist_ok=True)
    archive = Path(mkdtemp(prefix=prefix, dir=backups))
    for name in retired:
        target = archive / name
        target.parent.mkdir(parents=True, exist_ok=True)
        (HOME_DIR / name).rename(target)
    return archive


def config_strings(value):
    if isinstance(value, str):
        yield value
    elif isinstance(value, dict):
        for child in value.values():
            yield from config_strings(child)
    elif isinstance(value, list):
        for child in value:
            yield from config_strings(child)


def archive_retired_mod_files(payload):
    current_mods = {("mods", mod) for mod in MODS}
    retired = [
        path
        for path in map(Path, PREVIOUS_FILES)
        if path.parts[:2] in current_mods and path not in payload and known_previous_file(path)
    ]

    # Move the old mod as a unit. A local addition or edit keeps it installed.
    spaces = HOME_DIR / LEGACY_SPACES_MOD
    if spaces.is_dir() and not spaces.is_symlink():
        entries = list(spaces.iterdir())
        if entries and all(
            known_previous_file(LEGACY_SPACES_MOD / entry.name) for entry in entries
        ):
            retired.append(LEGACY_SPACES_MOD)

    if not retired:
        return

    configs = [HOME_DIR / "settings.json", *(HOME_DIR / "layouts").glob("*.json")]
    try:
        references = {
            value
            for file in configs
            if file.exists()
            for value in config_strings(json.loads(file.read_text()))
        }
    except (OSError, ValueError) as error:
        print(f"Kept retired mod files because a Herdr configuration could not be read. {error}")
        return

    home = Path(os.path.normpath(HOME_DIR.absolute()))
    paths = {Path(os.path.normpath(value.replace("\\", "/"))) for value in references}
    paths = {path.relative_to(home) if path.is_relative_to(home) else path for path in paths}
    retired = [path for path in retired if not any(ref.is_relative_to(path) for ref in paths)]
    if LEGACY_SPACES_MOD in retired and LEGACY_SPACES_MOD.name in references:
        retired.remove(LEGACY_SPACES_MOD)
    if retired:
        archive = archive_paths(retired, "nostromo-retired-mods-")
        print(f"Archived retired Nostromo mod files in {archive}.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--arcade-sounds",
        action="store_true",
        help="Use the Nostromo blip and rising three-blip alert as Herdr's personal sounds.",
    )
    parser.add_argument(
        "--archive-retired",
        action="store_true",
        help="Back up unchanged files from older Nostromo mods that this layout no longer ships.",
    )
    options = parser.parse_args()
    app = shutil.which("herdr-app")
    if not app:
        raise RuntimeError("Install Herdr Desktop and make herdr-app available on PATH.")
    payload = {file: ROOT / PACKAGE_COPIES.get(file, file) for file in package_files()}
    for file, source in payload.items():
        needs_install(source, HOME_DIR / file)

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
    else:
        subprocess.run([app, "do", "layout.switch", "--name", LAYOUT.stem], check=True)
        archive_muthur_layout()
        install_bindings(write=True, retire_previous=True)
        print("Selected Nostromo. Choose main in Settings → Look to switch back.")

    if options.archive_retired:
        archive_retired_mod_files(payload)


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, RuntimeError, subprocess.CalledProcessError) as error:
        sys.exit(str(error))
