"""Read bounded, local Codex command receipts. Expose message text only for an explicitly inspected pair."""

import json
import os
import re
import shlex
import sqlite3
import subprocess
import sys
import time
from collections import Counter
from contextlib import closing
from pathlib import Path

from codex_identity import (
    cached_thread,
    codex_home,
    connect,
    process_starts,
    terminal_facts,
    thread_ids,
)
from comms_links import address_receipt_cutoffs, endpoint, link_key, stop_link, sync_links
import relay_receipts

# Keep the previous relay runnable until its replacement is published during an upgrade.
from codex_identity import live_writer as live_writer, thread_id as thread_id


def command_args(command):
    try:
        args = shlex.split(command)
        if (
            len(args) == 3
            and Path(args[0]).name in {"sh", "bash", "zsh"}
            and args[1] in {"-c", "-lc"}
        ):
            command = args[2]
            args = shlex.split(command)
    except (TypeError, ValueError):
        return None
    return command, args


def literal_body(command, body):
    # Shell substitutions and redirected input cannot be reconstructed from a command record.
    if command.rstrip().endswith(" " + shlex.quote(body)):
        return body
    if not any(c in body for c in '\\"$`') and command.rstrip().endswith(' "' + body + '"'):
        return body


def send_args(command):
    parsed = command_args(command) if command and "send" in command else None
    if not parsed:
        return None
    command, args = parsed
    if len(args) < 4 or Path(args[0]).name != "hc" or args[1] != "send":
        return None
    i = 2
    while i < len(args) and args[i].startswith("-"):
        if args[i] in {"--if", "--timeout"}:
            i += 2
        elif args[i] in {"--json", "--force", "--wait"}:
            i += 1
        else:
            return None
    if len(args) == i + 2 and re.fullmatch(r"t[0-9a-z]+", args[i]):
        return args[i], literal_body(command, args[-1])
    return None


def relay_send_args(command):
    parsed = command_args(command) if command and "muthur-agents/relay.py" in command else None
    if not parsed:
        return None
    command, args = parsed
    if (
        len(args) == 5
        and Path(args[0]).name == "python3"
        and Path(args[1]).parts[-2:] == ("muthur-agents", "relay.py")
        and args[2] == "send"
    ):
        return args[3], literal_body(command, args[4])


def stop_between(cache, sender, recipient, root=None):
    terms = []
    for address in (sender, recipient):
        if not re.fullmatch(r"t[0-9a-z]+", address):
            raise ValueError("Use a local terminal address for each agent.")
        fact = json.loads(subprocess.check_output(["hc", "get", address], text=True, timeout=3))
        labels = fact.get("labels") or {}
        if fact.get("address") != address or not labels.get("herdr.space"):
            raise ValueError("The agent is no longer in a Space.")
        terms.append(terminal_facts(fact))
    starts = process_starts({t["pid"] for t in terms if t["pid"] and not t["session"]})
    unlabeled_codex = [term for term in terms if term["app"] == "codex" and not term["session"]]
    if unlabeled_codex:
        root = root or codex_home()
        with closing(connect(root, "state_5.sqlite")) as db:
            resolved = thread_ids(db, unlabeled_codex, starts, root)
        for term in unlabeled_codex:
            term["thread"] = resolved[term["address"]]
    identities = [endpoint(t, starts) for t in terms]
    if not all(identities) or terms[0]["space"] == terms[1]["space"]:
        raise ValueError("Two identified agents in different Spaces are required.")
    stop_link(cache, link_key(*identities))


def confirmed_send(kind, target, status, output, prompt, addresses, by_address):
    try:
        ack = json.loads(output or "null")
    except (TypeError, ValueError):
        return None
    if not isinstance(ack, dict):
        return None
    if kind == "mcpToolCall":
        dest = addresses.get(target)
        if dest and ack.get("threadId") == target:
            return dest, prompt, "sent", None, None, "codex"
        return None
    relay = relay_send_args(target)
    if relay:
        intended, body = relay
        thread = ack.get("threadId")
        dest = addresses.get(thread) if isinstance(thread, str) else None
        if (
            status == 0
            and ack.get("started") is True
            and ack.get("target") == intended
            and dest
            and dest == ack.get("terminal")
            and by_address[dest].get("born") == ack.get("terminalCreatedMs")
        ):
            return dest, body, "sent", ack.get("turn"), None, "herdr-relay"
        return None
    command = send_args(target)
    if not command:
        return None
    dest, body = command
    if status == 0 and ack.get("started") is True:
        return dest, body, "sent", ack.get("turn"), None, "herdr"
    error = ack.get("error")
    if status and isinstance(error, dict) and error.get("kind") in {"blocked", "status_mismatch"}:
        return dest, body, "refused", None, error["kind"], "herdr"


