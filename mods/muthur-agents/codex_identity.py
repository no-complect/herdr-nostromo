"""Resolve a local Codex conversation from Herdr metadata and read-only Codex state."""

import errno
import os
import re
import sqlite3
import subprocess
import time
from pathlib import Path


def codex_home():
    return Path(os.environ.get("CODEX_HOME") or Path.home() / ".codex").expanduser().absolute()


def connect(root, filename):
    return sqlite3.connect((root / filename).as_uri() + "?mode=ro", uri=True, timeout=0.5)


def process_starts(pids):
    pids = sorted(pid for pid in pids if type(pid) is int and pid > 0)
    if not pids:
        return {}
    result = subprocess.run(
        ["ps", "-p", ",".join(map(str, pids)), "-o", "pid=,lstart="],
        capture_output=True,
        text=True,
        timeout=2,
        env={**os.environ, "LC_ALL": "C"},
    )
    starts = {}
    for row in result.stdout.splitlines():
        pid, stamp = row.strip().split(maxsplit=1)
        starts[int(pid)] = int(time.mktime(time.strptime(stamp, "%a %b %d %H:%M:%S %Y")) * 1000)
    return starts


def live_writer(root, tid, start):
    # A Codex server can own several threads. An active writer corroborates a
    # unique terminal caption and cwd; a leftover lock file alone proves nothing.
    if root is None or not re.fullmatch(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}", tid):
        return False
    try:
        import fcntl

        with (root / "thread-writer-locks" / (tid + ".lock")).open("rb") as lock:
            if os.fstat(lock.fileno()).st_mtime_ns // 1_000_000 < start:
                return False
            try:
                fcntl.flock(lock, fcntl.LOCK_SH | fcntl.LOCK_NB)
            except OSError as error:
                return error.errno in (errno.EACCES, errno.EAGAIN)
    except (ImportError, OSError):
        pass
    return False


def thread_query(db):
    query = "SELECT id, created_at_ms FROM threads WHERE cwd=? AND name=?"
    if any(column[1] == "archived" for column in db.execute("PRAGMA table_info(threads)")):
        query += " AND archived=0"
    return query


def thread_id(db, term, starts, root=None, query=None):
    session = term.get("session")
    if isinstance(session, str) and session:
        return session

    start = starts.get(term.get("pid"))
    cwd = term.get("cwd")
    title = term.get("title")
    if not start or not cwd or not isinstance(title, str):
        return None

    name = title
    name = re.sub(r"^[\s\u2800-\u28ff✳✻]+", "", name)
    name = re.sub(r"^(?:\[[^\]]{0,8}\]\s*)?Action Required\s*\|\s*", "", name, flags=re.I)
    name = name.rsplit(" | ", 1)[0].strip()
    if not name:
        return None

    # An in-place /resume can change the title while keeping the launch command and PID.
    rows = db.execute(query or thread_query(db), (cwd, name)).fetchall()
    writers = [thread for thread, _ in rows if live_writer(root, thread, start)]
    if len(writers) == 1:
        return writers[0]
    if not writers and len(rows) == 1:
        thread, created = rows[0]
        if created is not None and start - 1000 <= created <= start + 8000:
            return thread


def thread_ids(db, terms, starts, root):
    terms = list(terms)
    query = thread_query(db) if any(not term.get("session") for term in terms) else None
    return {term["address"]: thread_id(db, term, starts, root, query) for term in terms}


def cached_thread(term, starts):
    """A caption gap can retain an existing tether, but cannot authorize a new receipt or send."""
    start = starts.get(term.get("pid"))
    binding = term.get("binding")
    if not start or not isinstance(binding, dict) or binding.get("start") != start:
        return None
    thread = binding.get("thread")
    return thread if isinstance(thread, str) and thread else None


def terminal_facts(fact):
    labels = fact.get("labels") or {}
    foreground = fact.get("foreground") or {}
    argv = foreground.get("argv") or []
    cwd = foreground.get("cwd") or fact.get("cwd")
    app = (fact.get("status") or {}).get("app")
    if argv and Path(argv[0]).stem.lower() == "codex":
        app = "codex"
        if len(argv) > 2 and argv[1] in {"-C", "--cd"} and Path(argv[2]).is_absolute():
            cwd = argv[2]

    return dict(
        address=fact["address"],
        space=labels.get("herdr.space"),
        born=fact.get("created_ms"),
        session=labels.get("agent.session"),
        app=app,
        pid=foreground.get("pid"),
        cwd=cwd,
        title=(fact.get("report") or {}).get("title") or fact.get("title"),
    )
