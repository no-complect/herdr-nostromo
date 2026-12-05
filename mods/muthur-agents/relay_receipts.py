"""Correlate relay handshakes recorded in local Codex history."""

import re


TAG = "RELAY/1 "
UUID = r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}"
PACKET = re.compile(rf"{re.escape(TAG)}(HELLO|ACK) ({UUID}) ({UUID}) ([0-9a-f]{{32}})")


def events(messages, addresses, born, by_address, pair):
    exchanges = {}
    for thread, kind, at, item, body in messages:
        if not isinstance(body, str):
            continue
        for line in body.splitlines():
            match = PACKET.fullmatch(line)
            if not match:
                continue
            verb, source, dest, nonce = match.groups()
            left, right = addresses.get(source), addresses.get(dest)
            if not left or not right or by_address[left]["space"] == by_address[right]["space"]:
                continue
            if at < max(born[left], born[right]) or (
                pair and (left not in pair or right not in pair)
            ):
                continue

            if kind == "agentMessage" and verb == "HELLO" and thread == source:
                stage = "sent"
            elif kind == "userMessage" and verb == "HELLO" and thread == dest:
                stage = "delivered"
            elif kind == "agentMessage" and verb == "ACK" and thread == dest:
                stage = "ack"
            else:
                continue
            exchanges.setdefault((left, right, nonce), {}).setdefault(stage, []).append((at, item))

    for (source, dest, nonce), stages in exchanges.items():
        if len(stages) != 3:
            continue
        sent = min(stages["sent"], key=lambda receipt: receipt[0])
        delivered = min((at for at, _ in stages["delivered"] if at >= sent[0]), default=None)
        if delivered is None:
            continue
        ack = min(
            (receipt for receipt in stages["ack"] if receipt[0] >= delivered),
            key=lambda receipt: receipt[0],
            default=None,
        )
        if ack is None:
            continue
        for sender, recipient, (at, item), label in (
            (source, dest, sent, "Relay handshake sent"),
            (dest, source, ack, "Relay handshake acknowledged"),
        ):
            yield dict(
                source=sender,
                dest=recipient,
                at=at,
                id=f"{item}:{nonce}",
                kind="sent",
                turn=None,
                reason=None,
                transport="relay-handshake",
                body=label if pair else None,
                truncated=False,
            )
