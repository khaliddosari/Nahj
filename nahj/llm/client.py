"""OpenRouter client.

Sixty lines instead of a framework, on purpose. There are three LLM call sites
in Nahj and the requirement was "easy to change models". That is a config
string here, and nothing else in the codebase knows which provider is in use.

Two things this does that matter more than abstraction:

* Budget enforcement. Every call checks rolling spend against
  `llm_monthly_budget_usd` and refuses rather than silently draining a $20
  balance. A bug in a loop should cost cents.
* Structured output with validation. The model is asked for JSON matching a
  Pydantic schema and the response is validated before it reaches the
  database. An LLM inventing a course code is a real failure mode, and
  validation is where it gets caught.
"""

from __future__ import annotations

import json
import logging
import time
from typing import Any, TypeVar

import httpx
from pydantic import BaseModel, ValidationError

from nahj import db
from nahj.config import settings

log = logging.getLogger(__name__)

T = TypeVar("T", bound=BaseModel)

# OpenRouter reports actual cost per generation, but we estimate up front to
# enforce the cap before spending. Update when you change models.
PRICE_PER_MTOK: dict[str, tuple[float, float]] = {
    "deepseek/deepseek-v4-pro": (0.4138, 0.8275),
    "deepseek/deepseek-v4-flash": (0.10, 0.20),
}
DEFAULT_PRICE = (0.50, 1.00)


class BudgetExceeded(RuntimeError):
    pass


class LLMError(RuntimeError):
    pass


def month_to_date_spend() -> float:
    value = db.scalar(
        """
        SELECT COALESCE(sum(cost_usd), 0)
          FROM recommendation
         WHERE created_at >= date_trunc('month', now())
        """
    )
    return float(value or 0.0)


def _estimate_cost(model: str, prompt_tokens: int, completion_tokens: int) -> float:
    inp, out = PRICE_PER_MTOK.get(model, DEFAULT_PRICE)
    return (prompt_tokens * inp + completion_tokens * out) / 1_000_000


def complete(
    prompt: str,
    *,
    model: str | None = None,
    system: str | None = None,
    schema: type[T] | None = None,
    images: list[str] | None = None,
    max_tokens: int | None = None,
    temperature: float = 0.2,
) -> tuple[Any, dict[str, Any]]:
    """One call. Returns (result, usage).

    `result` is a validated model instance when `schema` is given, otherwise
    the raw text. `images` are data URLs for vision input.
    """
    cfg = settings()
    model = model or cfg.model_recommend

    if not cfg.openrouter_api_key:
        raise LLMError("OPENROUTER_API_KEY is not set")

    spent = month_to_date_spend()
    if spent >= cfg.llm_monthly_budget_usd:
        raise BudgetExceeded(
            f"month-to-date spend ${spent:.4f} has reached the "
            f"${cfg.llm_monthly_budget_usd:.2f} cap; raise it in .env to continue"
        )

    content: Any = prompt
    if images:
        content = [{"type": "text", "text": prompt}]
        for image in images:
            content.append({"type": "image_url", "image_url": {"url": image}})

    messages: list[dict[str, Any]] = []
    if system:
        messages.append({"role": "system", "content": system})
    messages.append({"role": "user", "content": content})

    body: dict[str, Any] = {
        "model": model,
        "messages": messages,
        "max_tokens": max_tokens or cfg.llm_max_output_tokens,
        "temperature": temperature,
    }
    if schema is not None:
        body["response_format"] = {
            "type": "json_schema",
            "json_schema": {
                "name": schema.__name__,
                "strict": True,
                "schema": schema.model_json_schema(),
            },
        }

    started = time.monotonic()
    try:
        resp = httpx.post(
            f"{cfg.openrouter_base_url}/chat/completions",
            headers={
                "Authorization": f"Bearer {cfg.openrouter_api_key}",
                "HTTP-Referer": "https://github.com/nahj/nahj",
                "X-Title": "Nahj",
                "Content-Type": "application/json",
            },
            json=body,
            timeout=cfg.llm_timeout_seconds,
        )
        resp.raise_for_status()
        data = resp.json()
    except httpx.HTTPStatusError as exc:
        raise LLMError(f"OpenRouter returned {exc.response.status_code}: {exc.response.text[:400]}") from exc
    except httpx.HTTPError as exc:
        raise LLMError(f"OpenRouter request failed: {exc}") from exc

    latency_ms = int((time.monotonic() - started) * 1000)
    usage_raw = data.get("usage", {}) or {}
    usage = {
        "model": model,
        "prompt_tokens": usage_raw.get("prompt_tokens", 0),
        "completion_tokens": usage_raw.get("completion_tokens", 0),
        "cost_usd": float(usage_raw.get("cost") or 0.0)
        or _estimate_cost(model, usage_raw.get("prompt_tokens", 0), usage_raw.get("completion_tokens", 0)),
        "latency_ms": latency_ms,
    }

    try:
        text = data["choices"][0]["message"]["content"]
    except (KeyError, IndexError) as exc:
        raise LLMError(f"unexpected response shape: {json.dumps(data)[:400]}") from exc

    if schema is None:
        return text, usage

    try:
        parsed = json.loads(_strip_fences(text))
    except json.JSONDecodeError as exc:
        raise LLMError(f"model did not return JSON: {text[:400]}") from exc

    try:
        return schema.model_validate(parsed), usage
    except ValidationError as exc:
        raise LLMError(f"model output failed {schema.__name__} validation: {exc}") from exc


def _strip_fences(text: str) -> str:
    """Some models wrap JSON in markdown fences regardless of instructions."""
    stripped = text.strip()
    if stripped.startswith("```"):
        stripped = stripped.split("\n", 1)[-1]
        if stripped.rstrip().endswith("```"):
            stripped = stripped.rstrip()[:-3]
    return stripped.strip()