def receipts(history, addresses, born, by_address, cutoff, pair):
    handshake_messages = []
    for tid, address in addresses.items():
        if pair and address not in pair:
            continue
        rows = history.execute(
            """
            SELECT CASE WHEN item_type IN ('agentMessage','userMessage') THEN created_at_ms
                        ELSE COALESCE(completed_at_ms,created_at_ms) END,
                   item_id, item_type,
                   CASE item_type WHEN 'commandExecution' THEN json_extract(item_json,'$.command')
                        WHEN 'mcpToolCall' THEN json_extract(item_json,'$.arguments.threadId') END,
                   CASE WHEN item_type='commandExecution' THEN json_extract(item_json,'$.exitCode') END,
                   CASE item_type
                       WHEN 'commandExecution' THEN substr(json_extract(item_json,'$.aggregatedOutput'),1,2048)
                       WHEN 'mcpToolCall' THEN json_extract(item_json,'$.result.content[0].text')
                       WHEN 'agentMessage' THEN json_extract(item_json,'$.text')
                       WHEN 'userMessage' THEN (
                           SELECT group_concat(json_extract(value,'$.text'),char(10))
                           FROM json_each(item_json,'$.content')
                           WHERE CASE type WHEN 'object' THEN json_extract(value,'$.type') END='text'
                       )
                   END,
                   CASE WHEN :inspect AND item_type='mcpToolCall'
                        THEN substr(json_extract(item_json,'$.arguments.prompt'),1,8193) END
            FROM thread_items WHERE thread_id=:thread AND rollout_ordinal >= COALESCE((
                SELECT rollout_ordinal FROM thread_items WHERE thread_id=:thread
                ORDER BY rollout_ordinal DESC LIMIT 1 OFFSET 511),0)
              AND created_at_ms>=:since
              AND (item_type IN ('commandExecution','mcpToolCall') OR (
                  item_type IN ('agentMessage','userMessage')
                  AND instr(item_json,:tag)>0))
              AND CASE WHEN json_valid(item_json) THEN
                CASE item_type
                    WHEN 'commandExecution' THEN json_extract(item_json,'$.command') LIKE '%hc send %'
                        OR json_extract(item_json,'$.command') LIKE '%muthur-agents/relay.py%'
                    WHEN 'mcpToolCall' THEN json_extract(item_json,'$.server')='codex_tui'
                        AND json_extract(item_json,'$.tool')='send_message_to_thread'
                        AND json_extract(item_json,'$.status')='completed'
                        AND json_extract(item_json,'$.error') IS NULL
                        AND COALESCE(json_extract(item_json,'$.result.isError'),0)=0
                    WHEN 'agentMessage' THEN json_extract(item_json,'$.phase')='final_answer'
                    WHEN 'userMessage' THEN 1
                END
            END ORDER BY rollout_ordinal
            """,
            dict(
                thread=tid,
                since=max(cutoff, born[address]),
                inspect=bool(pair),
                tag=relay_receipts.TAG,
            ),
        )
        for at, item, kind, target, status, output, prompt in rows:
            if kind in {"agentMessage", "userMessage"}:
                handshake_messages.append((tid, kind, at, item, output))
                continue
            receipt = confirmed_send(kind, target, status, output, prompt, addresses, by_address)
            if not receipt:
                continue
            dest, body, key, turn, reason, transport = receipt
            yield dict(
                source=address,
                dest=dest,
                at=at,
                id=item,
                kind=key,
                turn=turn,
                reason=reason,
                transport=transport,
                body=body[:8192] if pair and body is not None else None,
                truncated=bool(pair and body and len(body) > 8192),
            )
    yield from relay_receipts.events(handshake_messages, addresses, born, by_address, pair)


