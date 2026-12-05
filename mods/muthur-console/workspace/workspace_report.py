"""Publish an agent's live workspace to the Herdr terminal that owns it."""

import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time


LABEL = "nostromo.workspace"
PROVIDERS = {"pi", "grok", "opencode"}


def core(*args):
    result = subprocess.run(["hc", *args], capture_output=True, text=True, timeout=1, check=True)
    return json.loads(result.stdout)


def ancestors():
    result = subprocess.run(
        ["ps", "-axo", "pid=,ppid="],
        capture_output=True,
        text=True,
        timeout=1,
        check=True,
    )
    parents = {}
    for row in result.stdout.splitlines():
        pid, parent = map(int, row.split())
        parents[pid] = parent

    ancestry = set()
    pid = os.getppid()
    while pid > 1 and pid not in ancestry:
        ancestry.add(pid)
        pid = parents.get(pid, 0)
    return ancestry


def publish(provider, session, cwd, *, owner=None):
    address = os.environ.get("HC_TERMINAL_ID", "")
    if provider not in PROVIDERS or not re.fullmatch(r"t[0-9a-z]+", address):
        return False
    if owner is not None and (type(owner) is not int or owner <= 0):
        return False
    if not isinstance(session, str) or not isinstance(cwd, str):
        return False
    clearing = not session and not cwd
    if not clearing and (
        not session
        or len(session) > 256
        or len(cwd) > 4096
        or not Path(cwd).is_absolute()
        or any(ord(char) < 32 or ord(char) == 127 for char in cwd)
    ):
        return False

    try:
        owners = {owner} if owner is not None else {os.getppid()}
        checked_ancestry = owner is not None
        for delay in (0, 0.15, 0.25, 0.35, 0.45):
            if delay:
                time.sleep(delay)
            terminal = core("get", address, "--json")
            if terminal.get("address") != address or terminal.get("state") != "live":
                return False
            pid = (terminal.get("foreground") or {}).get("pid")
            created = terminal.get("created_ms")
            if pid not in owners and not checked_ancestry:
                checked_ancestry = True
                try:
                    owners.update(ancestors())
                except (OSError, ValueError, subprocess.SubprocessError):
                    pass
            if pid not in owners or type(created) is not int or created <= 0:
                continue

            before = (terminal.get("labels") or {}).get(LABEL, "")
            if clearing:
                previous = json.loads(before) if before else {}
                if previous.get("pid") != pid or previous.get("provider") != provider:
                    return False
                value = ""
            else:
                value = json.dumps(
                    dict(
                        version=1,
                        provider=provider,
                        session=session,
                        cwd=cwd,
                        pid=pid,
                        created=created,
                    ),
                    ensure_ascii=False,
                    separators=(",", ":"),
                )
            if before != value:
                core("label", address, f"{LABEL}={value}", "--json")
            return True
    except (AttributeError, OSError, ValueError, subprocess.SubprocessError):
        return False
    return False


if __name__ == "__main__" and len(sys.argv) == 5:
    try:
        provider, owner, session, cwd = sys.argv[1:]
        sys.exit(0 if publish(provider, session, cwd, owner=int(owner)) else 1)
    except ValueError:
        sys.exit(1)
