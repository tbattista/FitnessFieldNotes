"""
The one door to whichever AI model the site uses.

Every AI feature (import a workout from text/photo/PDF, the universal logger,
spin ride and tabata generators, library SEO copy, Garmin notes matching) calls
generate() here. Which provider and model answers is set by environment
variables (Railway variables in production), so switching needs no code change:

  AI_PROVIDER   google (default) | anthropic | openai | compatible
  AI_MODEL      model name. Several, separated by commas, are tried in order
                when one has been retired. Optional for google and anthropic.
  AI_API_KEY    key for that provider. If unset, the provider's usual variable
                is used: GEMINI_API_KEY, ANTHROPIC_API_KEY or OPENAI_API_KEY.
  AI_BASE_URL   "compatible" only: any server that speaks the OpenAI chat API,
                which covers open-source models (Ollama, OpenRouter, Groq,
                Together, vLLM...). e.g. https://openrouter.ai/api/v1

With nothing set it behaves as before: Google Gemini with GEMINI_API_KEY.
"""

import base64
import logging
import os
import re
from dataclasses import dataclass
from typing import Callable, Dict, List, Optional, Sequence, Union

logger = logging.getLogger(__name__)

PROVIDERS = ("google", "anthropic", "openai", "compatible")
ALIASES = {"gemini": "google", "claude": "anthropic", "gpt": "openai", "custom": "compatible",
           "openai_compatible": "compatible", "openai-compatible": "compatible", "ollama": "compatible",
           "openrouter": "compatible"}
KEY_VARS = {"google": "GEMINI_API_KEY", "anthropic": "ANTHROPIC_API_KEY", "openai": "OPENAI_API_KEY",
            "compatible": "OPENAI_API_KEY"}
# Used when AI_MODEL is not set. OpenAI and compatible servers have no default: say which model you want.
DEFAULT_MODELS: Dict[str, Sequence[str]] = {
    "google": ("gemini-3.5-flash-lite", "gemini-2.5-flash-lite"),
    "anthropic": ("claude-opus-5-5",),
    "openai": (),
    "compatible": (),
}
# Claude models where a declined request can be handed to another Claude model by the API itself.
ANTHROPIC_SERVER_FALLBACK = ("claude-opus-5-5", "claude-opus-5", "claude-sonnet-5-5", "claude-fable-5-2",
                             "claude-fable-5-1")
ANTHROPIC_MAX_TOKENS = 16000    # Claude's thinking shares this budget, so callers' small limits are raised to it
JSON_ONLY = "\n\nRespond with only the JSON, with no code fences and no other text."


class LLMError(Exception):
    """The model could not be asked, or gave no usable answer."""


@dataclass
class Attachment:
    """An image or PDF sent along with the text."""
    data: bytes
    mime_type: str


Part = Union[str, Attachment]


@dataclass
class Settings:
    provider: str
    models: List[str]
    api_key: Optional[str]
    base_url: Optional[str]

    @property
    def problem(self) -> Optional[str]:
        """Why AI can't be used with these settings, in words for a person; None when it can."""
        if self.provider not in PROVIDERS:
            return f"AI_PROVIDER is '{self.provider}'. Use one of: {', '.join(PROVIDERS)}."
        if self.provider == "compatible" and not self.base_url:
            return "AI_BASE_URL is not set (the address of the OpenAI-compatible server)."
        if not self.api_key and self.provider != "compatible":      # a local server may need no key
            return f"No API key: set AI_API_KEY (or {KEY_VARS[self.provider]})."
        if not self.models:
            return "AI_MODEL is not set."
        return None


def settings() -> Settings:
    """Read on every call, so a changed variable applies without a code change."""
    raw = (os.getenv("AI_PROVIDER") or "google").strip().lower()
    provider = ALIASES.get(raw, raw)
    models = [m.strip() for m in (os.getenv("AI_MODEL") or "").split(",") if m.strip()]
    key = os.getenv("AI_API_KEY") or os.getenv(KEY_VARS.get(provider, "")) or None
    return Settings(provider, models or list(DEFAULT_MODELS.get(provider, ())), key,
                    (os.getenv("AI_BASE_URL") or "").strip() or None)


def is_available() -> bool:
    return settings().problem is None


def unavailable_reason() -> str:
    return settings().problem or ""


def describe() -> Dict[str, object]:
    """For diagnostics endpoints. Never includes the key."""
    s = settings()
    return {"provider": s.provider, "models": s.models, "key_set": bool(s.api_key), "base_url": s.base_url,
            "available": s.problem is None, "problem": s.problem}


# ── providers: each takes one model and returns the answer text ──────────────

