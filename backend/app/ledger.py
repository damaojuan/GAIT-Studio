"""JSON checkpoints for confirmed effects and versioned local evidence."""

import copy

STATES = frozenset(("valid", "invalidated", "unknown", "failed"))


class ContractError(ValueError):
    pass


class ExecutionLedger:
    def __init__(self):
        self.records = {}
        self.history = []

    def invalidate(self, key, reason="upstream changed"):
        pending = [key]
        seen = set()
        while pending:
            k = pending.pop()
            if k in seen:
                continue
            seen.add(k)
            if k in self.records:
                self.records[k]["state"] = "invalidated"
                self.records[k]["invalidation_reason"] = reason
            pending.extend(
                rid for rid, r in self.records.items() if k in r["inputs_from"]
            )
        self.history.append(
            {
                "event": "invalidate",
                "source": key,
                "affected": sorted(seen),
                "reason": reason,
            }
        )
        return seen

    def put(
        self,
        key,
        node_id,
        inputs_from,
        inputs,
        outputs,
        state,
        side_effect,
        object_id=None,
        api_name=None,
    ):
        if state not in STATES:
            raise ContractError("Exactly four states are supported")
        if any(k not in self.records for k in inputs_from):
            raise ContractError("Unknown upstream dependency")
        previous = self.records.get(key)
        if previous is None or previous["state"] != state:
            self.history.append(
                {
                    "event": "state",
                    "record_id": key,
                    "previous": previous["state"] if previous else None,
                    "state": state,
                }
            )
        self.records[key] = {
            "record_id": key,
            "node_id": node_id,
            "inputs_from": list(inputs_from),
            "inputs": copy.deepcopy(inputs),
            "outputs": copy.deepcopy(outputs),
            "state": state,
            "side_effect": side_effect,
            "object_id": copy.deepcopy(object_id),
            "api_name": api_name,
        }
        return self.records[key]

    def source(self, key, value):
        existing = self.records.get(key)
        if existing and existing["outputs"] != value:
            self.invalidate(key)
        return self.put(key, key, [], {}, value, "valid", "read")

    def valid(self, key):
        memo = {}
        visiting = set()

        def visit(k):
            if k in memo:
                return memo[k]
            if k in visiting:
                raise ContractError("Dependency cycle")
            r = self.records.get(k)
            if r is None or r["state"] != "valid":
                memo[k] = False
                return False
            visiting.add(k)
            ok = all(visit(parent) for parent in r["inputs_from"])
            visiting.remove(k)
            if not ok:
                self.invalidate(k, "upstream is no longer valid")
            memo[k] = ok
            return ok

        return visit(key)

    def export(self):
        return {"format_version": 1, "records": self.records, "history": self.history}

    @classmethod
    def restore(cls, data):
        if data["format_version"] != 1:
            raise ContractError("Unknown ledger version")
        obj = cls()
        obj.records = data["records"]
        obj.history = data["history"]
        if any(r["state"] not in STATES for r in obj.records.values()):
            raise ContractError("Invalid state")
        for r in obj.records.values():
            if any(k not in obj.records for k in r["inputs_from"]):
                raise ContractError("Dangling dependency")
        return obj


def invalidate_files(t, paths):
    if not t.get("ledger"):
        return
    ledger = ExecutionLedger.restore(t["ledger"])
    affected = set()
    for name in paths:
        key = "file:" + name
        if key in ledger.records:
            affected.update(ledger.invalidate(key))
    for event in t["events"]:
        if str(event["seq"]) in affected:
            event["state"] = "invalidated"
            event.pop("data", None)
            event.pop("file", None)
    t["ledger"] = ledger.export()
