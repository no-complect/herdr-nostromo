"""Reduce the optional Context Facey reader's output to instrument readings."""

import json
from pathlib import Path
import subprocess
import sys


GROUP = {
    "files": "files",
    "calls": "tools",
    "results": "tools",
    "runtime": "setup",
    "instructions": "setup",
    "memory": "setup",
    "skills": "setup",
    "environment": "setup",
    "tools": "setup",
    "user": "chat",
    "assistant": "chat",
    "summary": "chat",
}


def reading(data):
    if data.get("unchanged"):
        return {"state": "unchanged"}
    if data.get("error"):
        return {"state": "unavailable"}
    if not data.get("path"):
        return {"state": "unmatched"}

    # Match the inspector's since-compaction view. Persistent setup records
    # survive a boundary, with only the latest copy of each snapshot counted.
    events = data.get("events", [])
    latest = data.get("latest_segment", 0)
    persistent = data.get("persistent", {})
    counts = dict.fromkeys(("files", "tools", "setup", "chat"), 0)
    for event in events:
        key = event.get("persistent")
        current = persistent.get(key) == event.get("id") if key else event.get("segment") == latest
        group = GROUP.get(event.get("category"))
        if group and current:
            counts[group] += event["tokens"]

    usage = data.get("reported") or {}
    return {
        "state": "ready",
        "counts": counts,
        "input": usage.get("input"),
        "window": usage.get("window"),
        "estimated": usage.get("kind") == "context",
        "model": data.get("model"),
        "signature": data.get("signature"),
        "path": data["path"],
    }


def main():
    reader = Path(__file__).resolve().parents[1] / "herdr-context-facey" / "inspect_session.py"
    if not reader.is_file():
        return {"state": "missing"}
    try:
        result = subprocess.run(
            [sys.executable, str(reader), "--request", sys.argv[1]],
            check=True,
            capture_output=True,
            timeout=16,
        )
        return reading(json.loads(result.stdout))
    except (OSError, subprocess.SubprocessError, ValueError, TypeError, KeyError):
        return {"state": "unavailable"}


if __name__ == "__main__":
    print(json.dumps(main()))
