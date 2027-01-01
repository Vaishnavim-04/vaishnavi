from pathlib import Path
import re

from app.config import MAX_UPLOAD_BYTES, MAX_UPLOAD_MB

ALLOWED_EXTENSIONS = {".csv", ".xlsx", ".pdf"}
_UNSAFE_FILENAME_CHARS = re.compile(r"[\x00-\x1f\x7f<>:\"/\\|?*]+")


class FileValidationError(ValueError):
    """Raised when an uploaded file fails friendly validation checks."""


def sanitize_display_filename(filename: str | None) -> str:
    if not filename:
        raise FileValidationError("Please choose a file before uploading.")
    base_name = Path(filename.replace("\\", "/")).name.strip()
    base_name = _UNSAFE_FILENAME_CHARS.sub("_", base_name).strip(" .")
    if not base_name:
        raise FileValidationError("The file name could not be read. Please rename the file and try again.")
    return base_name


def validate_file_extension(filename: str) -> str:
    ext = Path(filename).suffix.lower()
    if ext == ".xls":
        raise FileValidationError(
            "Older Excel (.xls) files aren't supported yet. Please save the file as .xlsx or .csv and upload it again."
        )
    if ext not in ALLOWED_EXTENSIONS:
        raise FileValidationError(
            f"Unsupported file type ({ext or 'unknown'}). Please upload a .csv, .xlsx, or .pdf file."
        )
    return ext


def validate_file_bytes(content: bytes, ext: str) -> None:
    if not content:
        raise FileValidationError(
            "This file is empty (0 bytes). Please choose a file that contains data."
        )
    if len(content) > MAX_UPLOAD_BYTES:
        size_mb = len(content) / (1024 * 1024)
        raise FileValidationError(
            f"This file is {size_mb:.1f} MB, which exceeds the {MAX_UPLOAD_MB} MB limit. "
            "Please upload a smaller file or split it into parts."
        )

    if ext == ".pdf":
        if not content.lstrip()[:16].startswith(b"%PDF-"):
            raise FileValidationError(
                "This file has a .pdf extension, but it doesn't look like a valid PDF document."
            )
    elif ext == ".xlsx":
        # Valid .xlsx files are ZIP archives beginning with PK\x03\x04 (or PK\x05\x06 for empty zips)
        if not (content.startswith(b"PK\x03\x04") or content.startswith(b"PK\x05\x06")):
            raise FileValidationError(
                "This file has a .xlsx extension, but it doesn't look like a valid Excel workbook. "
                "Please re-save it as .xlsx and try again."
            )
    elif ext == ".csv":
        # Reject clearly binary content unless it starts with a UTF-16 or UTF-32 BOM
        has_wide_bom = (
            content.startswith(b"\xff\xfe")
            or content.startswith(b"\xfe\xff")
            or content.startswith(b"\xff\xfe\x00\x00")
            or content.startswith(b"\x00\x00\xfe\xff")
        )
        if not has_wide_bom and b"\x00" in content[:4096]:
            # Allow UTF-16 without BOM if null bytes appear in alternating pattern
            sample = content[:1024]
            even_nulls = sum(1 for i in range(0, len(sample), 2) if sample[i] == 0)
            odd_nulls = sum(1 for i in range(1, len(sample), 2) if sample[i] == 0)
            half = max(1, len(sample) // 2)
            looks_utf16_no_bom = (even_nulls / half > 0.7 and odd_nulls / half < 0.2) or (
                odd_nulls / half > 0.7 and even_nulls / half < 0.2
            )
            if not looks_utf16_no_bom:
                raise FileValidationError(
                    "This .csv file appears to contain binary data instead of readable text. "
                    "Please make sure you exported it as a plain CSV file."
                )
