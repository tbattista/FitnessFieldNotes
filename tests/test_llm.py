"""
Tests for the AI gateway (backend/services/llm.py): which provider, model and
key are used is decided by environment variables alone. The three provider SDKs
are replaced by stand-ins that record what they were asked.

    python tests/test_llm.py      (also collectable by pytest)
"""

import os
import sys
import types
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from backend.services import llm  # noqa: E402

AI_VARS = ("AI_PROVIDER", "AI_MODEL", "AI_API_KEY", "AI_BASE_URL", "GEMINI_API_KEY", "ANTHROPIC_API_KEY",
           "OPENAI_API_KEY")
PHOTO = llm.Attachment(b"\x89PNG", "image/png")
PDF = llm.Attachment(b"%PDF-1.4", "application/pdf")


def env(**values):
    for var in AI_VARS:
        os.environ.pop(var, None)
    os.environ.update(values)


class NotFound(Exception):
    status_code = 404


class BadRequest(Exception):
    pass


def fake_sdks(answer='{"ok": true}', gone=(), reject_extras=False, refuse=False):
    """Install stand-ins for google.genai, anthropic and openai. Returns the list of calls made."""
    calls = []

    def record(sdk, client_args, request):
        calls.append({"sdk": sdk, "client": client_args, **request})
        if request["model"] in gone:
            raise NotFound(f"model {request['model']} is no longer available")

    # google.genai
    class GModels:
        def __init__(self, client_args):
            self.client_args = client_args

        def generate_content(self, model, contents, config):
            record("google", self.client_args, {"model": model, "contents": contents, **config})
            return types.SimpleNamespace(text=answer)
    genai = types.ModuleType("google.genai")
    genai.Client = lambda **kw: types.SimpleNamespace(models=GModels(kw))
    genai.types = types.ModuleType("google.genai.types")
    genai.types.GenerateContentConfig = lambda **kw: kw
    genai.types.Part = types.SimpleNamespace(from_bytes=lambda data, mime_type: ("part", mime_type, data))
    google = sys.modules.get("google") or types.ModuleType("google")
    google.genai = genai
    sys.modules.update({"google": google, "google.genai": genai, "google.genai.types": genai.types})

    # anthropic
    def a_create(sdk, client_args):
        def create(**request):
            record(sdk, client_args, request)
            return types.SimpleNamespace(
                stop_reason="refusal" if refuse else "end_turn",
                content=[types.SimpleNamespace(type="thinking", thinking=""),
                         types.SimpleNamespace(type="text", text=f"```json\n{answer}\n```")])
        return create
    anthropic = types.ModuleType("anthropic")
    anthropic.Anthropic = lambda **kw: types.SimpleNamespace(
        messages=types.SimpleNamespace(create=a_create("anthropic", kw)),
        beta=types.SimpleNamespace(messages=types.SimpleNamespace(create=a_create("anthropic-beta", kw))))
    sys.modules["anthropic"] = anthropic

    # openai
    def o_create(client_args):
        def create(**request):
            record("openai", client_args, request)
            if reject_extras and ("response_format" in request or "temperature" in request):
                raise BadRequest("unsupported parameter")
            return types.SimpleNamespace(choices=[types.SimpleNamespace(message=types.SimpleNamespace(content=answer))])
        return create
    openai = types.ModuleType("openai")
    openai.BadRequestError = BadRequest
    openai.OpenAI = lambda **kw: types.SimpleNamespace(
        chat=types.SimpleNamespace(completions=types.SimpleNamespace(create=o_create(kw))))
    sys.modules["openai"] = openai
    return calls


def test_with_nothing_set_it_is_google_with_the_gemini_key():
    env(GEMINI_API_KEY="g-key")
    calls = fake_sdks()
    assert llm.is_available() and llm.describe()["provider"] == "google"
    assert llm.generate("be brief", ["look at this", PHOTO], temperature=0.1, max_tokens=500) == '{"ok": true}'
    c = calls[0]
    assert c["sdk"] == "google" and c["client"] == {"api_key": "g-key"} and c["model"] == "gemini-3.5-flash-lite"
    assert c["system_instruction"] == "be brief" and c["response_mime_type"] == "application/json"
    assert c["temperature"] == 0.1 and c["max_output_tokens"] == 500
    assert c["contents"] == ["look at this", ("part", "image/png", b"\x89PNG")]


def test_a_retired_model_falls_through_to_the_next_one():
    env(GEMINI_API_KEY="g-key")
    calls = fake_sdks(gone=("gemini-3.5-flash-lite",))
    assert llm.generate("s", "hello") == '{"ok": true}'
    assert [c["model"] for c in calls] == ["gemini-3.5-flash-lite", "gemini-2.5-flash-lite"]

    env(GEMINI_API_KEY="g-key", AI_MODEL="model-a, model-b")           # your own list, in order
    calls = fake_sdks(gone=("model-a",))
    llm.generate("s", "hello")
    assert [c["model"] for c in calls] == ["model-a", "model-b"]

    calls = fake_sdks(gone=("model-a", "model-b"))                       # all gone: the error is passed on
    try:
        llm.generate("s", "hello")
        raise AssertionError("expected an error")
    except NotFound:
        pass


