from collections import Counter
from datetime import datetime
import math
from typing import Any, Optional

import pandas as pd

from app.services.data_loader import _classify_scalar, _profile_column
from app.services.privacy import (
    infer_sensitive_role_from_name,
    is_likely_non_personal_category_label_column,
    is_sensitive_for_samples,
    mask_column_name,
    mask_payload_recursive,
)

# Allowed semantic roles users and AI can assign
VALID_ROLES = (
    "date",
    "category",
    "measure",
    "id",
    "text",
    "free_text",
    "name",
    "contact",
    "address",
    "boolean",
    "empty",
)


def parse_number_value(value: Any) -> Optional[float]:
    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        if isinstance(value, float) and (math.isnan(value) or math.isinf(value)):
            return None
        return float(value)
    text = str(value).strip()
    if not text:
        return None
    cleaned = text.replace(",", "")
    try:
        num = float(cleaned)
        if math.isnan(num) or math.isinf(num):
            return None
        return num
    except ValueError:
        return None


def parse_date_value(value: Any) -> Optional[datetime]:
    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        return None
    text = str(value).strip()
    if not text:
        return None
    # Reject bare numbers like "2026"
    if text.isdigit():
        return None
    try:
        parsed = pd.to_datetime(text, errors="raise", format="mixed")
        if pd.isna(parsed):
            return None
        return parsed.to_pydatetime()
    except Exception:
        return None


def infer_heuristic_role(col_name: str, values: list[Any], raw_type: str, total_rows: int) -> tuple[str, bool, str]:
    """
    Deterministic Pandas heuristic role guess (used as context for AI AND fallback when AI is unavailable).
    Returns (role, is_uncertain, reason).
    """
    non_null = [v for v in values if v is not None]
    if not non_null:
        return "empty", False, "Every cell in this column is empty."

    name_hint = infer_sensitive_role_from_name(col_name, raw_type=raw_type)
    if name_hint in ("contact", "address", "name"):
        return name_hint, False, f"Column name matches {name_hint.replace('_', ' ')} pattern."
    if name_hint == "id":
        return "id", False, "Column name suggests an identifier."

    if raw_type == "date":
        return "date", False, "All non-empty values match date formats."
    if raw_type == "boolean":
        return "boolean", False, "All non-empty values are yes/no or true/false."

    unique_count = len({str(v).strip() for v in non_null})
    unique_ratio = unique_count / len(non_null) if non_null else 0.0

    # Numeric columns must NEVER be classified as free_text, even if all values are identical (e.g., all 0s)
    if raw_type in ("integer", "decimal"):
        if raw_type == "integer" and total_rows >= 8 and unique_ratio == 1.0:
            nums = [parse_number_value(v) for v in non_null]
            nums_clean = [n for n in nums if n is not None]
            if nums_clean and min(nums_clean) >= 0:
                return "id", True, "Every number is unique — could be an ID or a measure."
        return "measure", False, "Values are numeric."

    if name_hint == "free_text":
        return "free_text", False, "Column name matches free text pattern."

    if raw_type == "mixed":
        # Check if mostly numbers or mostly dates
        cats = Counter(_classify_scalar(v) for v in non_null)
        num_count = cats["integer"] + cats["decimal"]
        date_count = cats["date"]
        if num_count / len(non_null) >= 0.6:
            return "measure", True, "Mostly numeric with some non-numeric entries."
        if date_count / len(non_null) >= 0.6:
            return "date", True, "Mostly dates with some invalid or text entries."
        return "text", True, "Contains mixed types of values."

    # Plain text columns
    if total_rows >= 8 and unique_ratio >= 0.9:
        if is_likely_non_personal_category_label_column(col_name, non_null):
            return "category", False, "Descriptive category labels."
        avg_len = sum(len(str(v)) for v in non_null[:100]) / min(len(non_null), 100)
        if avg_len > 35:
            return "free_text", False, "Values look like long free-text entries."
        return "id", True, "Almost every value is unique — could be an ID, personal name, or category."

    if unique_count <= max(20, int(total_rows * 0.25)):
        return "category", False, "Limited set of repeated text labels."

    return "text", True, "Could be either categories or free text."


