from pathlib import Path
import os

from dotenv import load_dotenv

# Project root is two levels above backend/app/config.py
PROJECT_ROOT = Path(__file__).resolve().parents[2]
load_dotenv(PROJECT_ROOT / ".env")


def _resolve_path(raw: str, default_relative: str) -> Path:
    value = (raw or default_relative).strip()
    path = Path(value)
    if not path.is_absolute():
        path = PROJECT_ROOT / path
    return path.resolve()


MAX_UPLOAD_MB = max(1, int(os.getenv("MAX_UPLOAD_MB", "25")))
MAX_UPLOAD_BYTES = MAX_UPLOAD_MB * 1024 * 1024
PREVIEW_ROW_LIMIT = 50

DATABASE_PATH = _resolve_path(os.getenv("DATABASE_PATH", ""), "backend/storage/app.db")
UPLOAD_DIR = _resolve_path(os.getenv("UPLOAD_DIR", ""), "backend/storage/originals")
CLEANED_DIR = _resolve_path(os.getenv("CLEANED_DIR", ""), "backend/storage/cleaned")

GEMINI_API_KEY = os.getenv("GEMINI_API_KEY", "").strip()
GEMINI_MODEL = os.getenv("GEMINI_MODEL", "gemini-4-hydrogen").strip() or "gemini-4-hydrogen"
GEMINI_MAX_RETRIES = 2
GEMINI_TIMEOUT_SECONDS = 45

_raw_origins = os.getenv(
    "CORS_ORIGINS",
    "http://localhost:5173,http://127.0.0.1:5173",
)
CORS_ORIGINS = [origin.strip() for origin in _raw_origins.split(",") if origin.strip()]
