import hashlib
import json
import math
from typing import Any, Optional

import pandas as pd

from app import db
from app.config import GEMINI_MODEL
from app.services.data_loader import load_csv_bytes, load_excel_bytes
from app.services.pdf_loader import load_pdf_bytes
from app.services.storage import read_cleaned_file, read_original_file, save_cleaned_file


def _json_safe(val: Any) -> Any:
    if val is None:
        return None
    if isinstance(val, bool):
        return val
    if isinstance(val, float) and (math.isnan(val) or math.isinf(val)):
        return None
    if isinstance(val, (int, float, str)):
        return val
    return str(val)


def dataframe_to_snapshot_bytes(df: pd.DataFrame) -> bytes:
    payload = {
        "columns": [str(c) for c in df.columns],
        "rows": [[_json_safe(cell) for cell in row] for row in df.itertuples(index=False, name=None)],
    }
    return json.dumps(payload, ensure_ascii=False).encode("utf-8")


def snapshot_bytes_to_dataframe(content: bytes) -> pd.DataFrame:
    payload = json.loads(content.decode("utf-8"))
    columns = payload.get("columns", [])
    rows = payload.get("rows", [])
    return pd.DataFrame(rows, columns=columns, dtype=object)


def load_current_dataframe(dataset_id: str) -> tuple[pd.DataFrame, dict[str, Any], int]:
    """
    Return (working_df_copy, dataset_record, current_version_number).
    Version 0 always reads fresh from the untouched original file.
    Version > 0 reads from the latest cleaned JSON snapshot copy.
    """
    record = db.get_dataset(dataset_id)
    if record is None:
        raise FileNotFoundError("That uploaded file could not be found in History.")

    latest_ver = db.get_latest_cleaning_version(dataset_id)
    if latest_ver and latest_ver.get("stored_filename") and latest_ver["version_number"] > 0:
        content = read_cleaned_file(latest_ver["stored_filename"])
        df = snapshot_bytes_to_dataframe(content)
        return df.copy(), record, int(latest_ver["version_number"])

    header_override = record.get("header_rows") if record.get("header_override") else None
    data_start_override = record.get("data_start_row") if record.get("header_override") else None
    raw = read_original_file(record["stored_filename"])
    if record["file_type"] == "csv":
        parsed = load_csv_bytes(
            raw,
            header_rows_override=header_override,
            data_start_row_override=data_start_override,
        )
    elif record["file_type"] == "pdf":
        parsed, _ = load_pdf_bytes(
            raw,
            table_id=record.get("sheet_name"),
            header_rows_override=header_override,
            data_start_row_override=data_start_override,
        )
    else:
        parsed, _ = load_excel_bytes(
            raw,
            sheet_name=record["sheet_name"],
            header_rows_override=header_override,
            data_start_row_override=data_start_override,
        )
    return parsed.dataframe.copy(), record, 0


def save_new_cleaned_snapshot(df: pd.DataFrame, dataset_id: str, version_number: int) -> str:
    content = dataframe_to_snapshot_bytes(df)
    return save_cleaned_file(content, dataset_id, version_number)


def get_effective_corrections(dataset_id: str) -> dict[str, dict[str, str]]:
    """Return user overrides keyed by column name: {col: {'role': ..., 'description': ...}}."""
    existing = db.get_understanding(dataset_id)
    if not existing:
        return {}
    return existing.get("corrections") or {}


def compute_context_hash(
    dataset_id: str,
    version_number: int,
    corrections: dict[str, Any],
    extra: str = "",
) -> str:
    payload = {
        "dataset_id": dataset_id,
        "version_number": version_number,
        "corrections": corrections,
        "model": GEMINI_MODEL,
        "extra": extra,
    }
    raw = json.dumps(payload, sort_keys=True, ensure_ascii=False).encode("utf-8")
    return hashlib.sha256(raw).hexdigest()


def compute_basic_metrics(df: pd.DataFrame) -> dict[str, int]:
    row_count = int(len(df))
    col_count = int(len(df.columns))
    missing_count = int(df.isna().sum().sum()) if row_count > 0 and col_count > 0 else 0
    dup_count = int(df.duplicated().sum()) if row_count > 0 and col_count > 0 else 0
    return {
        "row_count": row_count,
        "column_count": col_count,
        "missing_cell_count": missing_count,
        "duplicate_row_count": dup_count,
    }
