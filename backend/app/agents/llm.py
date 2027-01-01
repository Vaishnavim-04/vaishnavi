import os
import time
from typing import Type, TypeVar

from langchain_core.messages import HumanMessage, SystemMessage
from langchain_google_genai import ChatGoogleGenerativeAI
from pydantic import BaseModel, ValidationError

from app.config import GEMINI_MAX_RETRIES, GEMINI_MODEL, GEMINI_TIMEOUT_SECONDS

T = TypeVar("T", bound=BaseModel)


class GeminiUnavailableError(RuntimeError):
    """Raised with a plain-language message when Gemini cannot complete a request."""


def get_gemini_config() -> tuple[str, str]:
    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    model = os.getenv("GEMINI_MODEL", GEMINI_MODEL).strip() or GEMINI_MODEL
    return api_key, model


def _is_rate_limit_error(exc: Exception) -> bool:
    msg = str(exc).lower()
    return (
        "429" in msg
        or "rate limit" in msg
        or "resource_exhausted" in msg
        or "resource exhausted" in msg
        or "quota" in msg
        or "too many requests" in msg
    )


def _is_transient_error(exc: Exception) -> bool:
    msg = str(exc).lower()
    return _is_rate_limit_error(exc) or (
        "503" in msg or "unavailable" in msg or "high demand" in msg
    )


def _friendly_error_message(exc: Exception, model: str) -> str:
    msg = str(exc).lower()
    if _is_rate_limit_error(exc):
        return (
            "The Gemini API rate limit or quota was reached after a few retries. "
            "Please wait a moment before trying again. Non-AI features still work normally."
        )
    if "503" in msg or "unavailable" in msg or "high demand" in msg:
        return (
            "The Gemini AI service is temporarily busy (high demand). "
            "Please wait a moment and try again. Non-AI features still work normally."
        )
    if (
        "api_key_invalid" in msg
        or "invalid api key" in msg
        or "401" in msg
        or "403" in msg
        or "permission denied" in msg
        or "unauthenticated" in msg
    ):
        return (
            "Your Gemini API key could not be verified. Please check GEMINI_API_KEY in .env "
            "and restart the backend. Non-AI features still work normally."
        )
    if "404" in msg or "not found" in msg and "model" in msg:
        return (
            f"The configured Gemini model (\"{model}\") could not be found. "
            "Please check GEMINI_MODEL in .env. Non-AI features still work normally."
        )
    if "timeout" in msg or "timed out" in msg or "deadline" in msg:
        return (
            "The AI request timed out before finishing. Please try again. "
            "Non-AI features still work normally."
        )
    if "connection" in msg or "dns" in msg or "network" in msg:
        return (
            "Could not connect to the Gemini API. Please check your internet connection "
            "and try again. Non-AI features still work normally."
        )
    return (
        "The AI service could not finish this request right now. "
        "Please try again later. Non-AI features still work normally."
    )


def invoke_structured_gemini(
    schema: Type[T],
    system_prompt: str,
    user_prompt: str,
) -> tuple[T, str]:
    """
    Call Gemini via langchain-google-genai with strict Pydantic structured output.
    Retries rate-limit (429) errors at most GEMINI_MAX_RETRIES times with short backoff.
    Never invents or fabricates fallback responses.
    """
    api_key, model = get_gemini_config()
    if not api_key:
        raise GeminiUnavailableError(
            "No Gemini API key is configured. Add GEMINI_API_KEY in .env to run AI explanations. "
            "Non-AI features (preview, Pandas issue detection, manual edits, cleaning, undo, and download) "
            "continue to work normally."
        )

    # Set max_retries=0 so WE explicitly enforce a small retry ceiling on rate limits
    llm = ChatGoogleGenerativeAI(
        model=model,
        api_key=api_key,
        temperature=0,
        timeout=GEMINI_TIMEOUT_SECONDS,
        max_retries=0,
    )
    structured_llm = llm.with_structured_output(schema)
    messages = [
        SystemMessage(content=system_prompt),
        HumanMessage(content=user_prompt),
    ]

    last_exc: Exception | None = None
    for attempt in range(GEMINI_MAX_RETRIES + 1):
        try:
            result = structured_llm.invoke(messages)
            if isinstance(result, schema):
                return result, model
            if isinstance(result, dict):
                return schema.model_validate(result), model
            raise GeminiUnavailableError(
                "The AI returned an unexpected response format that failed validation, "
                "so nothing was saved. Please try again."
            )
        except ValidationError as exc:
            raise GeminiUnavailableError(
                "The AI response did not match the expected structured format and was rejected. "
                "Please try again."
            ) from exc
        except GeminiUnavailableError:
            raise
        except Exception as exc:
            last_exc = exc
            if _is_transient_error(exc) and attempt < GEMINI_MAX_RETRIES:
                wait_seconds = 1.5 * (attempt + 1)
                time.sleep(wait_seconds)
                continue
            raise GeminiUnavailableError(_friendly_error_message(exc, model)) from exc

    raise GeminiUnavailableError(
        _friendly_error_message(last_exc or RuntimeError("Unknown error"), model)
    )
