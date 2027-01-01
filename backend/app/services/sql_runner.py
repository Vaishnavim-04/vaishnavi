import calendar
from dataclasses import dataclass
from datetime import date, datetime
import math
import re
import threading
import time
from typing import Any, Optional

import duckdb
import pandas as pd

from app.services.dataset_state import snapshot_bytes_to_dataframe
from app.services.data_loader import load_csv_bytes, load_excel_bytes
from app.services.pdf_loader import load_pdf_bytes
from app.services.profiler import parse_date_value, parse_number_value
from app.services.storage import read_cleaned_file, read_original_file
from app import db

SQL_TIMEOUT_SECONDS = 5.0
MAX_RESULT_ROWS = 200
MAX_ROWS_TO_GEMINI = 25


class SqlSafetyError(ValueError):
    """Raised when a proposed SQL query violates the read-only sandbox rules."""


class SqlExecutionError(RuntimeError):
    """Raised when DuckDB fails to run a validated query (or times out)."""


@dataclass
class SqlExecutionResult:
    sql: str
    columns: list[str]
    rows: list[list[Any]]
    returned_row_count: int
    total_table_rows: int
    truncated: bool
    is_aggregated: bool
    duration_ms: float


# Strip SQL single-line (--) and block (/* ... */) comments and string literals before keyword checks
_COMMENT_BLOCK_RE = re.compile(r"/\*.*?\*/", re.DOTALL)
_COMMENT_LINE_RE = re.compile(r"--[^\n]*")
_SINGLE_QUOTED_RE = re.compile(r"'(?:''|[^'])*'")

_FORBIDDEN_KEYWORDS_RE = re.compile(
    r"\b("
    r"insert|update|delete|drop|alter|create|truncate|merge|"
    r"copy|attach|detach|pragma|export|import|call|set|reset|load|install|"
    r"vacuum|checkpoint|execute|prepare|deallocate|begin|commit|rollback|"
    r"grant|revoke|use|show|describe|summarize|explain|pivot|unpivot"
    r")\b"
    # Block REPLACE statement/clause forms (CREATE OR REPLACE, INSERT OR REPLACE, REPLACE INTO,
    # or standalone REPLACE) while allowing the read-only string function REPLACE(str, old, new)
    r"|\bcreate\s+or\s+replace\b"
    r"|\bor\s+replace\b"
    r"|\breplace\s+into\b"
    r"|\breplace\b(?!\s*\()",
    re.IGNORECASE,
)

# Block file, network, env, catalog, and DuckDB introspection functions
_FORBIDDEN_FUNCTIONS_RE = re.compile(
    r"\b("
    r"read_csv|read_csv_auto|read_parquet|read_json|read_json_auto|read_json_objects|"
    r"read_ndjson|read_ndjson_auto|read_blob|read_text|read_xlsx|st_read|"
    r"parquet_scan|csv_scan|json_scan|iceberg_scan|delta_scan|"
    r"glob|getenv|system|shell|http_get|http_post|http_request|httpfs|"
    r"duckdb_\w+|sqlite_\w+|postgres_\w+|mysql_\w+|pg_\w+|"
    r"information_schema|main\.sqlite_master|sqlite_master|temp\.\w+|"
    r"current_setting|version|pragma_\w+"
    r")\b",
    re.IGNORECASE,
)

# Aggregate function calls
_AGGREGATE_FN_RE = re.compile(
    r"\b(count|sum|avg|min|max|median|mode|stddev|stddev_samp|stddev_pop|"
    r"variance|var_samp|var_pop|quantile|quantile_cont|quantile_disc|"
    r"percentile_cont|percentile_disc|string_agg|group_concat|list|bool_and|bool_or|"
    r"approx_count_distinct|approx_quantile|corr|covar_pop|covar_samp)\s*\(",
    re.IGNORECASE,
)
_GROUP_BY_RE = re.compile(r"\bgroup\s+by\b", re.IGNORECASE)
_SELECT_STAR_RE = re.compile(r"\bselect\s+(?:distinct\s+)?(?:\w+\.)?\*(?:\s|,|$|\bfrom\b)", re.IGNORECASE)
_QUALIFIED_STAR_RE = re.compile(r",\s*\w+\.\*|\(\s*\*\s*\)\s*(?!from)")
_FROM_JOIN_TABLE_RE = re.compile(r"\b(?:from|join)\s+([\"A-Za-z0-9_.\-/\\:']+)", re.IGNORECASE)
_CTE_NAME_RE = re.compile(r"\b([A-Za-z_][A-Za-z0-9_]*)\s+as\s*\(", re.IGNORECASE)


