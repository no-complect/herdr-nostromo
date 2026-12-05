"""Read Grok's status-line payload and report its active workspace."""

import json
import sys

from workspace_report import publish


if __name__ == "__main__":
    try:
        status = json.load(sys.stdin)
        publish("grok", status.get("session_id"), status.get("cwd"))
    except (AttributeError, ValueError):
        pass
