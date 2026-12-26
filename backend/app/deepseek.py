"""Server-side DeepSeek executor for approved tasks. The key stays in the API server."""

import json
import os

import httpx

from .bridge import runtime_config
from .local_tools import sensitive

MODEL = "deepseek-flash"
URL = "https://api.deepseek.com/chat/completions"


class ProviderError(Exception):
    """A public status code only, never a request, key or provider body."""


def available(*, files=False):
    enabled = os.getenv("GAIT_DEEPSEEK")
    enabled = (
        enabled == "1"
        if enabled is not None
        else runtime_config().get("deepseek", files) is True
    )
    return enabled and bool(os.getenv("DEEPSEEK_API_KEY", "").strip())


def complete(messages, *, model=MODEL, files=False):
    if not available(files=files) or model not in (MODEL, "deepseek-v4-pro"):
        raise ProviderError("deepseek_unavailable")
    key = os.environ["DEEPSEEK_API_KEY"].strip()
    text = json.dumps(messages, ensure_ascii=False)
    if sensitive(text):
        raise ProviderError("deepseek_sensitive")
    try:
        response = httpx.post(
            URL,
            headers={"Authorization": "Bearer " + key},
            json={
                "model": model,
                "messages": messages,
                "response_format": {"type": "json_object"},
                "thinking": {"type": "disabled"},
                "temperature": 0,
                "stream": False,
                "max_tokens": 1400,
            },
            timeout=70,
            trust_env=False,
            follow_redirects=False,
        )
    except httpx.HTTPError:
        raise ProviderError("deepseek_connection") from None
    if response.status_code != 200:
        code = {401: "auth", 403: "auth", 402: "balance", 429: "rate"}.get(
            response.status_code, "service"
        )
        raise ProviderError("deepseek_" + code)
    try:
        data = response.json()
        content = data["choices"][0]["message"]["content"]
        tokens = data["usage"]["total_tokens"]
        if (
            not isinstance(content, str)
            or not content.strip()
            or sensitive(content)
            or type(tokens) is not int
            or tokens < 0
        ):
            raise ValueError
        return content, tokens
    except (IndexError, KeyError, TypeError, ValueError):
        raise ProviderError("deepseek_response") from None
