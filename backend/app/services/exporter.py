import csv
from decimal import Decimal
from io import BytesIO, StringIO
import math
from typing import Any

import openpyxl
import pandas as pd

_FORMULA_PREFIXES = ("=", "+", "-", "@", "\t", "\r")


def _is_real_number(value: Any) -> bool:
    if isinstance(value, bool):
        return False
    return isinstance(value, (int, float, Decimal))


def neutralize_cell_for_spreadsheet(value: Any) -> tuple[Any, bool]:
    """
    Prevent spreadsheet formula injection for TEXT cells without changing real numbers.
    Returns (safe_value, was_neutralized_as_text).
    """
    if value is None:
        return None, False
    if isinstance(value, bool):
        return value, False
    if _is_real_number(value):
        if isinstance(value, float) and (math.isnan(value) or math.isinf(value)):
            return None, False
        # Real numbers such as -50 or -12.5 stay untouched numeric values!
        return value, False

    text = str(value)
    if not text:
        return "", False

    stripped = text.lstrip(" ")
    if text[0] in _FORMULA_PREFIXES or (stripped and stripped[0] in ("=", "+", "-", "@")):
        return "'" + text, True
    return text, False


def _prepare_export_value(value: Any, column_is_numeric: bool) -> tuple[Any, bool]:
    if value is None:
        return None, False
    if isinstance(value, bool):
        return value, False
    if _is_real_number(value):
        return neutralize_cell_for_spreadsheet(value)

    # If pandas holds a numeric string (e.g., "-50") inside an object column that is genuinely numeric,
    # preserve real numeric value so -50 is not corrupted into '-50.
    if isinstance(value, str) and column_is_numeric:
        cleaned = value.strip().replace(",", "")
        if cleaned:
            try:
                num_int = int(cleaned)
                # Keep leading-zero IDs as text
                if not (len(cleaned.lstrip("+-")) > 1 and cleaned.lstrip("+-").startswith("0")):
                    return num_int, False
            except ValueError:
                pass
            try:
                num_float = float(cleaned)
                if not (math.isnan(num_float) or math.isinf(num_float)):
                    return num_float, False
            except ValueError:
                pass

    return neutralize_cell_for_spreadsheet(value)


def _column_looks_strictly_numeric(series: pd.Series) -> bool:
    non_null = [v for v in series.tolist() if v is not None and not (isinstance(v, float) and math.isnan(v))]
    if not non_null:
        return False
    for v in non_null:
        if isinstance(v, bool):
            return False
        if isinstance(v, (int, float, Decimal)):
            continue
        if isinstance(v, str):
            s = v.strip().replace(",", "")
            if not s:
                continue
            try:
                float(s)
                if len(s.lstrip("+-")) > 1 and s.lstrip("+-").startswith("0") and "." not in s:
                    return False
                continue
            except ValueError:
                return False
        return False
    return True


def export_dataframe_to_csv_bytes(df: pd.DataFrame) -> bytes:
    numeric_cols = {col: _column_looks_strictly_numeric(df[col]) for col in df.columns}
    buf = StringIO(newline="")
    writer = csv.writer(buf, quoting=csv.QUOTE_MINIMAL)

    # Also neutralize formula-like column headers safely
    safe_headers = [neutralize_cell_for_spreadsheet(str(c))[0] for c in df.columns]
    writer.writerow(safe_headers)

    for row in df.itertuples(index=False, name=None):
        out_row: list[Any] = []
        for col, cell in zip(df.columns, row):
            if cell is None or (isinstance(cell, float) and math.isnan(cell)):
                out_row.append("")
                continue
            safe_val, _ = _prepare_export_value(cell, numeric_cols[col])
            out_row.append("" if safe_val is None else safe_val)
        writer.writerow(out_row)

    return buf.getvalue().encode("utf-8-sig")


def export_dataframe_to_xlsx_bytes(df: pd.DataFrame, sheet_name: str = "CleanedData") -> bytes:
    numeric_cols = {col: _column_looks_strictly_numeric(df[col]) for col in df.columns}
    wb = openpyxl.Workbook()
    ws = wb.active
    safe_title = (sheet_name or "CleanedData").strip()[:31] or "CleanedData"
    for bad_ch in "[]:*?/\\":
        safe_title = safe_title.replace(bad_ch, "_")
    ws.title = safe_title

    for c_idx, col_name in enumerate(df.columns, start=1):
        safe_header, _ = neutralize_cell_for_spreadsheet(str(col_name))
        cell = ws.cell(row=1, column=c_idx, value=safe_header)
        cell.data_type = "s"

    for r_idx, row in enumerate(df.itertuples(index=False, name=None), start=2):
        for c_idx, (col, raw_val) in enumerate(zip(df.columns, row), start=1):
            if raw_val is None or (isinstance(raw_val, float) and math.isnan(raw_val)):
                continue
            safe_val, forced_text = _prepare_export_value(raw_val, numeric_cols[col])
            if safe_val is None:
                continue
            cell = ws.cell(row=r_idx, column=c_idx, value=safe_val)
            if forced_text or isinstance(safe_val, str):
                cell.data_type = "s"

    out = BytesIO()
    wb.save(out)
    wb.close()
    return out.getvalue()