def _strip_comments_and_strings(sql: str) -> str:
    no_block = _COMMENT_BLOCK_RE.sub(" ", sql)
    no_line = _COMMENT_LINE_RE.sub(" ", no_block)
    no_strings = _SINGLE_QUOTED_RE.sub("''", no_line)
    return no_strings


def validate_sql_query(raw_sql: str) -> str:
    """
    Strictly allow only a SINGLE read-only SELECT (or WITH ... SELECT) query
    referencing only the registered in-memory table `data` (and its own CTEs).
    """
    if not raw_sql or not raw_sql.strip():
        raise SqlSafetyError("The proposed query was empty.")

    sql = raw_sql.strip()
    # Allow at most one trailing semicolon
    if sql.endswith(";"):
        sql = sql[:-1].strip()

    cleaned = _strip_comments_and_strings(sql).strip()
    if ";" in cleaned:
        raise SqlSafetyError("Only a single read-only query is allowed (no multiple statements).")

    first_token = cleaned.split(None, 1)[0].lower() if cleaned else ""
    if first_token not in ("select", "with"):
        raise SqlSafetyError("Only read-only SELECT queries are allowed.")

    if _FORBIDDEN_KEYWORDS_RE.search(cleaned):
        match = _FORBIDDEN_KEYWORDS_RE.search(cleaned)
        word = (match.group(1) or match.group(0)) if match else "disallowed keyword"
        raise SqlSafetyError(f"Query rejected because it contains a disallowed command ({word}).")

    if _FORBIDDEN_FUNCTIONS_RE.search(cleaned):
        match = _FORBIDDEN_FUNCTIONS_RE.search(cleaned)
        word = match.group(1) if match else "disallowed function"
        raise SqlSafetyError(f"Query rejected because it accesses files, network, or system info ({word}).")

    # Reject string literals that look like file paths/URLs in FROM/JOIN
    if re.search(r"\b(?:from|join)\s+'", sql, re.IGNORECASE):
        raise SqlSafetyError("Reading directly from file paths or URLs is not allowed.")

    # Verify every FROM/JOIN target is `data` or a CTE defined in this query
    cte_names = {m.group(1).lower() for m in _CTE_NAME_RE.finditer(cleaned)}
    for m in _FROM_JOIN_TABLE_RE.finditer(cleaned):
        target = m.group(1).strip().strip('"').lower()
        if target.startswith("("):
            continue
        # Handle EXTRACT(x FROM col) and TRIM(x FROM col) false positives!
        prefix_slice = cleaned[max(0, m.start() - 35) : m.start()].lower()
        if "extract(" in prefix_slice or "trim(" in prefix_slice or "substring(" in prefix_slice:
            continue
        if target not in cte_names and target != "data":
            # Allow subquery aliases or reject unknown tables
            if "." in target or "/" in target or "\\" in target:
                raise SqlSafetyError(
                    f"Only the selected dataset table (\"data\") may be queried, not \"{target}\"."
                )
            # Reject external table names explicitly
            if target != "data" and target not in cte_names:
                raise SqlSafetyError(
                    f"Only the selected dataset table (\"data\") may be queried, not \"{target}\"."
                )

    return sql


def is_query_aggregated(sql: str, returned_row_count: int, total_table_rows: int) -> bool:
    """
    Conservative check determining whether a query result is genuinely aggregated
    (safe to share summaries with Gemini, never raw rows like SELECT *).
    """
    cleaned = _strip_comments_and_strings(sql)
    # Any SELECT * in the outer/final query is treated as raw rows
    if _SELECT_STAR_RE.search(cleaned):
        return False
    # Must contain an aggregate function OR GROUP BY
    has_agg = bool(_AGGREGATE_FN_RE.search(cleaned))
    has_group = bool(_GROUP_BY_RE.search(cleaned))
    if not (has_agg or has_group):
        return False
    # Guard against degenerate GROUP BY every single row when table is non-trivial
    if total_table_rows >= 5 and has_group and returned_row_count >= total_table_rows and not has_agg:
        return False
    # Guard against window-only queries like SELECT col, SUM(x) OVER() FROM data (which return raw rows!)
    if not has_group and returned_row_count > 1 and total_table_rows > 1:
        return False
    return True