def build_column_stats(df: pd.DataFrame, corrections: dict[str, dict[str, str]]) -> list[dict[str, Any]]:
    """Compute exact Pandas column stats for both UI and masked LLM payload."""
    total_rows = int(len(df))
    stats_list: list[dict[str, Any]] = []

    for idx, col in enumerate(df.columns):
        col_name = str(col)
        values = df[col].tolist()
        # Convert float nan to None cleanly
        norm_values = [
            None if (v is None or (isinstance(v, float) and (math.isnan(v) or math.isinf(v)))) else v
            for v in values
        ]
        profile = _profile_column(col_name, col_name, norm_values, total_rows)
        non_null = [v for v in norm_values if v is not None]
        unique_count = len({str(v).strip() for v in non_null})

        user_corr = corrections.get(col_name) or {}
        user_role = user_corr.get("role")
        user_desc = user_corr.get("description")
        allow_labels = bool(user_corr.get("allow_labels"))

        name_hint = infer_sensitive_role_from_name(col_name, raw_type=profile.raw_type)
        is_name_flagged = name_hint == "name" or user_role == "name"

        h_role, h_uncertain, h_reason = infer_heuristic_role(col_name, norm_values, profile.raw_type, total_rows)
        effective_role = user_role if user_role in VALID_ROLES else h_role
        # Safety invariant: numeric columns can never be free_text unless explicitly set by user
        if profile.raw_type in ("integer", "decimal") and effective_role == "free_text" and user_role != "free_text":
            effective_role = "measure"

        suppress_samples, suppress_reason = is_sensitive_for_samples(
            col_name=col_name,
            effective_role=effective_role,
            raw_type=profile.raw_type,
            non_null_values=non_null,
            total_rows=total_rows,
            allow_labels=allow_labels,
        )

        # Numeric / date summary stats (real Pandas values!)
        numeric_stats: dict[str, Any] = {}
        if profile.raw_type in ("integer", "decimal") or (
            effective_role == "measure" and non_null
        ):
            nums = [parse_number_value(v) for v in non_null]
            nums_clean = [n for n in nums if n is not None]
            if nums_clean:
                s = pd.Series(nums_clean, dtype="float64")
                numeric_stats = {
                    "min": round(float(s.min()), 4),
                    "max": round(float(s.max()), 4),
                    "mean": round(float(s.mean()), 4),
                    "median": round(float(s.median()), 4),
                    "valid_numeric_count": int(len(nums_clean)),
                }

        date_stats: dict[str, Any] = {}
        if profile.raw_type == "date" or (effective_role == "date" and non_null):
            dates = [parse_date_value(v) for v in non_null]
            valid_dates = [d for d in dates if d is not None]
            if valid_dates:
                date_stats = {
                    "min_date": min(valid_dates).strftime("%Y-%m-%d"),
                    "max_date": max(valid_dates).strftime("%Y-%m-%d"),
                    "valid_date_count": len(valid_dates),
                }

        # Samples & top values ONLY when NOT sensitive!
        sample_values: list[str] = []
        top_values: list[dict[str, Any]] = []
        if not suppress_samples and non_null:
            seen: set[str] = set()
            for v in non_null:
                txt = str(v).strip()
                if txt and txt not in seen:
                    seen.add(txt)
                    sample_values.append(txt[:80])
                if len(sample_values) >= 5:
                    break
            counter = Counter(str(v).strip()[:80] for v in non_null)
            top_values = [{"value": val, "count": cnt} for val, cnt in counter.most_common(5)]

        stats_list.append(
            {
                "col_key": f"c{idx + 1}",
                "name": col_name,
                "detected_type": profile.detected_type,
                "raw_type": profile.raw_type,
                "missing_count": profile.missing_count,
                "missing_percentage": profile.missing_percentage,
                "unique_count": unique_count,
                "is_mixed_type": profile.is_mixed_type,
                "type_note": profile.type_note,
                "heuristic_role": h_role,
                "heuristic_uncertain": h_uncertain,
                "heuristic_reason": h_reason,
                "user_role": user_role,
                "user_description": user_desc,
                "allow_labels": allow_labels,
                "is_name_flagged": is_name_flagged,
                "effective_role": effective_role,
                "samples_withheld": suppress_samples,
                "samples_withheld_reason": suppress_reason,
                "numeric_stats": numeric_stats,
                "date_stats": date_stats,
                "sample_values": sample_values,
                "top_values": top_values,
            }
        )

    return stats_list