def observe(terms, root, pair=None, snapshot=False, starts=None, cache=None):
    by_address = {t["address"]: t for t in terms}
    now = int(time.time() * 1000)
    cutoff = now - 86400000
    if starts is None:
        starts = process_starts({t["pid"] for t in terms if t.get("pid") and not t.get("session")})
    with closing(connect(root, "state_5.sqlite")) as db:
        bindings = thread_ids(db, (t for t in terms if t.get("app") == "codex"), starts, root)
    multiplicity = Counter(bindings.values())
    addresses = {tid: addr for addr, tid in bindings.items() if tid and multiplicity[tid] == 1}
    born = {
        t["address"]: max(
            t.get("born") or 0, 0 if t.get("session") else starts.get(t.get("pid"), 0)
        )
        for t in terms
    }

    cutoffs = None
    if cache is not None:
        identified = [dict(by_address[addr], thread=tid) for tid, addr in addresses.items()]
        cutoffs = address_receipt_cutoffs(
            cache, identified, starts, now, update=snapshot and pair is None
        )

    routes = {}
    events = []
    with closing(connect(root, "thread_history_1.sqlite")) as history:
        for event in receipts(history, addresses, born, by_address, cutoff, pair):
            source, dest, at = event["source"], event["dest"], event["at"]
            peer = by_address.get(dest)
            if not peer or peer["space"] == by_address[source]["space"] or at < born[dest]:
                continue
            if cutoffs is not None and event["transport"] == "herdr" and peer.get("app") == "codex":
                if at < cutoffs.get(dest, float("inf")):
                    continue
            if pair:
                if dest in pair:
                    events.append(event)
                continue

            row = routes.setdefault(
                (source, dest),
                dict(source=source, dest=dest, sent=0, refused=0, at=0, last="", accepted=[]),
            )
            key = event["kind"]
            row[key] += 1
            if key == "sent":
                row["accepted"].append(dict(id=event["id"], at=at, turn=event["turn"]))
            if at > row["at"]:
                row.update(at=at, last=key)
    if pair:
        events.sort(key=lambda event: (event["at"], event["id"]))
        return {"events": events[-40:], "count": len(events)}
    rows = sorted(routes.values(), key=lambda row: -row["at"])
    if snapshot:
        # Remember a positive match only for this same foreground process.
        verified = {
            address: {"thread": tid, "start": starts[by_address[address]["pid"]]}
            for address, tid in bindings.items()
            if tid
            and multiplicity[tid] == 1
            and not by_address[address].get("session")
            and by_address[address].get("pid") in starts
        }
        return {"rows": rows, "bindings": verified}
    return rows


def connection_snapshot(terms, root, cache):
    starts = process_starts({t["pid"] for t in terms if t.get("pid") and not t.get("session")})
    try:
        result = observe(terms, root, snapshot=True, starts=starts, cache=cache)
    except (sqlite3.Error, OSError):
        result = {"rows": [], "bindings": {}, "historyUnavailable": True}
    routes = {(r["source"], r["dest"]): r for r in result["rows"]}
    linked_terms = []
    for term in terms:
        address = term["address"]
        binding = result["bindings"].get(address)
        thread = binding["thread"] if binding else cached_thread(term, starts)
        if thread and not binding:
            result["bindings"][address] = term["binding"]
        linked_terms.append(dict(term, thread=thread))
    sync_links(cache, linked_terms, starts, routes)
    result["rows"] = sorted(routes.values(), key=lambda row: -row["at"])
    return result


if __name__ == "__main__":
    root = codex_home()
    if sys.argv[1] == "--stop-between":
        app_home = (
            Path(os.environ.get("HERDR_APP_HOME") or "~/.config/herdr-app").expanduser().absolute()
        )
        stop_between(app_home / "data/nostromo-comms.sqlite3", *sys.argv[2:], root=root)
        print(json.dumps({"stopped": True}))
        sys.exit(0)
    if sys.argv[1] == "--stop":
        stop_link(Path(sys.argv[2]), sys.argv[3])
        print(json.dumps({"stopped": True}))
        sys.exit(0)
    query = sys.argv[2] if len(sys.argv) > 2 else None
    pair = json.loads(query) if query and query != "--snapshot" else None
    terms = json.loads(sys.argv[1])
    if query == "--snapshot" and len(sys.argv) > 3:
        print(json.dumps(connection_snapshot(terms, root, Path(sys.argv[3]))))
    else:
        cache = Path(sys.argv[3]) if pair and len(sys.argv) > 3 else None
        print(json.dumps(observe(terms, root, pair, snapshot=query == "--snapshot", cache=cache)))