def load_dataset_version_dataframe(dataset_id: str, version_number: int) -> tuple[pd.DataFrame, dict[str, Any], int]:
    """Load an exact dataset version (0 = untouched original, >0 = cleaned snapshot)."""
    record = db.get_dataset(dataset_id)
    if record is None:
        raise FileNotFoundError("That uploaded file could not be found.")

    if version_number == 0:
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

    versions = db.list_cleaning_versions(dataset_id)
    match = next((v for v in versions if int(v["version_number"]) == int(version_number)), None)
    if not match or not match.get("stored_filename"):
        raise FileNotFoundError(f"Version v{version_number} could not be found for this dataset.")
    content = read_cleaned_file(match["stored_filename"])
    return snapshot_bytes_to_dataframe(content).copy(), record, int(version_number)


def prepare_typed_dataframe_for_duckdb(
    df: pd.DataFrame,
    stats_list: list[dict[str, Any]],
) -> pd.DataFrame:
    """
    Create a typed read-only Pandas copy for DuckDB so numeric aggregations and
    date/trend queries work accurately even on messy CSV text columns.
    """
    typed = pd.DataFrame(index=df.index)
    for stat in stats_list:
        col = stat["name"]
        role = stat["effective_role"]
        raw_type = stat["raw_type"]
        series = df[col]

        if raw_type in ("integer", "decimal") or (role == "measure" and stat["numeric_stats"]):
            nums = [parse_number_value(v) for v in series.tolist()]
            if raw_type == "integer" and all(n is None or n.is_integer() for n in nums):
                typed[col] = pd.array(
                    [None if n is None else int(n) for n in nums],
                    dtype="Int64",
                )
            else:
                typed[col] = pd.Series(nums, dtype="float64")
        elif raw_type == "date" or (role == "date" and stat["date_stats"]):
            dates = [parse_date_value(v) for v in series.tolist()]
            typed[col] = pd.to_datetime(dates, errors="coerce")
        elif raw_type == "boolean":
            def _to_bool(v: Any) -> Optional[bool]:
                if v is None:
                    return None
                if isinstance(v, bool):
                    return v
                s = str(v).strip().lower()
                if s in ("true", "yes"):
                    return True
                if s in ("false", "no"):
                    return False
                return None
            typed[col] = pd.array([_to_bool(v) for v in series.tolist()], dtype="boolean")
        else:
            # Keep as nullable string/object without altering values
            typed[col] = [
                None if (v is None or (isinstance(v, float) and math.isnan(v))) else str(v)
                for v in series.tolist()
            ]
    return typed


def _json_safe_cell(val: Any) -> Any:
    if val is None or pd.isna(val):
        return None
    if isinstance(val, bool):
        return val
    if isinstance(val, (pd.Timestamp, datetime)):
        if val.hour == 0 and val.minute == 0 and val.second == 0 and val.microsecond == 0:
            return val.strftime("%Y-%m-%d")
        return val.strftime("%Y-%m-%d %H:%M:%S")
    if isinstance(val, date):
        return val.isoformat()
    if isinstance(val, float):
        if math.isnan(val) or math.isinf(val):
            return None
        return round(val, 6)
    if isinstance(val, int):
        return val
    # Numpy / Pandas scalar conversion
    if hasattr(val, "item"):
        return _json_safe_cell(val.item())
    return str(val)


def execute_sandboxed_sql(typed_df: pd.DataFrame, raw_sql: str) -> SqlExecutionResult:
    """
    Execute a strictly validated, read-only DuckDB query against the single in-memory
    table `data`, with external access disabled, locked config, memory/thread limits,
    5-second timeout via interrupt(), and hard row cap (200 rows).
    """
    sql = validate_sql_query(raw_sql)
    total_table_rows = int(len(typed_df))

    con = duckdb.connect(":memory:")
    timed_out = threading.Event()
    timer: Optional[threading.Timer] = None
    t0 = time.perf_counter()
    try:
        con.execute("SET memory_limit = '256MB'")
        con.execute("SET threads = 2")
        # Register ONLY the single DataFrame copy as `data`
        con.register("data", typed_df)
        # Disable ALL external file/network/extension access and lock config!
        con.execute("SET enable_external_access = false")
        con.execute("SET lock_configuration = true")

        # Wrap safely with LIMIT MAX_RESULT_ROWS + 1 to detect truncation without altering inner SQL
        limited_sql = f"SELECT * FROM ({sql}) AS _q LIMIT {MAX_RESULT_ROWS + 1}"

        def _interrupt() -> None:
            timed_out.set()
            try:
                con.interrupt()
            except Exception:
                pass

        timer = threading.Timer(SQL_TIMEOUT_SECONDS, _interrupt)
        timer.daemon = True
        timer.start()

        rel = con.execute(limited_sql)
        col_names = [desc[0] for desc in (rel.description or [])]
        raw_rows = rel.fetchall()
    except duckdb.InterruptException as exc:
        raise SqlExecutionError(
            f"The query took longer than {int(SQL_TIMEOUT_SECONDS)} seconds and was stopped for safety."
        ) from exc
    except Exception as exc:
        if timed_out.is_set():
            raise SqlExecutionError(
                f"The query took longer than {int(SQL_TIMEOUT_SECONDS)} seconds and was stopped for safety."
            ) from exc
        raise SqlExecutionError(str(exc)) from exc
    finally:
        if timer is not None:
            timer.cancel()
        try:
            con.close()
        except Exception:
            pass

    duration_ms = round((time.perf_counter() - t0) * 1000, 1)
    truncated = len(raw_rows) > MAX_RESULT_ROWS
    capped_rows = raw_rows[:MAX_RESULT_ROWS]
    safe_rows = [[_json_safe_cell(cell) for cell in row] for row in capped_rows]

    is_agg = is_query_aggregated(sql, len(safe_rows), total_table_rows)

    return SqlExecutionResult(
        sql=sql,
        columns=col_names,
        rows=safe_rows,
        returned_row_count=len(safe_rows),
        total_table_rows=total_table_rows,
        truncated=truncated,
        is_aggregated=is_agg,
        duration_ms=duration_ms,
    )


