"""Persist cross-space link state and conversation occupancy without message bodies."""

import hashlib
import json
import sqlite3
import time
from contextlib import closing


def endpoint(term, starts):
    born = term.get("born")
    session = term.get("session")
    pid = term.get("pid")
    if born and (session or pid in starts):
        identity = ["session", session] if session else ["process", pid, starts[pid]]
        if term.get("app") == "codex" and not session:
            if not term.get("thread"):
                return None
            identity.append(term["thread"])
        return [term["address"], term["space"], born, identity]


def link_key(left, right):
    pair = sorted([left, right])
    return hashlib.sha256(json.dumps(pair).encode()).hexdigest()


def observed_occupants(db, addresses):
    rows = db.execute(
        """SELECT address, identity, since FROM codex_occupants
           WHERE address IN (SELECT value FROM json_each(?))""",
        (json.dumps(list(addresses)),),
    )
    return {address: (identity, since) for address, identity, since in rows}


def address_receipt_cutoffs(cache, terms, starts, now, *, update):
    """Scope address-only receipts to the conversation observed in each pane."""
    occupants = {
        term["address"]: json.dumps(identity)
        for term in terms
        if term.get("app") == "codex" and (identity := endpoint(term, starts))
    }
    if not occupants:
        return {}

    cutoffs = dict.fromkeys(occupants, float("inf"))
    if update:
        cache.parent.mkdir(parents=True, exist_ok=True)
        connection = sqlite3.connect(cache, timeout=2)
    elif cache.is_file():
        connection = sqlite3.connect(cache.as_uri() + "?mode=ro", uri=True, timeout=0.5)
    else:
        return cutoffs

    with closing(connection) as db, db:
        if update:
            db.execute("""CREATE TABLE IF NOT EXISTS codex_occupants (
                address TEXT PRIMARY KEY, identity TEXT NOT NULL, since INTEGER NOT NULL)""")
        elif not db.execute("SELECT 1 FROM sqlite_master WHERE name='codex_occupants'").fetchone():
            return cutoffs

        observed = observed_occupants(db, occupants)
        changed = [
            (address, identity, now, now, now)
            for address, identity in occupants.items()
            if address not in observed or observed[address][0] != identity
        ]
        if update and changed:
            db.executemany(
                """INSERT INTO codex_occupants(address,identity,since) VALUES (?,?,?)
                ON CONFLICT(address) DO UPDATE SET identity=excluded.identity, since=?
                WHERE identity<>excluded.identity AND since<=?""",
                changed,
            )
            observed = observed_occupants(db, occupants)

        for address, (identity, since) in observed.items():
            if occupants[address] == identity:
                cutoffs[address] = since
    return cutoffs


def sync_links(cache, terms, starts, routes):
    # Only topology and the most recent confirmed turn are durable. The bounded
    # receipt reader remains the sole source of messages, counts and packets.
    ends = {t["address"]: identity for t in terms if (identity := endpoint(t, starts))}
    if len(ends) < 2:
        return
    cache.parent.mkdir(parents=True, exist_ok=True)
    with closing(sqlite3.connect(cache, timeout=2)) as db, db:
        db.execute("""CREATE TABLE IF NOT EXISTS links (
            key TEXT PRIMARY KEY, source TEXT, dest TEXT, confirmed INTEGER, turn INTEGER,
            closed INTEGER NOT NULL DEFAULT 0)""")
        db.execute("CREATE INDEX IF NOT EXISTS links_by_source ON links(source)")
        for (source, dest), row in routes.items():
            if not row["accepted"] or source not in ends or dest not in ends:
                continue
            event = max(row["accepted"], key=lambda e: e["at"])
            key = link_key(ends[source], ends[dest])
            db.execute(
                """INSERT INTO links(key,source,dest,confirmed,turn) VALUES (?,?,?,?,?)
                ON CONFLICT(key) DO UPDATE SET source=excluded.source, dest=excluded.dest,
                confirmed=excluded.confirmed, turn=excluded.turn WHERE excluded.confirmed>links.confirmed""",
                (key, source, dest, event["at"], event["turn"]),
            )
        stored = db.execute(
            """SELECT key, source, dest, confirmed, turn, closed FROM links
                               WHERE source IN (SELECT value FROM json_each(?))""",
            (json.dumps(list(ends)),),
        )
        for key, source, dest, confirmed, turn, closed in stored:
            if dest not in ends or key != link_key(ends[source], ends[dest]):
                continue
            link = dict(
                key=key,
                open=confirmed > closed,
                confirmedAt=confirmed,
                closedAt=closed,
                source=source,
                turn=turn,
            )
            if (source, dest) not in routes and (dest, source) not in routes:
                routes[source, dest] = dict(
                    source=source,
                    dest=dest,
                    at=max(confirmed, closed),
                    last="linked",
                    accepted=[],
                    sent=0,
                    refused=0,
                )
            for direction in [(source, dest), (dest, source)]:
                if direction in routes:
                    routes[direction]["link"] = link


def stop_link(cache, key):
    # A delayed click for a retired pair cannot close a replacement agent's link.
    with closing(sqlite3.connect(cache.as_uri() + "?mode=rw", uri=True, timeout=2)) as db, db:
        if not db.execute("SELECT 1 FROM links WHERE key=?", (key,)).fetchone():
            raise ValueError("This connection is no longer available.")
        db.execute(
            "UPDATE links SET closed=max(confirmed, ?) WHERE key=? AND confirmed>closed",
            (int(time.time() * 1000), key),
        )
