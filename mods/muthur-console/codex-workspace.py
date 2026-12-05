"""Read a local Codex pane's working directory without attaching to the agent."""

import os
import re
import sqlite3
import sys
from pathlib import Path


def writer_active(root, thread):
    try:
        import fcntl

        with (root / "thread-writer-locks" / (thread + ".lock")).open("rb") as handle:
            try:
                fcntl.flock(handle, fcntl.LOCK_SH | fcntl.LOCK_NB)
            except BlockingIOError:
                return True
    except (ImportError, OSError):
        pass
    return False


def workspace(db, root, session, title):
    if session:
        row = db.execute("SELECT cwd FROM threads WHERE id=?", (session,)).fetchone()
        return row[0] if row else None

    # Named Codex panes can report "thread name | project name". A project
    # label alone cannot distinguish two checkouts with the same basename.
    name, separator, project = title.rpartition(" | ")
    if not separator or not name or not project:
        return None
    rows = db.execute("SELECT id, cwd FROM threads WHERE name=? AND archived=0", (name,))
    paths = {
        cwd
        for thread, cwd in rows
        if project in Path(cwd).parts
        and re.fullmatch(r"[0-9a-f-]{36}", thread)
        and writer_active(root, thread)
    }
    return paths.pop() if len(paths) == 1 else None


if __name__ == "__main__":
    root = Path(os.environ.get("CODEX_HOME") or Path.home() / ".codex").expanduser().resolve()
    try:
        with sqlite3.connect(
            (root / "state_5.sqlite").as_uri() + "?mode=ro", uri=True, timeout=0.25
        ) as db:
            print(workspace(db, root, *sys.argv[1:]) or "")
    except (sqlite3.Error, OSError):
        pass