def detect_incomplete_periods(
    typed_df: pd.DataFrame,
    stats_list: list[dict[str, Any]],
    question: str,
    sql: str,
) -> list[str]:
    """
    Detect incomplete first/last calendar periods (months, quarters, years, weeks)
    when the question or SQL compares time periods, so users are warned clearly.
    """
    combined = f"{question} {sql}".lower()
    mentions_period = any(
        kw in combined
        for kw in ("month", "quarter", "year", "week", "trend", "drop", "increase", "decrease", "change", "compare", "over time", "date_trunc", "strftime")
    )
    if not mentions_period:
        return []

    date_cols = [
        s["name"]
        for s in stats_list
        if s["effective_role"] == "date" and s["name"] in typed_df.columns
    ]
    if not date_cols:
        return []

    warnings: list[str] = []
    # Infer primary granularity
    is_month = any(kw in combined for kw in ("month", "monthly", "'month'", "%y-%m"))
    is_quarter = any(kw in combined for kw in ("quarter", "quarterly", "'quarter'"))
    is_year = ("year" in combined or "annual" in combined) and not is_month and not is_quarter

    if not (is_month or is_quarter or is_year):
        is_month = True  # sensible default when comparing over time

    for col in date_cols[:2]:
        s_dt = pd.to_datetime(typed_df[col], errors="coerce").dropna()
        if len(s_dt) < 2:
            continue

        if is_month:
            periods = s_dt.dt.to_period("M")
            unique_periods = sorted(periods.unique())
            if len(unique_periods) < 2:
                continue
            for p in (unique_periods[0], unique_periods[-1]):
                subset = s_dt[periods == p]
                last_day = calendar.monthrange(p.year, p.month)[1]
                min_d, max_d = subset.min().day, subset.max().day
                if (min_d > 3) or (max_d < last_day - 2):
                    warnings.append(
                        f"Incomplete month warning ({col}): {p} only has data from "
                        f"{subset.min().strftime('%Y-%m-%d')} to {subset.max().strftime('%Y-%m-%d')} "
                        f"(covers days {min_d}–{max_d} of {last_day}). Compare carefully against full months."
                    )
        elif is_quarter:
            periods = s_dt.dt.to_period("Q")
            unique_periods = sorted(periods.unique())
            if len(unique_periods) < 2:
                continue
            for p in (unique_periods[0], unique_periods[-1]):
                subset = s_dt[periods == p]
                q_start = p.start_time.date()
                q_end = p.end_time.date()
                actual_start = subset.min().date()
                actual_end = subset.max().date()
                if (actual_start - q_start).days > 5 or (q_end - actual_end).days > 5:
                    warnings.append(
                        f"Incomplete quarter warning ({col}): {p} only has data from "
                        f"{actual_start.isoformat()} to {actual_end.isoformat()}."
                    )
        elif is_year:
            periods = s_dt.dt.year
            unique_years = sorted(periods.unique())
            if len(unique_years) < 2:
                continue
            for yr in (unique_years[0], unique_years[-1]):
                subset = s_dt[periods == yr]
                actual_start = subset.min().date()
                actual_end = subset.max().date()
                if actual_start.month > 1 or actual_start.day > 10 or actual_end.month < 12 or actual_end.day < 21:
                    warnings.append(
                        f"Incomplete year warning ({col}): {yr} only has data from "
                        f"{actual_start.isoformat()} to {actual_end.isoformat()}."
                    )

    return warnings
