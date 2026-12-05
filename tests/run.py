"""Run Nostromo's unit and integration tests, with an optional native install smoke test."""

import argparse
import os
from pathlib import Path
import shutil
import signal
import subprocess
import sys
import tempfile


ROOT = Path(__file__).resolve().parents[1]


def native_install():
    with tempfile.TemporaryDirectory(prefix="nostromo-native-") as app_home:
        env = {**os.environ, "HERDR_APP_HOME": app_home, "PYTHONDONTWRITEBYTECODE": "1"}
        with subprocess.Popen(
            [sys.executable, "install.py"], cwd=ROOT, env=env, start_new_session=True
        ) as process:
            try:
                status = process.wait(timeout=60)
            except subprocess.TimeoutExpired:
                os.killpg(process.pid, signal.SIGKILL)
                raise RuntimeError(
                    "Native install timed out. Run it in a graphical Herdr session."
                ) from None
            if status:
                raise RuntimeError(f"Native installer exited with status {status}.")

        layout = Path(app_home) / "layouts/nostromo.json"
        if layout.read_bytes() != (ROOT / "layouts/nostromo.json").read_bytes():
            raise RuntimeError("The native install did not publish the expected layout.")
        print(
            "Native installer copied the expected layout into a temporary Herdr profile.",
            flush=True,
        )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--native", action="store_true", help="also run the installer with Herdr Desktop"
    )
    args = parser.parse_args()
    commands = ["git", "node"]
    if args.native:
        commands.append("herdr-app")
    for command in commands:
        if not shutil.which(command):
            parser.error(f"{command} must be on PATH")

    env = {**os.environ, "PYTHONDONTWRITEBYTECODE": "1"}
    suite = Path("tests")
    python = subprocess.run(
        [sys.executable, "-m", "unittest", "discover", "-s", str(suite)], cwd=ROOT, env=env
    )
    js_tests = sorted(
        path.relative_to(ROOT).as_posix() for path in (ROOT / suite).glob("*.test.mjs")
    )
    javascript = subprocess.run(
        ["node", "--test", "--test-timeout=30000", *js_tests], cwd=ROOT, env=env
    )
    if python.returncode or javascript.returncode:
        return 1
    if args.native:
        native_install()
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (OSError, RuntimeError) as error:
        sys.exit(str(error))
