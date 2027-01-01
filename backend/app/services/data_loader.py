from collections import Counter
import csv
from dataclasses import dataclass, field
from datetime import date, datetime, time
from io import BytesIO, StringIO
import math
import re
from typing import Any, Optional

from charset_normalizer import from_bytes as detect_charset
import duckdb
import openpyxl
import pandas as pd

from app.config import PREVIEW_ROW_LIMIT
from app.schemas import ColumnProfile, ExcelSheetInfo


class DataLoadError(ValueError):
    """Raised when a file cannot be parsed into a table cleanly."""


_MISSING_TOKENS = {
    "",
    "na",
    "n/a",
    "null",
    "nan",
    "none",
    "#n/a",
    "#na",
    "#null!",
}

_BOOLEAN_TOKENS = {"true", "false", "yes", "no"}

# Supports plain integers, international grouping (1,234,567), AND Indian grouping (1,23,456 / 12,34,567)
_GROUPED_INT_PART = r"(?:\d+|\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})*,\d{3})"
_INT_RE = re.compile(rf"^[+-]?{_GROUPED_INT_PART}$")
_DECIMAL_RE = re.compile(
    rf"^[+-]?(?:{_GROUPED_INT_PART}\.\d+|\.\d+|\d+(?:\.\d+)?[eE][+-]?\d+)$"
)
_LEADING_ZERO_ID_RE = re.compile(r"^0\d+$")

# Generic total / subtotal row label detector (works across any domain)
_TOTAL_ROW_RE = re.compile(
    r"^(?:grand\s+|sub[\s\-]*|overall\s+|net\s+|gross\s+|all\s+)?totals?(?:\s*\([^)]{0,30}\))?[:\-]?$"
    r"|^all\s+(?:rows|items|records|categories|types|classes|groups)[:\-]?$"
    r"|^sum(?:\s+of\s+all)?[:\-]?$",
    re.IGNORECASE,
)

_DATE_PATTERNS = [
    (re.compile(r"^\d{4}-\d{2}-\d{2}$"), ("%Y-%m-%d",)),
    (re.compile(r"^\d{4}/\d{2}/\d{2}$"), ("%Y/%m/%d",)),
    (re.compile(r"^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?$"), (
        "%Y-%m-%d %H:%M:%S",
        "%Y-%m-%dT%H:%M:%S",
        "%Y-%m-%d %H:%M",
        "%Y-%m-%dT%H:%M",
    )),
    (re.compile(r"^\d{1,2}/\d{1,2}/\d{4}$"), ("%m/%d/%Y", "%d/%m/%Y")),
    (re.compile(r"^\d{1,2}-\d{1,2}-\d{4}$"), ("%d-%m-%Y", "%m-%d-%Y")),
    (re.compile(r"^[A-Za-z]{3,9}\s+\d{1,2},?\s+\d{4}$"), ("%B %d, %Y", "%b %d, %Y", "%B %d %Y", "%b %d %Y")),
    (re.compile(r"^\d{1,2}\s+[A-Za-z]{3,9}\s+\d{4}$"), ("%d %B %Y", "%d %b %Y")),
]

_DELIMITER_LABELS = {
    ",": "Comma (,)",
    ";": "Semicolon (;)",
    "\t": "Tab",
    "|": "Pipe (|)",
}

_FRIENDLY_ENCODING_LABELS = {
    "utf-8": "UTF-8",
    "utf-8-sig": "UTF-8 (with BOM)",
    "utf-16": "UTF-16",
    "utf-16-le": "UTF-16 (LE)",
    "utf-16-be": "UTF-16 (BE)",
    "utf-32": "UTF-32",
    "cp1252": "Windows-1252",
    "windows-1252": "Windows-1252",
    "latin-1": "Latin-1",
    "iso-8859-1": "ISO-8859-1",
    "ascii": "ASCII",
}

_CATEGORY_LABELS = {
    "integer": "numbers",
    "decimal": "numbers",
    "number": "numbers",
    "boolean": "yes/no values",
    "date": "dates",
    "text": "text",
}


@dataclass
class ParsedDataset:
    row_count: int
    column_count: int
    missing_cell_count: int
    duplicate_row_count: int
    empty_column_count: int
    mixed_column_count: int
    encoding_used: Optional[str]
    delimiter_used: Optional[str]
    columns: list[ColumnProfile]
    preview_rows: list[list[Any]]
    preview_row_count: int
    notes: list[str]
    duckdb_verified: bool
    dataframe: pd.DataFrame
    title_rows: list[str] = field(default_factory=list)
    header_rows: list[int] = field(default_factory=list)  # 1-based row numbers in raw sheet/file
    data_start_row: int = 2  # 1-based row number in raw sheet/file
    total_row_indices: list[int] = field(default_factory=list)  # 0-based indices into dataframe
    total_row_count: int = 0


def _clean_header_text(value: Any) -> str:
    if value is None:
        return ""
    text = str(value).replace("\xa0", " ").replace("\u200b", "")
    return " ".join(text.split())


def _friendly_encoding(encoding: str) -> str:
    key = encoding.lower().replace("_", "-")
    return _FRIENDLY_ENCODING_LABELS.get(key, encoding.upper())


