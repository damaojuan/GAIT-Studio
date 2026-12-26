"""Explicit, short-lived per-turn sharing of local inputs with a cloud planner."""

import json
import os
import secrets
import time

import httpx
from fastapi import HTTPException

from . import deepseek
from .local_tools import Local, digest, sensitive

PRO = "deepseek-v4-pro"
GPT = "gpt-5.4-mini"
GPT_FULL = "gpt-5.4"
PROVIDERS = (deepseek.MODEL, PRO, GPT, GPT_FULL)
OPENAI_URL = "https://api.openai.com/v1/responses"
MAX_CALLS = 6
TTL = 300


def options():
    enabled = os.getenv("GAIT_CLOUD_FILES", "1") == "1"
    ds = enabled and deepseek.available(files=True)
    openai = enabled and bool(os.getenv("OPENAI_API_KEY", "").strip())
    return {
        deepseek.MODEL: ds,
        PRO: ds,
        GPT: openai,
        GPT_FULL: openai,
    }


def verify(model):
    if not options().get(model):
        raise HTTPException(503)


def binding(req):
    return digest(req.model_dump_json(exclude={"ticket"}))


def read_versions(local, paths, sheets=None, *, recheck=False):
    """No file text is saved with a ticket, only version fingerprints."""
    try:
        local.sheets = sheets or {}
        return {
            name: local.version(name) if recheck else local.snapshot(name)[1]
            for name in paths
        }
    except (ValueError, OSError):
        raise HTTPException(422, "unsafe_input") from None


class Reviews:
    def __init__(self):
        self.pending = {}

    def preview(self, model, root, files, message, identity, sheets=None):
        verify(model)
        if sensitive(message):
            raise HTTPException(422, "unsafe_input")
        versions = read_versions(Local(root), files, sheets)
        now = time.monotonic()
        self.pending = {k: v for k, v in self.pending.items() if v[0] > now}
        if len(self.pending) >= 64:
            self.pending.pop(next(iter(self.pending)))
        handle = secrets.token_urlsafe(24)
        self.pending[handle] = (now + TTL, identity, model, str(root), versions)
        return {
            "ticket": handle,
            "model": model,
            "message": message,
            "files": files,
            **({"sheets": sheets} if sheets else {}),
            "max_calls": MAX_CALLS,
            "expires_in": TTL,
        }

    def consume(self, handle, model, root, identity):
        verify(model)
        receipt = self.pending.pop(handle, None)
        if (
            not receipt
            or receipt[0] <= time.monotonic()
            or receipt[1:4] != (identity, model, str(root))
        ):
            raise HTTPException(409, "review_expired")
        versions = receipt[4]
        if read_versions(Local(root), versions, recheck=True) != versions:
            raise HTTPException(409, "source_changed")
        return versions


def complete(model, messages):
    if not options().get(model):
        raise deepseek.ProviderError("cloud_unavailable")
    if sensitive(json.dumps(messages, ensure_ascii=False)):
        raise deepseek.ProviderError("cloud_sensitive")
    if model in (deepseek.MODEL, PRO):
        return deepseek.complete(messages, model=model, files=True)
    key = os.environ["OPENAI_API_KEY"].strip()
    try:
        response = httpx.post(
            OPENAI_URL,
            headers={"Authorization": "Bearer " + key},
            json={
                "model": model,
                "input": messages,
                "text": {"format": {"type": "json_object"}},
                "store": False,
                "max_output_tokens": 3000,
            },
            timeout=90,
            trust_env=False,
            follow_redirects=False,
        )
    except httpx.HTTPError:
        raise deepseek.ProviderError("openai_connection") from None
    if response.status_code != 200:
        reason = {401: "auth", 403: "auth", 402: "balance", 429: "rate"}.get(
            response.status_code, "service"
        )
        raise deepseek.ProviderError("openai_" + reason)
    try:
        payload = response.json()
        if payload.get("status") != "completed":
            raise ValueError
        texts = [
            part["text"]
            for item in payload["output"]
            if item["type"] == "message"
            for part in item["content"]
            if part["type"] == "output_text"
        ]
        tokens = payload["usage"]["total_tokens"]
        if (
            len(texts) != 1
            or not isinstance(texts[0], str)
            or not texts[0].strip()
            or sensitive(texts[0])
            or type(tokens) is not int
            or tokens < 0
        ):
            raise ValueError
        return texts[0], tokens
    except (ValueError, KeyError, TypeError, AttributeError):
        raise deepseek.ProviderError("openai_response") from None
