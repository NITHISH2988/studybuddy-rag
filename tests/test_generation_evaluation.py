import httpx
import pytest

from studybuddy.evaluation import citation_faithfulness
from studybuddy.generation import (
    FallbackGenerator,
    GeminiGenerator,
    GroqGenerator,
    create_generator,
)


def test_auto_prefers_gemini_then_groq(monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "fixture")
    monkeypatch.setenv("GROQ_API_KEY", "fixture")
    assert isinstance(
        create_generator("auto", "gemma3", "http://localhost").primary, GeminiGenerator
    )
    monkeypatch.delenv("GEMINI_API_KEY")
    assert isinstance(
        create_generator("auto", "gemma3", "http://localhost").primary, GroqGenerator
    )


def test_gemini_success_returns_model_and_citation():
    transport = httpx.MockTransport(
        lambda request: httpx.Response(
            200,
            json={
                "candidates": [{"content": {"parts": [{"text": "Solar energy [S1]."}]}}]
            },
        )
    )
    generator = FallbackGenerator(GeminiGenerator("fixture", transport=transport))
    answer, model, warning = generator.generate(
        "What is solar?", [{"excerpt": "Solar energy."}]
    )
    assert answer == "Solar energy [S1]."
    assert model == "gemini-2.5-flash"
    assert warning is None


def test_faithfulness_requires_valid_citations():
    sources = [{"excerpt": "A foreign key references a row in another table."}]
    assert (
        citation_faithfulness("A foreign key references another table [S1].", sources)
        == 1
    )
    assert (
        citation_faithfulness("A foreign key references another table.", sources) == 0
    )
    assert citation_faithfulness("Bananas orbit Neptune [S1].", sources) == 0
    assert citation_faithfulness("A foreign key [S9].", sources) == 0


def test_prefix_citations_cover_entire_extractive_passages():
    sources = [
        {"excerpt": "A foreign key references another table. It links rows together."},
        {"excerpt": "A primary key identifies a row. It cannot contain null values."},
    ]
    answer = "\n\n".join(f"[S{i}] {s['excerpt']}" for i, s in enumerate(sources, 1))
    assert citation_faithfulness(answer, sources) >= 0.85
    assert citation_faithfulness("[S1] Bananas orbit Neptune.", sources) < 0.2


@pytest.mark.parametrize("status", [429, 500])
@pytest.mark.parametrize("provider", ["gemini", "groq"])
def test_cloud_errors_fall_back(status, provider):
    transport = httpx.MockTransport(lambda request: httpx.Response(status))
    primary = (
        GeminiGenerator("test", transport=transport)
        if provider == "gemini"
        else GroqGenerator("test", transport=transport)
    )
    answer, generator, warning = FallbackGenerator(primary).generate(
        "What is solar energy?", [{"excerpt": "Solar energy comes from sunlight."}]
    )
    assert generator == "extractive"
    assert "[S1]" in answer
    assert warning


def test_timeout_falls_back():
    def timeout(request):
        raise httpx.ReadTimeout("timeout", request=request)

    primary = GeminiGenerator("test", transport=httpx.MockTransport(timeout))
    assert (
        FallbackGenerator(primary).generate("question", [{"excerpt": "Evidence."}])[1]
        == "extractive"
    )
