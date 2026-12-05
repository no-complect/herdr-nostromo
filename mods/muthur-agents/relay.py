"""Deliver a local cross-space message to the current pane of a Codex thread."""

import argparse
import json
import os
import re
import subprocess
from contextlib import closing
from pathlib import Path

from codex_identity import (
    codex_home,
    connect,
    live_writer,
    process_starts,
    terminal_facts,
    thread_ids,
)


def hc(*args):
    result = subprocess.run(
        ["hc", *args], text=True, capture_output=True, timeout=75 if args[0] == "send" else 5
    )
    if result.returncode:
        fallback = f"exit {result.returncode}"
        try:
            response = json.loads(result.stderr or result.stdout or "{}")
            error = response.get("error") if isinstance(response, dict) else None
            detail = error.get("message") if isinstance(error, dict) else None
        except ValueError:
            detail = None
        raise ValueError(f"Herdr {args[0]} failed: {detail or fallback}")
    return json.loads(result.stdout)


def target_thread(target, roles):
    if re.fullmatch(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}", target):
        return target
    threads = json.loads(roles.read_text()) if roles.is_file() else {}
    thread = threads.get(target) if isinstance(threads, dict) else None
    if not isinstance(thread, str) or not re.fullmatch(
        r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}", thread
    ):
        raise ValueError("No Codex thread is registered for this role.")
    return thread


def identify(facts, root):
    terms = []
    for fact in facts:
        term = terminal_facts(fact)
        if term["space"] and term["pid"] and term["born"]:
            terms.append(term)
    starts = process_starts({term["pid"] for term in terms})
    live = [term for term in terms if term["pid"] in starts]
    with closing(connect(root, "state_5.sqlite")) as db:
        threads = thread_ids(db, live, starts, root)
    by_thread = {}
    for term in live:
        thread = threads[term["address"]]
        if thread and live_writer(root, thread, 0):
            identity = {key: term[key] for key in ("address", "space", "born", "pid")}
            by_thread.setdefault(thread, []).append(identity)
    return by_thread


def resolve(source, target, root):
    roster = hc("ls")["terminals"]
    facts = [
        hc("get", row["address"])
        for row in roster
        if row.get("agent") == "codex"
        and row.get("state") == "live"
        and re.fullmatch(r"t[0-9a-z]+", row["address"])
    ]
    peers = identify(facts, root)
    if len(peers.get(source, [])) != 1 or len(peers.get(target, [])) != 1:
        raise ValueError("Sender and recipient must each resolve to one live local Codex pane.")
    sender, recipient = peers[source][0], peers[target][0]
    if sender["space"] == recipient["space"]:
        raise ValueError("Select a recipient in another Space.")
    return sender, recipient


def deliver(source, target, message, root, roles):
    thread = target_thread(target, roles)
    sender, recipient = resolve(source, thread, root)
    expected = {source: [sender], thread: [recipient]}
    current = identify([hc("get", peer["address"]) for peer in (sender, recipient)], root)
    if current != expected or target_thread(target, roles) != thread:
        raise ValueError("A relay endpoint changed before delivery. Resolve the route again.")
    ack = hc("send", "--json", recipient["address"], message)
    if ack.get("started") is not True:
        raise ValueError("Herdr did not confirm the recipient turn.")
    return dict(
        started=True,
        turn=ack.get("turn"),
        target=target,
        threadId=thread,
        terminal=recipient["address"],
        terminalCreatedMs=recipient["born"],
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=["resolve", "send"])
    parser.add_argument("target", help="Codex thread ID or a role in the relay role file")
    parser.add_argument("message", nargs="?")
    args = parser.parse_args()
    if (args.mode == "send") != bool(args.message):
        parser.error("Supply a message for send.")
    source = os.environ.get("CODEX_THREAD_ID")
    if not source:
        parser.error("Run this command from the sending Codex thread.")
    root = codex_home()
    home = Path(os.environ.get("HERDR_APP_HOME") or "~/.config/herdr-app").expanduser()
    roles = home / "data/nostromo-relay-roles.json"
    try:
        if args.mode == "resolve":
            thread = target_thread(args.target, roles)
            _, recipient = resolve(source, thread, root)
            result = dict(target=args.target, threadId=thread, terminal=recipient["address"])
        else:
            result = deliver(source, args.target, args.message, root, roles)
    except subprocess.TimeoutExpired:
        parser.exit(1, "The relay timed out. Check the destination before retrying.\n")
    except (OSError, ValueError, KeyError) as error:
        parser.exit(1, f"{error}\n")
    print(json.dumps(result))


if __name__ == "__main__":
    main()