def test_anthropic():
    env(AI_PROVIDER="anthropic", AI_API_KEY="a-key", GEMINI_API_KEY="g-key")
    calls = fake_sdks()
    assert llm.generate("extract", ["a workout", PHOTO, PDF], temperature=0.7, max_tokens=800) == '{"ok": true}'
    c = calls[0]
    assert c["sdk"] == "anthropic-beta" and c["client"] == {"api_key": "a-key"} and c["model"] == "claude-opus-5-5"
    assert c["fallbacks"] == "default" and c["betas"] == ["server-side-fallback-2026-07-01"]
    assert "temperature" not in c and c["max_tokens"] == 16000        # Claude rejects temperature; thinking needs room
    assert c["system"].startswith("extract") and "only the JSON" in c["system"]
    kinds = [(b["type"], b.get("source", {}).get("media_type")) for b in c["messages"][0]["content"]]
    assert kinds == [("text", None), ("image", "image/png"), ("document", "application/pdf")]

    env(AI_PROVIDER="claude", ANTHROPIC_API_KEY="a2", AI_MODEL="claude-haiku-5-5")    # alias, provider's own key var
    calls = fake_sdks()
    assert llm.generate("s", "hi", json_output=False) == '```json\n{"ok": true}\n```'  # plain text is left alone
    assert calls[0]["sdk"] == "anthropic" and calls[0]["client"] == {"api_key": "a2"} and "fallbacks" not in calls[0]
    assert calls[0]["system"] == "s"

    fake_sdks(refuse=True)
    try:
        llm.generate("s", "hi")
        raise AssertionError("expected an error")
    except llm.LLMError as e:
        assert "declined" in str(e)


def test_openai_and_compatible_servers():
    env(AI_PROVIDER="openai", OPENAI_API_KEY="o-key", AI_MODEL="some-gpt")
    calls = fake_sdks()
    assert llm.generate("sys", ["text", PHOTO, PDF], temperature=0.2) == '{"ok": true}'
    c = calls[0]
    assert c["client"] == {"api_key": "o-key", "base_url": None} and c["model"] == "some-gpt"
    assert c["response_format"] == {"type": "json_object"} and c["temperature"] == 0.2
    assert c["messages"][0]["role"] == "system" and c["messages"][0]["content"].startswith("sys")
    assert [b["type"] for b in c["messages"][1]["content"]] == ["text", "image_url", "file"]
    assert c["messages"][1]["content"][1]["image_url"]["url"].startswith("data:image/png;base64,")

    # An open-source model behind any OpenAI-style server; one that refuses JSON mode is asked again plainly.
    env(AI_PROVIDER="compatible", AI_BASE_URL="http://ollama:11434/v1", AI_MODEL="llama3")
    calls = fake_sdks(reject_extras=True)
    assert llm.is_available()                                            # a local server needs no key
    assert llm.generate("sys", "hello", temperature=0.2) == '{"ok": true}'
    assert len(calls) == 2 and "response_format" not in calls[1] and "temperature" not in calls[1]
    assert calls[0]["client"]["base_url"] == "http://ollama:11434/v1"
    try:
        llm.generate("sys", ["read this", PDF])
        raise AssertionError("expected an error")
    except llm.LLMError as e:
        assert "PDF" in str(e)


def test_misconfiguration_is_explained():
    for values, words in (({}, "GEMINI_API_KEY"),
                          ({"AI_PROVIDER": "anthropic"}, "ANTHROPIC_API_KEY"),
                          ({"AI_PROVIDER": "openai", "AI_API_KEY": "k"}, "AI_MODEL"),
                          ({"AI_PROVIDER": "compatible", "AI_MODEL": "m"}, "AI_BASE_URL"),
                          ({"AI_PROVIDER": "skynet", "AI_API_KEY": "k"}, "Use one of")):
        env(**values)
        assert not llm.is_available() and words in llm.unavailable_reason(), (values, llm.unavailable_reason())
        try:
            llm.generate("s", "hi")
            raise AssertionError("expected an error")
        except llm.LLMError as e:
            assert words in str(e)
    env(AI_PROVIDER="anthropic", AI_API_KEY="secret-key")
    assert "secret-key" not in str(llm.describe()) and llm.describe()["key_set"] is True


if __name__ == "__main__":
    tests = [(n, f) for n, f in sorted(globals().items()) if n.startswith("test_") and callable(f)]
    failed = 0
    for name, fn in tests:
        try:
            fn()
            print(f"PASS {name}")
        except Exception as e:  # noqa: BLE001
            failed += 1
            import traceback
            traceback.print_exc()
            print(f"FAIL {name}: {e}")
    print(f"\n{len(tests) - failed}/{len(tests)} passed")
    sys.exit(1 if failed else 0)
