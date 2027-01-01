from pathlib import Path
import uuid

from app.config import CLEANED_DIR, UPLOAD_DIR


def ensure_upload_dir() -> Path:
    UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    return UPLOAD_DIR


def ensure_cleaned_dir() -> Path:
    CLEANED_DIR.mkdir(parents=True, exist_ok=True)
    return CLEANED_DIR


def save_original_file(content: bytes, ext: str) -> str:
    """Save uploaded bytes untouched under a UUID filename. Never modify afterwards."""
    ensure_upload_dir()
    safe_ext = ext.lower()
    stored_filename = f"{uuid.uuid4().hex}{safe_ext}"
    target = (UPLOAD_DIR / stored_filename).resolve()
    if UPLOAD_DIR.resolve() not in target.parents:
        raise ValueError("Invalid storage destination.")
    target.write_bytes(content)
    return stored_filename


def resolve_stored_file(stored_filename: str) -> Path:
    ensure_upload_dir()
    if not stored_filename or "/" in stored_filename or "\\" in stored_filename:
        raise FileNotFoundError("Invalid stored file reference.")
    target = (UPLOAD_DIR / stored_filename).resolve()
    if UPLOAD_DIR.resolve() not in target.parents:
        raise FileNotFoundError("Invalid stored file reference.")
    return target


def read_original_file(stored_filename: str) -> bytes:
    path = resolve_stored_file(stored_filename)
    if not path.is_file():
        raise FileNotFoundError("The original uploaded file could not be found on disk.")
    return path.read_bytes()


def delete_original_file(stored_filename: str) -> None:
    try:
        path = resolve_stored_file(stored_filename)
        if path.is_file():
            path.unlink()
    except FileNotFoundError:
        pass


def save_cleaned_file(content: bytes, dataset_id: str, version_number: int) -> str:
    """Save a cleaned dataset snapshot as a separate copy under CLEANED_DIR."""
    ensure_cleaned_dir()
    stored_filename = f"{dataset_id}_v{version_number}_{uuid.uuid4().hex[:8]}.json"
    target = (CLEANED_DIR / stored_filename).resolve()
    if CLEANED_DIR.resolve() not in target.parents:
        raise ValueError("Invalid cleaned storage destination.")
    target.write_bytes(content)
    return stored_filename


def resolve_cleaned_file(stored_filename: str) -> Path:
    ensure_cleaned_dir()
    if not stored_filename or "/" in stored_filename or "\\" in stored_filename:
        raise FileNotFoundError("Invalid cleaned file reference.")
    target = (CLEANED_DIR / stored_filename).resolve()
    if CLEANED_DIR.resolve() not in target.parents:
        raise FileNotFoundError("Invalid cleaned file reference.")
    return target


def read_cleaned_file(stored_filename: str) -> bytes:
    path = resolve_cleaned_file(stored_filename)
    if not path.is_file():
        raise FileNotFoundError("That cleaned copy could not be found on disk.")
    return path.read_bytes()


def delete_cleaned_file(stored_filename: str | None) -> None:
    if not stored_filename:
        return
    try:
        path = resolve_cleaned_file(stored_filename)
        if path.is_file():
            path.unlink()
    except FileNotFoundError:
        pass