def _decode_csv_bytes(content: bytes) -> tuple[str, str]:
    if content.startswith(b"\xef\xbb\xbf"):
        return content.decode("utf-8-sig"), "utf-8-sig"
    if content.startswith((b"\xff\xfe\x00\x00", b"\x00\x00\xfe\xff")):
        return content.decode("utf-32"), "utf-32"
    if content.startswith((b"\xff\xfe", b"\xfe\xff")):
        return content.decode("utf-16"), "utf-16"

    sample = content[:2048]
    if b"\x00" in sample and len(sample) >= 4:
        even_nulls = sum(1 for i in range(0, len(sample), 2) if sample[i] == 0)
        odd_nulls = sum(1 for i in range(1, len(sample), 2) if sample[i] == 0)
        half = max(1, len(sample) // 2)
        if odd_nulls / half > 0.7 and even_nulls / half < 0.2:
            try:
                return content.decode("utf-16-le"), "utf-16-le"
            except UnicodeDecodeError:
                pass
        if even_nulls / half > 0.7 and odd_nulls / half < 0.2:
            try:
                return content.decode("utf-16-be"), "utf-16-be"
            except UnicodeDecodeError:
                pass

    try:
        return content.decode("utf-8"), "utf-8"
    except UnicodeDecodeError:
        pass

    matches = detect_charset(content[:200_000])
    best = matches.best()
    if best and best.encoding:
        enc = best.encoding
        if enc.lower() == "cp1250":
            try:
                cp1250_text = content.decode("cp1250")
                cp1252_text = content.decode("cp1252")
                if cp1250_text == cp1252_text:
                    return cp1252_text, "cp1252"
                return cp1250_text, enc
            except UnicodeDecodeError:
                pass
        try:
            return content.decode(enc), enc
        except (UnicodeDecodeError, LookupError):
            pass

    for fallback in ("cp1252", "latin-1"):
        try:
            return content.decode(fallback), fallback
        except UnicodeDecodeError:
            continue

    return content.decode("utf-8", errors="replace"), "utf-8"


def _detect_delimiter(text: str) -> str:
    sample_lines = [line for line in text.splitlines() if line.strip()][:50]
    if not sample_lines:
        return ","

    candidates = [",", ";", "\t", "|"]
    best_delim = ","
    best_score = -1.0

    for delim in candidates:
        widths: list[int] = []
        for line in sample_lines:
            try:
                row = next(csv.reader([line], delimiter=delim, quotechar='"'))
                widths.append(len(row))
            except csv.Error:
                widths.append(1)

        if not widths or max(widths) <= 1:
            continue

        counts = Counter(widths)
        modal_width, modal_freq = counts.most_common(1)[0]
        if modal_width <= 1:
            continue

        consistency = modal_freq / len(widths)
        tie_bonus = 0.05 if delim == "," else (0.03 if delim == ";" else (0.02 if delim == "\t" else 0.0))
        score = consistency * 10.0 + min(modal_width, 50) * 0.05 + tie_bonus
        if score > best_score:
            best_score = score
            best_delim = delim

    if best_score > 0:
        return best_delim

    sample_text = "\n".join(sample_lines)
    try:
        dialect = csv.Sniffer().sniff(sample_text, delimiters=",;\t|")
        if dialect.delimiter in candidates:
            return dialect.delimiter
    except csv.Error:
        pass

    return ","


def _is_cell_blank(value: Any) -> bool:
    if value is None:
        return True
    if isinstance(value, float) and (math.isnan(value) or math.isinf(value)):
        return True
    if isinstance(value, str) and value.replace("\xa0", " ").strip() == "":
        return True
    return False


def _parse_grouped_number_string(text: str) -> Optional[int | float]:
    """Parse plain, international (1,234,567), or Indian (1,23,456) numeric strings cleanly."""
    cleaned = text.replace("\xa0", " ").strip()
    if not cleaned or _LEADING_ZERO_ID_RE.match(cleaned):
        return None
    if _INT_RE.match(cleaned):
        try:
            return int(cleaned.replace(",", ""))
        except ValueError:
            return None
    if _DECIMAL_RE.match(cleaned):
        try:
            num = float(cleaned.replace(",", ""))
            if math.isnan(num) or math.isinf(num):
                return None
            return num
        except ValueError:
            return None
    return None


def _normalize_cell_value(value: Any) -> Any:
    if value is None:
        return None
    if isinstance(value, bool):
        return value
    if isinstance(value, datetime):
        if value.hour == 0 and value.minute == 0 and value.second == 0 and value.microsecond == 0:
            return value.strftime("%Y-%m-%d")
        return value.strftime("%Y-%m-%d %H:%M:%S")
    if isinstance(value, date):
        return value.isoformat()
    if isinstance(value, time):
        return value.strftime("%H:%M:%S")
    if isinstance(value, int):
        return value
    if isinstance(value, float):
        if math.isnan(value) or math.isinf(value):
            return None
        return value
    text = str(value).replace("\xa0", " ").strip()
    if text.lower() in _MISSING_TOKENS:
        return None
    return text


def _row_numeric_ratio(row: list[Any]) -> tuple[int, int, float]:
    """Return (non_empty_count, numeric_or_date_count, ratio)."""
    non_empty = [cell for cell in row if not _is_cell_blank(cell)]
    if not non_empty:
        return 0, 0, 0.0
    num_hits = 0
    for cell in non_empty:
        if isinstance(cell, bool):
            continue
        if isinstance(cell, (int, float, datetime, date)):
            num_hits += 1
        elif isinstance(cell, str):
            txt = cell.replace("\xa0", " ").strip()
            if _parse_grouped_number_string(txt) is not None or _looks_like_date(txt):
                num_hits += 1
    return len(non_empty), num_hits, num_hits / len(non_empty)


def _detect_header_structure(
    rows: list[list[Any]],
    merged_ranges: Optional[list[tuple[int, int, int, int]]] = None,
) -> tuple[list[int], list[int], int]:
    """
    Generically detect title rows, single- or multi-row header block (1-based row indices),
    and 1-based data_start_row for ANY CSV or Excel table.

    merged_ranges: list of 0-based (min_row, min_col, max_row, max_col) tuples for Excel.
    Returns (title_row_indices_1based, header_row_indices_1based, data_start_row_1based).
    """
    if not rows:
        return [], [1], 2

    max_cols = max((len(r) for r in rows), default=1)
    merges = merged_ranges or []

    def _row_has_horizontal_merge(r0: int) -> bool:
        return any(mr <= r0 <= xr and xc > mc for (mr, mc, xr, xc) in merges)

    def _row_spans_full_title(r0: int) -> bool:
        non_empty = sum(1 for c in rows[r0] if not _is_cell_blank(c))
        if max_cols < 3 or non_empty != 1:
            return False
        # Either merged across most of the sheet OR a single non-empty cell sitting above a wider row
        merged_wide = any(
            mr <= r0 <= xr and (xc - mc + 1) >= max(3, int(max_cols * 0.6))
            for (mr, mc, xr, xc) in merges
        )
        if merged_wide:
            return True
        # Check if following rows are substantially wider
        for nxt in range(r0 + 1, min(len(rows), r0 + 4)):
            nxt_non_empty = sum(1 for c in rows[nxt] if not _is_cell_blank(c))
            if nxt_non_empty >= 2:
                return True
        return False

    # 1. Skip leading completely blank rows and detect leading title banner rows
    title_rows_0: list[int] = []
    scan = 0
    while scan < min(len(rows), 8):
        non_empty, _, _ = _row_numeric_ratio(rows[scan])
        if non_empty == 0:
            scan += 1
            continue
        if _row_spans_full_title(scan):
            title_rows_0.append(scan)
            scan += 1
            continue
        break

    if scan >= len(rows):
        # Fallback: first non-empty row
        for idx, r in enumerate(rows):
            if any(not _is_cell_blank(c) for c in r):
                return [], [idx + 1], idx + 2
        return [], [1], 2

    # 2. Identify single- vs multi-row header block starting at `scan`
    header_start = scan
    header_rows_0: list[int] = [header_start]
    max_header_end = min(len(rows), header_start + 5)

    # Check vertical merges anchored inside header rows
    vertical_merge_end = header_start
    for (mr, _mc, xr, _xc) in merges:
        if mr == header_start and xr > mr and xr < max_header_end:
            vertical_merge_end = max(vertical_merge_end, xr)

    def _looks_like_data_row(r0: int) -> bool:
        ne, hits, ratio = _row_numeric_ratio(rows[r0])
        if ne == 0:
            return False
        if hits >= 2 or (hits >= 1 and ratio >= 0.3):
            return True
        return False

    # Extend header block cleanly when:
    # (a) inside an Excel merged header span, OR
    # (b) a blank row sits right inside a merged span / before a dense text sub-header, OR
    # (c) the next row is a dense text-only sub-header under a sparser group-header row
    first_ne, first_hits, _ = _row_numeric_ratio(rows[header_start])
    cur = header_start + 1
    while cur < max_header_end:
        ne, hits, ratio = _row_numeric_ratio(rows[cur])

        # Stop immediately when we hit a real data row (past any vertical merge spanning blank rows)
        if _looks_like_data_row(cur):
            break

        inside_merge = cur <= vertical_merge_end or _row_has_horizontal_merge(cur)

        if ne == 0:
            # Blank row sandwiched inside a merged header or right before a text sub-header
            if inside_merge:
                cur += 1
                continue
            # Peek one row ahead to see if a dense text-only sub-header follows
            if cur + 1 < max_header_end:
                nxt_ne, nxt_hits, _ = _row_numeric_ratio(rows[cur + 1])
                if nxt_ne > first_ne and nxt_hits == 0 and first_hits == 0:
                    cur += 1
                    continue
            break

        # Non-empty, non-numeric row: include if inside Excel header merge OR clearly a sub-header
        if inside_merge and hits == 0:
            header_rows_0.append(cur)
            for (mr, _mc, xr, _xc) in merges:
                if mr == cur and xr > mr and xr < max_header_end:
                    vertical_merge_end = max(vertical_merge_end, xr)
            cur += 1
            continue

        # Multi-row CSV/Excel sub-header heuristic: prior header row was sparser (group header),
        # this row is denser text-only (0 numbers/dates), and next row exists & looks like data
        if first_hits == 0 and hits == 0 and ne > first_ne and ne >= max(2, int(max_cols * 0.5)):
            if cur + 1 < len(rows) and _looks_like_data_row(cur + 1):
                header_rows_0.append(cur)
                cur += 1
                continue

        # Also check Excel horizontal group merge directly on previous header row (e.g. Row 2 Fuel merged C2:AM2, Row 3 blank, Row 4 sub-headers)
        if _row_has_horizontal_merge(header_start) and hits == 0:
            header_rows_0.append(cur)
            cur += 1
            continue

        break

    data_start_0 = max(header_rows_0[-1], vertical_merge_end) + 1
    # Skip any blank row immediately between headers and first data row
    while data_start_0 < len(rows) and all(_is_cell_blank(c) for c in rows[data_start_0]):
        data_start_0 += 1

    return (
        [r + 1 for r in title_rows_0],
        [r + 1 for r in header_rows_0],
        data_start_0 + 1,
    )


def _build_combined_headers(
    rows: list[list[Any]],
    header_rows_1based: list[int],
    max_cols: int,
    merged_ranges: Optional[list[tuple[int, int, int, int]]] = None,
) -> list[str]:
    """
    Combine 1 or more header rows (propagating Excel merged spans horizontally)
    into clean single-line column names like "Fuel - DIESEL" or "Vehicle Class".
    """
    merges = merged_ranges or []
    # Map (row0, col0) -> anchor cell text for merged ranges
    merge_fill: dict[tuple[int, int], str] = {}
    for (mr, mc, xr, xc) in merges:
        if mr >= len(rows):
            continue
        anchor_val = rows[mr][mc] if mc < len(rows[mr]) else None
        anchor_txt = _clean_header_text(anchor_val)
        if not anchor_txt:
            continue
        for rr in range(mr, min(xr + 1, len(rows))):
            for cc in range(mc, min(xc + 1, max_cols)):
                merge_fill[(rr, cc)] = anchor_txt

    headers: list[str] = []
    for c_idx in range(max_cols):
        parts: list[str] = []
        for hr_1 in header_rows_1based:
            r0 = hr_1 - 1
            if r0 < 0 or r0 >= len(rows):
                continue
            val = rows[r0][c_idx] if c_idx < len(rows[r0]) else None
            txt = _clean_header_text(val) or merge_fill.get((r0, c_idx), "")
            if txt and (not parts or parts[-1].lower() != txt.lower()):
                parts.append(txt)
        headers.append(" - ".join(parts) if parts else "")
    return headers


def _normalize_headers(
    raw_headers: list[Any],
    notes: list[str],
) -> tuple[list[str], list[str]]:
    original_names: list[str] = []
    cleaned_raw: list[str] = []
    for item in raw_headers:
        text = _clean_header_text(item)
        original_names.append(text)
        cleaned_raw.append(text)

    used_names: set[str] = set()
    final_names: list[str] = []
    missing_assigned: list[str] = []
    duplicate_renames: list[str] = []

    non_empty_set = {name for name in cleaned_raw if name}
    col_counter = 1

    for idx, raw_name in enumerate(cleaned_raw):
        if not raw_name:
            candidate = f"Column {idx + 1}"
            while candidate in used_names or candidate in non_empty_set:
                col_counter += 1
                candidate = f"Column {col_counter}"
            used_names.add(candidate)
            final_names.append(candidate)
            missing_assigned.append(candidate)
            continue

        if raw_name not in used_names:
            used_names.add(raw_name)
            final_names.append(raw_name)
        else:
            suffix = 2
            candidate = f"{raw_name} ({suffix})"
            while candidate in used_names or candidate in non_empty_set:
                suffix += 1
                candidate = f"{raw_name} ({suffix})"
            used_names.add(candidate)
            final_names.append(candidate)
            duplicate_renames.append(f"{raw_name} → {candidate}")

    if missing_assigned:
        preview = ", ".join(missing_assigned[:5])
        extra = f" (and {len(missing_assigned) - 5} more)" if len(missing_assigned) > 5 else ""
        label = "header was" if len(missing_assigned) == 1 else "headers were"
        notes.append(
            f"{len(missing_assigned)} missing column {label} labeled automatically ({preview}{extra}) for display."
        )

    if duplicate_renames:
        preview = ", ".join(duplicate_renames[:4])
        extra = f" (and {len(duplicate_renames) - 4} more)" if len(duplicate_renames) > 4 else ""
        notes.append(
            f"Renamed duplicate column headers for display: {preview}{extra}."
        )

    return final_names, original_names


def _looks_like_date(text: str) -> bool:
    for pattern, formats in _DATE_PATTERNS:
        if pattern.match(text):
            trimmed = text.split(".")[0] if "." in text and "T" in text else text
            for fmt in formats:
                try:
                    datetime.strptime(trimmed, fmt)
                    return True
                except ValueError:
                    continue
    return False


def _classify_scalar(value: Any) -> str:
    if isinstance(value, bool):
        return "boolean"
    if isinstance(value, int):
        return "integer"
    if isinstance(value, float):
        return "integer" if value.is_integer() else "decimal"
    if not isinstance(value, str):
        return "text"

    text = value.replace("\xa0", " ").strip()
    lower = text.lower()
    if lower in _BOOLEAN_TOKENS:
        return "boolean"
    if _LEADING_ZERO_ID_RE.match(text):
        return "text"
    parsed_num = _parse_grouped_number_string(text)
    if parsed_num is not None:
        return "integer" if isinstance(parsed_num, int) else "decimal"
    if _looks_like_date(text):
        return "date"
    return "text"


def _profile_column(name: str, original_name: str, values: list[Any], total_rows: int) -> ColumnProfile:
    non_null = [v for v in values if v is not None]
    missing_count = total_rows - len(non_null)
    missing_pct = round((missing_count / total_rows) * 100, 1) if total_rows > 0 else 0.0

    if not non_null:
        return ColumnProfile(
            name=name,
            original_name=original_name,
            detected_type="Empty",
            raw_type="empty",
            missing_count=missing_count,
            missing_percentage=missing_pct,
            is_empty_column=True,
            is_mixed_type=False,
            type_note="Every cell in this column is empty." if total_rows > 0 else "No rows to inspect yet.",
        )

    counts = Counter(_classify_scalar(v) for v in non_null)
    grouped: Counter[str] = Counter()
    for cat, count in counts.items():
        if cat in ("integer", "decimal"):
            grouped["number"] += count
        else:
            grouped[cat] += count

    if len(grouped) == 1:
        sole_group = next(iter(grouped.keys()))
        if sole_group == "number":
            if "decimal" in counts:
                return ColumnProfile(
                    name=name,
                    original_name=original_name,
                    detected_type="Decimal number",
                    raw_type="decimal",
                    missing_count=missing_count,
                    missing_percentage=missing_pct,
                )
            return ColumnProfile(
                name=name,
                original_name=original_name,
                detected_type="Whole number",
                raw_type="integer",
                missing_count=missing_count,
                missing_percentage=missing_pct,
            )
        if sole_group == "boolean":
            return ColumnProfile(
                name=name,
                original_name=original_name,
                detected_type="Yes / No",
                raw_type="boolean",
                missing_count=missing_count,
                missing_percentage=missing_pct,
            )
        if sole_group == "date":
            return ColumnProfile(
                name=name,
                original_name=original_name,
                detected_type="Date",
                raw_type="date",
                missing_count=missing_count,
                missing_percentage=missing_pct,
            )
        return ColumnProfile(
            name=name,
            original_name=original_name,
            detected_type="Text",
            raw_type="text",
            missing_count=missing_count,
            missing_percentage=missing_pct,
        )

    parts = [
        f"{_CATEGORY_LABELS.get(cat, cat)} ({count})"
        for cat, count in grouped.most_common()
    ]
    if len(parts) == 2:
        summary = f"Mix of {parts[0]} and {parts[1]}"
    else:
        summary = "Mix of " + ", ".join(parts[:-1]) + f", and {parts[-1]}"

    return ColumnProfile(
        name=name,
        original_name=original_name,
        detected_type="Mixed values",
        raw_type="mixed",
        missing_count=missing_count,
        missing_percentage=missing_pct,
        is_empty_column=False,
        is_mixed_type=True,
        type_note=summary,
    )


def _detect_total_rows(rows: list[list[Any]]) -> list[int]:
    """Detect likely total or subtotal rows by checking label cells in the first 3 columns."""
    flagged: list[int] = []
    for r_idx, row in enumerate(rows):
        for cell in row[:3]:
            if cell is None or isinstance(cell, (int, float, bool)):
                continue
            txt = _clean_header_text(cell)
            if txt and _TOTAL_ROW_RE.match(txt):
                flagged.append(r_idx)
                break
    return flagged


def _finalize_dataset(
    raw_headers: list[Any],
    raw_data_rows: list[list[Any]],
    encoding_used: Optional[str],
    delimiter_used: Optional[str],
    notes: list[str],
    title_rows: list[str],
    header_rows: list[int],
    data_start_row: int,
) -> ParsedDataset:
    max_width = max([len(raw_headers)] + [len(row) for row in raw_data_rows], default=len(raw_headers))
    extra_cols = max_width - len(raw_headers)
    if extra_cols > 0:
        raw_headers = list(raw_headers) + [""] * extra_cols
        notes.append(
            f"Some rows contained more values than the header row; added {extra_cols} extra column(s) for display."
        )

    final_headers, original_headers = _normalize_headers(raw_headers, notes)

    short_rows = 0
    empty_rows = 0
    normalized_rows: list[list[Any]] = []
    for row in raw_data_rows:
        padded = list(row)
        if len(padded) < max_width:
            short_rows += 1
            padded.extend([None] * (max_width - len(padded)))
        norm_row = [_normalize_cell_value(cell) for cell in padded[:max_width]]
        if all(cell is None for cell in norm_row):
            empty_rows += 1
        normalized_rows.append(norm_row)

    if short_rows > 0:
        noun = "row" if short_rows == 1 else "rows"
        verb = "was" if short_rows == 1 else "were"
        notes.append(
            f"{short_rows} {noun} had fewer values than the header row and {verb} filled as empty for preview."
        )
    if empty_rows > 0:
        noun = "row" if empty_rows == 1 else "rows"
        notes.append(f"Found {empty_rows} completely empty {noun} inside this dataset.")

    # Convert strictly numeric columns (including Indian comma format 1,23,456) to real numbers!
    converted_comma_cols = 0
    columns: list[ColumnProfile] = []
    empty_col_names: list[str] = []
    mixed_col_names: list[str] = []
    row_count = len(normalized_rows)

    for idx, col_name in enumerate(final_headers):
        col_values = [row[idx] for row in normalized_rows]
        profile = _profile_column(col_name, original_headers[idx], col_values, row_count)
        columns.append(profile)
        if profile.raw_type in ("integer", "decimal") and row_count > 0:
            had_comma_string = False
            for r_i, val in enumerate(col_values):
                if isinstance(val, str):
                    parsed = _parse_grouped_number_string(val)
                    if parsed is not None:
                        if "," in val:
                            had_comma_string = True
                        normalized_rows[r_i][idx] = parsed
            if had_comma_string:
                converted_comma_cols += 1
        if profile.is_empty_column and row_count > 0:
            empty_col_names.append(col_name)
        if profile.is_mixed_type:
            mixed_col_names.append(col_name)

    if converted_comma_cols > 0:
        noun = "column" if converted_comma_cols == 1 else "columns"
        notes.append(
            f"Converted comma-formatted numbers (including Indian format) in {converted_comma_cols} {noun} so calculations work directly."
        )

    if title_rows:
        notes.append(f"Detected title row above headers: \"{title_rows[0][:100]}\".")
    if len(header_rows) > 1:
        rows_label = ", ".join(str(r) for r in header_rows)
        notes.append(
            f"Combined multi-row headers (rows {rows_label}); data starts on row {data_start_row}."
        )

    # Detect total / subtotal rows generically so they are never double-counted
    total_row_indices = _detect_total_rows(normalized_rows)
    if total_row_indices:
        labels = []
        for r_i in total_row_indices[:3]:
            first_txt = next(
                (str(c) for c in normalized_rows[r_i][:3] if isinstance(c, str) and c.strip()),
                "Total",
            )
            labels.append(f"row {r_i + 1} (\"{first_txt[:30]}\")")
        extra = f" and {len(total_row_indices) - 3} more" if len(total_row_indices) > 3 else ""
        notes.append(
            f"Flagged {len(total_row_indices)} possible total/subtotal "
            f"{'row' if len(total_row_indices) == 1 else 'rows'} ({', '.join(labels)}{extra}) "
            "so they are not counted twice in summaries."
        )

    df = pd.DataFrame(normalized_rows, columns=final_headers, dtype=object)

    column_count = int(len(df.columns))
    missing_cell_count = int(df.isna().sum().sum()) if row_count > 0 and column_count > 0 else 0
    duplicate_row_count = int(df.duplicated().sum()) if row_count > 0 and column_count > 0 else 0

    if empty_col_names:
        preview = ", ".join(empty_col_names[:4])
        extra = f" (and {len(empty_col_names) - 4} more)" if len(empty_col_names) > 4 else ""
        noun = "column" if len(empty_col_names) == 1 else "columns"
        notes.append(f"Found {len(empty_col_names)} completely empty {noun} ({preview}{extra}).")

    if mixed_col_names:
        preview = ", ".join(mixed_col_names[:4])
        extra = f" (and {len(mixed_col_names) - 4} more)" if len(mixed_col_names) > 4 else ""
        noun = "column has" if len(mixed_col_names) == 1 else "columns have"
        notes.append(
            f"{len(mixed_col_names)} {noun} mixed data types ({preview}{extra}). "
            "Check the column details below."
        )

    duckdb_verified = False
    if column_count > 0:
        con = duckdb.connect(":memory:")
        try:
            con.register("uploaded_data", df)
            db_count = con.execute("SELECT COUNT(*) FROM uploaded_data").fetchone()[0]
            duckdb_verified = int(db_count) == row_count
        finally:
            con.close()

    preview_rows = normalized_rows[:PREVIEW_ROW_LIMIT]

    return ParsedDataset(
        row_count=row_count,
        column_count=column_count,
        missing_cell_count=missing_cell_count,
        duplicate_row_count=duplicate_row_count,
        empty_column_count=len(empty_col_names),
        mixed_column_count=len(mixed_col_names),
        encoding_used=encoding_used,
        delimiter_used=delimiter_used,
        columns=columns,
        preview_rows=preview_rows,
        preview_row_count=len(preview_rows),
        notes=notes,
        duckdb_verified=duckdb_verified,
        dataframe=df,
        title_rows=title_rows,
        header_rows=header_rows,
        data_start_row=data_start_row,
        total_row_indices=total_row_indices,
        total_row_count=len(total_row_indices),
    )


def _read_excel_sheet_raw(
    content: bytes,
    sheet_name: Optional[str] = None,
) -> tuple[list[list[Any]], list[tuple[int, int, int, int]], str]:
    """Read an Excel sheet with merged cell coordinates intact (read_only=False)."""
    try:
        wb = openpyxl.load_workbook(BytesIO(content), read_only=False, data_only=True)
    except Exception as exc:
        raise DataLoadError(
            "This Excel file could not be opened. Make sure it is a valid, unencrypted .xlsx workbook."
        ) from exc

    try:
        available = wb.sheetnames
        if not available:
            raise DataLoadError("This Excel workbook does not contain any sheets.")
        if sheet_name:
            if sheet_name not in available:
                raise DataLoadError(
                    f"The sheet \"{sheet_name}\" was not found in this workbook."
                )
            selected = sheet_name
        elif len(available) == 1:
            selected = available[0]
        else:
            raise DataLoadError(
                "This workbook has multiple sheets. Please choose which sheet you want to upload."
            )

        ws = wb[selected]
        # 0-based merged cell coordinates: (min_row, min_col, max_row, max_col)
        merged = [
            (r.min_row - 1, r.min_col - 1, r.max_row - 1, r.max_col - 1)
            for r in ws.merged_cells.ranges
        ]
        raw_rows = [list(r) for r in ws.iter_rows(values_only=True)]
    finally:
        wb.close()

    # Trim trailing completely empty rows and trailing completely empty columns
    end_r = len(raw_rows)
    while end_r > 0 and all(_is_cell_blank(c) for c in raw_rows[end_r - 1]):
        end_r -= 1
    trimmed = raw_rows[:end_r]

    if not trimmed:
        raise DataLoadError(
            f"The sheet \"{selected}\" appears to be empty. Please choose a sheet that contains data."
        )

    max_non_empty_col = -1
    for row in trimmed:
        for c_i in range(len(row) - 1, -1, -1):
            if not _is_cell_blank(row[c_i]):
                if c_i > max_non_empty_col:
                    max_non_empty_col = c_i
                break
    if max_non_empty_col >= 0:
        trimmed = [row[: max_non_empty_col + 1] for row in trimmed]

    return trimmed, merged, selected


def load_csv_bytes(
    content: bytes,
    header_rows_override: Optional[list[int]] = None,
    data_start_row_override: Optional[int] = None,
) -> ParsedDataset:
    notes: list[str] = []
    text, encoding = _decode_csv_bytes(content)
    encoding_label = _friendly_encoding(encoding)

    if encoding.lower() not in ("utf-8", "ascii"):
        notes.append(
            f"Detected text encoding: {encoding_label} (read safely for preview; original file untouched)."
        )

    delimiter = _detect_delimiter(text)
    delimiter_label = _DELIMITER_LABELS.get(delimiter, delimiter)
    if delimiter != ",":
        notes.append(f"Detected {delimiter_label.lower()} between columns.")

    try:
        reader = csv.reader(StringIO(text, newline=""), delimiter=delimiter, quotechar='"')
        all_rows = list(reader)
    except csv.Error as exc:
        raise DataLoadError(
            "This CSV file has formatting issues that prevented reading it. "
            "Try re-exporting it as a standard CSV file."
        ) from exc

    # Trim trailing completely empty lines at EOF while keeping 1-based row indices accurate
    end_idx = len(all_rows)
    while end_idx > 0 and all(_is_cell_blank(cell) for cell in all_rows[end_idx - 1]):
        end_idx -= 1
    trimmed = all_rows[:end_idx]

    if not trimmed:
        raise DataLoadError(
            "This file appears to be empty (no column headers or rows found)."
        )

    max_cols = max((len(r) for r in trimmed), default=1)
    title_rows_1, auto_header_rows, auto_data_start = _detect_header_structure(trimmed, None)

    header_rows = (
        sorted({int(r) for r in header_rows_override if 1 <= int(r) <= len(trimmed)})
        if header_rows_override
        else auto_header_rows
    )
    if not header_rows:
        header_rows = auto_header_rows

    if data_start_row_override and data_start_row_override >= max(header_rows) + 1:
        data_start_row = int(data_start_row_override)
    else:
        data_start_row = auto_data_start if not header_rows_override else max(header_rows) + 1

    title_texts = [
        _clean_header_text(" ".join(str(c) for c in trimmed[r - 1] if not _is_cell_blank(c)))
        for r in title_rows_1
        if r < min(header_rows)
    ]
    title_texts = [t for t in title_texts if t]

    raw_headers = _build_combined_headers(trimmed, header_rows, max_cols, None)
    raw_data_rows = trimmed[data_start_row - 1 :]

    return _finalize_dataset(
        raw_headers=raw_headers,
        raw_data_rows=raw_data_rows,
        encoding_used=encoding_label,
        delimiter_used=delimiter_label,
        notes=notes,
        title_rows=title_texts,
        header_rows=header_rows,
        data_start_row=data_start_row,
    )


def _trim_sheet_rows(rows: list[list[Any]]) -> tuple[list[list[Any]], int]:
    leading_blank = 0
    start = 0
    while start < len(rows) and all(_is_cell_blank(cell) for cell in rows[start]):
        leading_blank += 1
        start += 1
    if start >= len(rows):
        return [], leading_blank
    end = len(rows)
    while end > start and all(_is_cell_blank(cell) for cell in rows[end - 1]):
        end -= 1
    trimmed = rows[start:end]
    max_non_empty_col = -1
    for row in trimmed:
        for col_idx in range(len(row) - 1, -1, -1):
            if not _is_cell_blank(row[col_idx]):
                if col_idx > max_non_empty_col:
                    max_non_empty_col = col_idx
                break
    if max_non_empty_col >= 0:
        trimmed = [row[: max_non_empty_col + 1] for row in trimmed]
    return trimmed, leading_blank


def inspect_excel_bytes(content: bytes) -> list[ExcelSheetInfo]:
    try:
        wb = openpyxl.load_workbook(BytesIO(content), read_only=False, data_only=True)
    except Exception as exc:
        raise DataLoadError(
            "This Excel file could not be opened. Make sure it is a valid, unencrypted .xlsx workbook."
        ) from exc

    sheets: list[ExcelSheetInfo] = []
    try:
        for name in wb.sheetnames:
            ws = wb[name]
            rows = [list(r) for r in ws.iter_rows(values_only=True)]
            trimmed, _ = _trim_sheet_rows(rows)
            if not trimmed:
                sheets.append(
                    ExcelSheetInfo(name=name, row_count=0, column_count=0, is_empty=True)
                )
            else:
                merged = [
                    (r.min_row - 1, r.min_col - 1, r.max_row - 1, r.max_col - 1)
                    for r in ws.merged_cells.ranges
                ]
                _, _, data_start = _detect_header_structure(trimmed, merged)
                col_count = max(len(r) for r in trimmed)
                data_row_count = max(0, len(trimmed) - (data_start - 1))
                sheets.append(
                    ExcelSheetInfo(
                        name=name,
                        row_count=data_row_count,
                        column_count=col_count,
                        is_empty=False,
                    )
                )
    finally:
        wb.close()

    if not sheets:
        raise DataLoadError("This Excel workbook does not contain any sheets.")
    return sheets


def load_excel_bytes(
    content: bytes,
    sheet_name: Optional[str] = None,
    header_rows_override: Optional[list[int]] = None,
    data_start_row_override: Optional[int] = None,
) -> tuple[ParsedDataset, str]:
    notes: list[str] = []
    trimmed, merged, selected_sheet = _read_excel_sheet_raw(content, sheet_name)
    max_cols = max((len(r) for r in trimmed), default=1)

    title_rows_1, auto_header_rows, auto_data_start = _detect_header_structure(trimmed, merged)

    header_rows = (
        sorted({int(r) for r in header_rows_override if 1 <= int(r) <= len(trimmed)})
        if header_rows_override
        else auto_header_rows
    )
    if not header_rows:
        header_rows = auto_header_rows

    if data_start_row_override and data_start_row_override >= max(header_rows) + 1:
        data_start_row = int(data_start_row_override)
    else:
        data_start_row = auto_data_start if not header_rows_override else max(header_rows) + 1

    title_texts = [
        _clean_header_text(" ".join(str(c) for c in trimmed[r - 1] if not _is_cell_blank(c)))
        for r in title_rows_1
        if r < min(header_rows)
    ]
    title_texts = [t for t in title_texts if t]

    raw_headers = _build_combined_headers(trimmed, header_rows, max_cols, merged)
    raw_data_rows = trimmed[data_start_row - 1 :]

    parsed = _finalize_dataset(
        raw_headers=raw_headers,
        raw_data_rows=raw_data_rows,
        encoding_used=None,
        delimiter_used=None,
        notes=notes,
        title_rows=title_texts,
        header_rows=header_rows,
        data_start_row=data_start_row,
    )
    return parsed, selected_sheet


def get_raw_top_rows(
    content: bytes,
    file_type: str,
    sheet_name: Optional[str] = None,
    limit: int = 12,
) -> dict[str, Any]:
    """Return the first `limit` raw rows (1-based) so users can inspect or adjust header rows."""
    if file_type == "xlsx":
        trimmed, merged, _ = _read_excel_sheet_raw(content, sheet_name)
    else:
        text, _ = _decode_csv_bytes(content)
        delimiter = _detect_delimiter(text)
        trimmed = list(csv.reader(StringIO(text, newline=""), delimiter=delimiter, quotechar='"'))
        merged = []

    auto_titles, auto_headers, auto_data_start = _detect_header_structure(trimmed, merged)
    preview_cap = min(len(trimmed), limit)
    raw_rows = [
        {
            "row_number": idx + 1,
            "cells": [
                "" if cell is None else _clean_header_text(cell) if isinstance(cell, str) else str(cell)
                for cell in trimmed[idx][:12]
            ],
            "total_cells": len(trimmed[idx]),
        }
        for idx in range(preview_cap)
    ]
    return {
        "rows": raw_rows,
        "detected_title_rows": auto_titles,
        "detected_header_rows": auto_headers,
        "detected_data_start_row": auto_data_start,
        "total_raw_rows": len(trimmed),
    }