def build_masked_llm_payload(
    df: pd.DataFrame,
    filename: str,
    stats_list: list[dict[str, Any]],
) -> tuple[dict[str, Any], dict[str, str], dict[str, Any]]:
    """
    Build the ENTIRE outgoing Gemini payload, withholding samples/top values from
    free_text, name, contact, address, and ID columns, and recursively masking EVERY
    string value (including column names, stats, min/max, top values, and user corrections).

    Returns (masked_payload, col_key_to_real_name, privacy_report).
    """
    col_key_to_name: dict[str, str] = {}
    withheld_columns: list[str] = []
    masked_header_count = 0
    columns_payload: list[dict[str, Any]] = []

    for col in stats_list:
        col_key = col["col_key"]
        real_name = col["name"]
        col_key_to_name[col_key] = real_name

        safe_header, was_masked = mask_column_name(real_name, col_key)
        if was_masked:
            masked_header_count += 1

        if col["samples_withheld"]:
            withheld_columns.append(real_name)

        entry: dict[str, Any] = {
            "col_key": col_key,
            "column_name": safe_header,
            "detected_type": col["detected_type"],
            "missing_count": col["missing_count"],
            "missing_percentage": col["missing_percentage"],
            "unique_count": col["unique_count"],
            "heuristic_role": col["heuristic_role"],
            "type_note": col["type_note"],
            "samples_withheld": col["samples_withheld"],
        }

        # Include numeric/date bounds (masked again recursively just in case)
        if col["numeric_stats"]:
            entry["numeric_stats"] = col["numeric_stats"]
        if col["date_stats"]:
            entry["date_stats"] = col["date_stats"]

        # Include user corrections (ALSO masked by mask_payload_recursive!)
        if col.get("user_role"):
            entry["user_corrected_role"] = col["user_role"]
        if col.get("user_description"):
            entry["user_corrected_description"] = col["user_description"]

        # STRICT RULE: zero samples and zero top values for sensitive/free-text/ID columns
        if not col["samples_withheld"]:
            if col["sample_values"]:
                entry["sample_values"] = col["sample_values"]
            if col["top_values"]:
                entry["top_values"] = col["top_values"]

        columns_payload.append(entry)

    raw_payload: dict[str, Any] = {
        "file_label": filename,
        "row_count": int(len(df)),
        "column_count": int(len(df.columns)),
        "duplicate_row_count": int(df.duplicated().sum()) if len(df) > 0 and len(df.columns) > 0 else 0,
        "columns": columns_payload,
    }

    # Mask the WHOLE payload recursively (keys + every string leaf)
    masked_payload = mask_payload_recursive(raw_payload)

    privacy_report = {
        "samples_withheld_count": len(withheld_columns),
        "samples_withheld_columns": withheld_columns,
        "headers_masked_count": masked_header_count,
        "total_columns": len(stats_list),
    }

    return masked_payload, col_key_to_name, privacy_report


# --- Phase 4: Wide-data & Non-summable Column Helpers ---

import re as _re

_TOTAL_COL_RE = _re.compile(
    r"^(?:grand\s+|row\s+|overall\s+|net\s+|gross\s+|all\s+)?totals?$|^sum$|^total\s+count$",
    _re.IGNORECASE,
)
_PERCENT_COL_RE = _re.compile(r"(?:%|percent|pct|percentage|share|ratio|rate\b)", _re.IGNORECASE)
_CODE_COL_RE = _re.compile(
    r"^(?:s\.?\s*no\.?|sr\.?\s*no\.?|sl\.?\s*no\.?|serial|rank|row\s*num|index)$"
    r"|\b(?:zip|postal|postcode|pin\s*code|phone|mobile|code|sku|id|year)\b",
    _re.IGNORECASE,
)


def detect_wide_column_groups(stats_list: list[dict[str, Any]]) -> dict[str, Any]:
    """
    Generically detect wide-format tables where categories are separate numeric columns
    sharing a common "<Prefix> - " label (e.g., from merged multi-row headers), plus
    any row-level total columns that must NOT be double-counted.
    """
    prefix_groups: dict[str, list[str]] = {}
    total_columns: list[str] = []
    non_summable_columns: list[dict[str, str]] = []

    for col in stats_list:
        name = col["name"]
        role = col["effective_role"]
        raw_type = col["raw_type"]
        is_numeric = raw_type in ("integer", "decimal") or (role == "measure" and bool(col.get("numeric_stats")))

        if is_numeric and _TOTAL_COL_RE.match(name.strip()):
            total_columns.append(name)

        if role == "id":
            non_summable_columns.append({"column": name, "reason": "ID column (do not sum)"})
        elif _PERCENT_COL_RE.search(name):
            non_summable_columns.append({"column": name, "reason": "Percentage/rate/ratio (do not sum)"})
        elif is_numeric and _CODE_COL_RE.search(name):
            non_summable_columns.append({"column": name, "reason": "Serial/code/year column (do not sum)"})

        if is_numeric and " - " in name and not _TOTAL_COL_RE.match(name.strip()):
            prefix = name.split(" - ", 1)[0].strip()
            if prefix:
                prefix_groups.setdefault(prefix, []).append(name)

    wide_groups = [
        {"group_prefix": prefix, "columns": cols, "column_count": len(cols)}
        for prefix, cols in prefix_groups.items()
        if len(cols) >= 3
    ]

    return {
        "wide_groups": wide_groups,
        "total_columns": total_columns,
        "non_summable_columns": non_summable_columns,
    }
