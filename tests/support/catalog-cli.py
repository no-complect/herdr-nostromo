#!/usr/bin/env python3
"""Fixture CLIs for testing the catalog protocol over real stdin/stdout pipes."""

import json
import os
import sys


def message():
    return json.loads(input())


def send(value):
    print(json.dumps(value), flush=True)


provider = os.environ["FIXTURE_PROVIDER"]
if provider == "codex":
    assert sys.argv[1:] == ["app-server"]
    init = message()
    assert init["method"] == "initialize"
    send({"id": init["id"], "result": {}})
    assert message()["method"] == "initialized"
    for cursor in [None, "page2"]:
        request = message()
        assert request["method"] == "model/list" and request["params"]["cursor"] == cursor
        send(
            {
                "id": request["id"],
                "result": {
                    "data": [
                        {"model": "hidden", "displayName": "Hidden", "hidden": True},
                        {"model": "beta" if cursor else "alpha", "displayName": "Model"},
                    ],
                    "nextCursor": "page2" if cursor is None or os.getenv("REPEAT_CURSOR") else None,
                },
            }
        )
elif provider == "claude":
    q = message()
    assert q["request"]["subtype"] == "initialize"
    send(
        {
            "type": "control_response",
            "response": {
                "request_id": q["request_id"],
                "response": {"models": [{"value": "alpha", "displayName": "Alpha"}]},
            },
        }
    )
elif provider == "pi":
    q = message()
    assert q["type"] == "get_available_models"
    send(
        {
            "type": "response",
            "id": q["id"],
            "data": {"models": [{"provider": "fixture", "id": "alpha", "name": "Alpha"}]},
        }
    )
elif provider == "hermes":
    for method in ["initialize", "session/new"]:
        q = message()
        assert q["method"] == method
        send(
            {
                "jsonrpc": "2.0",
                "id": q["id"],
                "result": {
                    "models": {"availableModels": [{"modelId": "fixture/alpha", "name": "Alpha"}]}
                },
            }
        )
else:
    assert sys.argv[1:] == ["models"]
    print(
        {
            "opencode": "\x1b[32mfixture/alpha\x1b[0m\nfixture/alpha\nirrelevant header",
            "grok": "Available models:\n- alpha (default)\n* default\n* --bad",
            "antigravity": "alpha\tAlpha model\n--bad\tBad",
        }[provider]
    )