def _google(s: Settings, model: str, system: str, parts: Sequence[Part], json_output: bool,
            max_tokens: int, temperature: Optional[float]) -> str:
    from google import genai
    from google.genai import types

    client = genai.Client(api_key=s.api_key)
    contents = [types.Part.from_bytes(data=p.data, mime_type=p.mime_type) if isinstance(p, Attachment) else p
                for p in parts]
    response = client.models.generate_content(
        model=model, contents=contents,
        config=types.GenerateContentConfig(
            system_instruction=system, temperature=temperature, max_output_tokens=max_tokens,
            response_mime_type="application/json" if json_output else None),
    )
    return response.text or ""


def _anthropic(s: Settings, model: str, system: str, parts: Sequence[Part], json_output: bool,
               max_tokens: int, temperature: Optional[float]) -> str:
    import anthropic

    content = []
    for p in parts:
        if not isinstance(p, Attachment):
            content.append({"type": "text", "text": p})
            continue
        kind = "document" if p.mime_type == "application/pdf" else "image"
        content.append({"type": kind, "source": {
            "type": "base64", "media_type": p.mime_type, "data": base64.standard_b64encode(p.data).decode()}})
    request = dict(
        model=model, max_tokens=max(max_tokens, ANTHROPIC_MAX_TOKENS),
        system=system + (JSON_ONLY if json_output else ""),
        messages=[{"role": "user", "content": content}],
    )   # no temperature: current Claude models reject it
    client = anthropic.Anthropic(api_key=s.api_key)
    if model in ANTHROPIC_SERVER_FALLBACK:
        response = client.beta.messages.create(betas=["server-side-fallback-2026-07-01"], fallbacks="default",
                                               **request)
    else:
        response = client.messages.create(**request)
    if response.stop_reason == "refusal":
        raise LLMError("The model declined this request.")
    return "".join(block.text for block in response.content if block.type == "text")


def _openai(s: Settings, model: str, system: str, parts: Sequence[Part], json_output: bool,
            max_tokens: int, temperature: Optional[float]) -> str:
    import openai

    content = []
    for p in parts:
        if not isinstance(p, Attachment):
            content.append({"type": "text", "text": p})
            continue
        url = f"data:{p.mime_type};base64,{base64.standard_b64encode(p.data).decode()}"
        if p.mime_type == "application/pdf":
            if s.provider == "compatible":
                raise LLMError("PDFs can't be read with this AI provider. Paste the text or use a photo instead.")
            content.append({"type": "file", "file": {"filename": "document.pdf", "file_data": url}})
        else:
            content.append({"type": "image_url", "image_url": {"url": url}})
    client = openai.OpenAI(api_key=s.api_key or "not-needed", base_url=s.base_url if s.provider == "compatible" else None)
    request = dict(model=model, messages=[{"role": "system", "content": system + (JSON_ONLY if json_output else "")},
                                          {"role": "user", "content": content}])
    extras = {}
    if json_output:
        extras["response_format"] = {"type": "json_object"}
    if temperature is not None:
        extras["temperature"] = temperature
    try:
        response = client.chat.completions.create(**request, **extras)
    except openai.BadRequestError:
        if not extras:
            raise
        # Some models and servers refuse JSON mode or a temperature: ask again plainly.
        response = client.chat.completions.create(**request)
    return response.choices[0].message.content or ""


_PROVIDERS: Dict[str, Callable[..., str]] = {
    "google": _google, "anthropic": _anthropic, "openai": _openai, "compatible": _openai}


# ── the call every feature makes ─────────────────────────────────────────────

def _model_gone(error: Exception) -> bool:
    """The provider no longer serves this model (as opposed to any other failure)."""
    code = getattr(error, "status_code", None) or getattr(error, "code", None)
    return code == 404 or "NOT_FOUND" in str(error) or "model_not_found" in str(error)


def _strip_fences(text: str) -> str:
    """Models without a JSON mode sometimes wrap the JSON in ``` fences."""
    match = re.match(r"^```[a-zA-Z]*\s*\n(.*?)\n?```\s*$", text.strip(), re.DOTALL)
    return match.group(1).strip() if match else text.strip()


def generate(system: str, parts: Union[str, Sequence[Part]], *, json_output: bool = True,
             max_tokens: int = 4096, temperature: Optional[float] = None) -> str:
    """Ask the configured model. `parts` is the user's message: text, with any images/PDFs
    as Attachment. Returns the answer text (JSON text when json_output). Raises LLMError
    when AI isn't configured or the model declined; provider errors pass through."""
    s = settings()
    if s.problem:
        raise LLMError(f"AI is not configured. {s.problem}")
    parts = [parts] if isinstance(parts, str) else list(parts)
    call = _PROVIDERS[s.provider]
    for i, model in enumerate(s.models):
        try:
            text = call(s, model, system, parts, json_output, max_tokens, temperature)
            return _strip_fences(text) if json_output else text.strip()
        except Exception as e:   # noqa: BLE001
            # Providers retire models: when this one is gone, the next in AI_MODEL may still answer.
            if i == len(s.models) - 1 or not _model_gone(e):
                raise
            logger.warning(f"AI model {model} is not available from {s.provider}, trying {s.models[i + 1]}")
    raise LLMError("No model answered.")
