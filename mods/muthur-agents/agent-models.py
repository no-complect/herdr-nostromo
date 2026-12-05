"""Read the model catalog from an installed agent without sending a prompt."""

import json
import os
import re
import subprocess
import sys
import threading
import time
from contextlib import contextmanager
from queue import Empty, Queue

catalog_timeout = 12
terminal_escape = re.compile(r"\x1b\[[0-?]*[ -/]*[@-~]")
model_token = r"[A-Za-z0-9_][A-Za-z0-9._:/@+\[\]-]*"


@contextmanager
def protocol(argv):
    with subprocess.Popen(
        argv,
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        text=True,
        encoding="utf-8",
        errors="replace",
    ) as process:
        messages = Queue()
        deadline = time.monotonic() + catalog_timeout

        def read_lines():
            try:
                for line in process.stdout:
                    try:
                        message = json.loads(line)
                    except ValueError:
                        continue
                    if isinstance(message, dict):
                        messages.put(message)
            finally:
                messages.put(None)

        reader = threading.Thread(target=read_lines, daemon=True)
        reader.start()

        def send(message):
            print(json.dumps(message), file=process.stdin, flush=True)

        def receive(match):
            while time.monotonic() < deadline:
                try:
                    message = messages.get(timeout=max(0, deadline - time.monotonic()))
                except Empty:
                    break
                if message is None:
                    raise RuntimeError("Agent closed its catalog connection.")
                if match(message):
                    return message
            raise TimeoutError("Agent did not return its model catalog.")

        try:
            yield send, receive
        finally:
            if process.poll() is None:
                process.terminate()
                try:
                    process.wait(timeout=0.4)
                except subprocess.TimeoutExpired:
                    process.kill()
                    process.wait()
            reader.join(timeout=0.4)


def codex_models(executable):
    # The app server's model/list is the same catalog used by Codex clients.
    with protocol([executable, "app-server"]) as (send, receive):
        send(
            {
                "method": "initialize",
                "id": 0,
                "params": {
                    "clientInfo": {"name": "nostromo", "version": "1"},
                },
            }
        )
        receive(lambda message: message.get("id") == 0)["result"]
        send({"method": "initialized"})
        cursor = None
        seen_cursors = set()
        request_id = 1
        while True:
            send(
                {
                    "method": "model/list",
                    "id": request_id,
                    "params": {
                        "includeHidden": False,
                        "limit": 100,
                        "cursor": cursor,
                    },
                }
            )
            result = receive(lambda message: message.get("id") == request_id)["result"]
            for model in result["data"]:
                if not model.get("hidden"):
                    yield model["model"], model["displayName"]
            cursor = result.get("nextCursor")
            if cursor is None:
                return
            if cursor in seen_cursors:
                raise RuntimeError("Agent repeated a catalog page.")
            seen_cursors.add(cursor)
            request_id += 1


def claude_models(executable):
    # The Agent SDK obtains supportedModels from the CLI's initialize response.
    args = [
        executable,
        "--print",
        "--input-format",
        "stream-json",
        "--output-format",
        "stream-json",
        "--verbose",
        "--no-session-persistence",
        "--strict-mcp-config",
        "--tools",
        "",
    ]
    with protocol(args) as (send, receive):
        send(
            {
                "type": "control_request",
                "request_id": "models",
                "request": {"subtype": "initialize"},
            }
        )
        reply = receive(
            lambda message: (
                message.get("type") == "control_response"
                and message["response"].get("request_id") == "models"
            )
        )
        for model in reply["response"]["response"]["models"]:
            yield model["value"], model["displayName"]


def pi_models(executable):
    with protocol([executable, "--mode", "rpc", "--no-session"]) as (send, receive):
        send({"type": "get_available_models", "id": "models"})
        reply = receive(
            lambda message: message.get("type") == "response" and message.get("id") == "models"
        )
        for model in reply["data"]["models"]:
            yield model["provider"] + "/" + model["id"], model["name"]


def catalog_output(executable, *args):
    result = subprocess.run(
        [executable, *args],
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=catalog_timeout,
        check=True,
        env={**os.environ, "NO_COLOR": "1", "TERM": "dumb"},
    )
    return terminal_escape.sub("", result.stdout)


def opencode_models(executable):
    for line in catalog_output(executable, "models").splitlines():
        model = line.strip()
        if re.fullmatch(model_token + "/" + model_token, model):
            yield model, model


def grok_models(executable):
    models = catalog_output(executable, "models").partition("Available models:")[2]
    for line in models.splitlines():
        match = re.fullmatch(r"[-*]\s+(" + model_token + r")(?:\s+\(default\))?", line.strip())
        if match:
            yield match[1], match[1]


def antigravity_models(executable):
    for line in catalog_output(executable, "models").splitlines():
        model, separator, name = line.partition("\t")
        if re.fullmatch(model_token, model) and (separator or "-" in model):
            yield model, name.strip()


def hermes_models(executable):
    # ACP exposes Hermes' configured provider/model pairs without a prompt.
    with protocol([executable, "acp"]) as (send, receive):

        def request(index, method, params):
            send({"jsonrpc": "2.0", "id": index, "method": method, "params": params})
            return receive(lambda message: message.get("id") == index)["result"]

        request(
            1,
            "initialize",
            {
                "protocolVersion": 1,
                "clientCapabilities": {},
                "clientInfo": {"name": "nostromo", "version": "1"},
            },
        )
        session = request(2, "session/new", {"cwd": os.getcwd(), "mcpServers": []})
        for model in (session.get("models") or {}).get("availableModels", []):
            # Keep the provider-qualified ID so --model preserves the selected route.
            yield model["modelId"], model["name"]


def main():
    provider, executable = sys.argv[1:]
    providers = {
        "claude": claude_models,
        "codex": codex_models,
        "pi": pi_models,
        "opencode": opencode_models,
        "grok": grok_models,
        "antigravity": antigravity_models,
        "hermes": hermes_models,
    }
    models = {}
    for value, name in providers[provider](executable):
        if (
            value
            and value != "default"
            and not value.startswith("-")
            and value.isprintable()
            and not any(c.isspace() for c in value)
        ):
            models.setdefault(value, name or value)
    # Start the JSON on its own line after any shell profile output.
    print("\n" + json.dumps([{"id": value, "name": name} for value, name in models.items()]))


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, KeyError, RuntimeError, TypeError, subprocess.SubprocessError):
        sys.exit("Could not read the agent's model catalog.")
