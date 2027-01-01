from collections import Counter
from difflib import SequenceMatcher
import hashlib
import math
from typing import Any, Optional

import pandas as pd

from app.services.dataset_state import compute_basic_metrics
from app.services.profiler import (
    build_column_stats,
    parse_date_value,
    parse_number_value,
)

# Roles where spelling/case fuzzy matching should NOT run
_SKIP_SPELLING_ROLES = frozenset({"id", "date", "measure", "free_text", "name", "contact", "address", "empty"})


def _is_missing(val: Any) -> bool:
    if val is None:
        return True
    if isinstance(val, float) and (math.isnan(val) or math.isinf(val)):
        return True
    if isinstance(val, str) and val.strip() == "":
        return True
    return False


def _short_id(*parts: str) -> str:
    joined = "|".join(parts)
    return hashlib.sha1(joined.encode("utf-8")).hexdigest()[:12]


def _detect_spelling_case_pairs(series: pd.Series, col_name: str) -> list[dict[str, Any]]:
    """
    Detect whitespace, case, and minor spelling inconsistencies.
    Returns explicit old -> new pairs with exact Pandas row counts.
    NEVER merges automatically — user approves or rejects every pair.
    """
    raw_values = [str(v) for v in series.tolist() if not _is_missing(v)]
    if not raw_values:
        return []

    raw_counts = Counter(raw_values)
    # Cap unique values scanned to keep CPU bounded on huge high-cardinality columns
    if len(raw_counts) > 200 or len(raw_counts) <= 1:
        return []

    pairs: list[dict[str, Any]] = []
    seen_pairs: set[tuple[str, str]] = set()

    # 1. Exact whitespace / casing variants (same stripped+casefolded key)
    groups: dict[str, list[tuple[str, int]]] = {}
    for val, cnt in raw_counts.items():
        key = " ".join(val.strip().split()).casefold()
        groups.setdefault(key, []).append((val, cnt))

    canonical_by_key: dict[str, str] = {}
    for key, variants in groups.items():
        # Prefer the most frequent trimmed single-spaced variant (or most frequent raw)
        variants_sorted = sorted(
            variants,
            key=lambda item: (item[0] == " ".join(item[0].strip().split()), item[1]),
            reverse=True,
        )
        canonical = variants_sorted[0][0]
        canonical_by_key[key] = canonical
        for old_val, cnt in variants_sorted[1:]:
            if old_val == canonical:
                continue
            pair_key = (old_val, canonical)
            if pair_key in seen_pairs:
                continue
            seen_pairs.add(pair_key)
            trimmed_old = " ".join(old_val.strip().split())
            kind = "whitespace" if trimmed_old == canonical else "case"
            pairs.append(
                {
                    "pair_id": _short_id("pair", col_name, old_val, canonical),
                    "old_value": old_val,
                    "new_value": canonical,
                    "affected_rows": int(cnt),
                    "kind": kind,
                }
            )

    # 2. Near-duplicate spelling pairs among distinct normalized canonical values
    keys = list(canonical_by_key.keys())
    # Skip if too many unique keys to compare quadratically
    if 1 < len(keys) <= 100:
        total_by_key = {k: sum(c for _, c in groups[k]) for k in keys}
        for i in range(len(keys)):
            for j in range(i + 1, len(keys)):
                k1, k2 = keys[i], keys[j]
                if len(k1) < 4 or len(k2) < 4:
                    continue
                # Avoid comparing values that are mostly digits (e.g., codes/years)
                if sum(ch.isdigit() for ch in k1) > 0 or sum(ch.isdigit() for ch in k2) > 0:
                    continue
                ratio = SequenceMatcher(None, k1, k2).ratio()
                if ratio >= 0.78:
                    # Suggest replacing the less frequent spelling with the more frequent spelling
                    c1, c2 = total_by_key[k1], total_by_key[k2]
                    if c1 >= c2:
                        old_val, new_val, cnt = canonical_by_key[k2], canonical_by_key[k1], c2
                    else:
                        old_val, new_val, cnt = canonical_by_key[k1], canonical_by_key[k2], c1
                    pair_key = (old_val, new_val)
                    if pair_key in seen_pairs or old_val == new_val:
                        continue
                    seen_pairs.add(pair_key)
                    pairs.append(
                        {
                            "pair_id": _short_id("pair", col_name, old_val, new_val),
                            "old_value": old_val,
                            "new_value": new_val,
                            "affected_rows": int(cnt),
                            "kind": "spelling",
                        }
                    )

    pairs.sort(key=lambda p: (p["kind"] != "whitespace", p["kind"] != "case", -p["affected_rows"]))
    return pairs


def detect_cleaning_issues(
    df: pd.DataFrame,
    corrections: dict[str, dict[str, str]],
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """
    Pure Pandas issue detection that explicitly respects user role corrections!
    Returns (issues, stats_list).
    """
    stats_list = build_column_stats(df, corrections)
    issues: list[dict[str, Any]] = []
    total_rows = int(len(df))

    if total_rows == 0:
        return issues, stats_list

    # 1. Exact duplicate rows (with explicit repeat-record warning!)
    dup_mask = df.duplicated(keep="first")
    dup_count = int(dup_mask.sum())
    if dup_count > 0:
        issues.append(
            {
                "issue_id": _short_id("duplicate_rows", str(dup_count)),
                "issue_type": "duplicate_rows",
                "title": f"{dup_count} exact duplicate {'row' if dup_count == 1 else 'rows'} found",
                "column_name": None,
                "column_role": None,
                "rows_affected": dup_count,
                "severity": "review",
                "default_selected": False,
                "warning": (
                    "Identical rows may be real repeat records (for example, two separate identical entries). "
                    "Please review carefully before removing them."
                ),
                "reason": "These rows match another row across every column.",
                "options": [
                    {
                        "action_type": "drop_duplicates",
                        "label": "Remove exact duplicate rows (keep first occurrence)",
                        "caution": "May remove legitimate repeat records.",
                    }
                ],
                "details": {},
                "spelling_pairs": [],
            }
        )

    # Column-by-column detection respecting user-corrected roles
    for col_stat in stats_list:
        col_name = col_stat["name"]
        role = col_stat["effective_role"]
        role_source = "user" if col_stat.get("user_role") else "detected"
        series = df[col_name]
        missing_count = int(col_stat["missing_count"])

        # 2. Missing values (never auto-selected, never automatically correct!)
        if missing_count > 0 and role != "empty":
            options: list[dict[str, Any]] = []
            if role == "measure" or col_stat["raw_type"] in ("integer", "decimal"):
                options.append(
                    {
                        "action_type": "fill_missing_median",
                        "label": "Fill empty cells with the column median",
                        "caution": "Optional — creates estimated values instead of blanks.",
                    }
                )
            elif role in ("category", "boolean"):
                options.append(
                    {
                        "action_type": "fill_missing_mode",
                        "label": "Fill empty cells with the most common value",
                        "caution": "Optional — may over-represent the most frequent group.",
                    }
                )
                options.append(
                    {
                        "action_type": "fill_missing_label",
                        "label": "Fill empty cells with \"Unknown\"",
                        "caution": "Optional — keeps missing status visible as a separate category.",
                    }
                )
            options.append(
                {
                    "action_type": "drop_missing_rows",
                    "label": f"Remove rows where \"{col_name}\" is empty",
                    "caution": "Optional — permanently drops those rows from the cleaned copy.",
                }
            )
            issues.append(
                {
                    "issue_id": _short_id("missing_values", col_name),
                    "issue_type": "missing_values",
                    "title": f"{missing_count} missing {'value' if missing_count == 1 else 'values'} in \"{col_name}\"",
                    "column_name": col_name,
                    "column_role": role,
                    "role_source": role_source,
                    "rows_affected": missing_count,
                    "severity": "optional",
                    "default_selected": False,
                    "warning": "Filling or dropping missing values changes your results and is not automatically right. Leave as-is if unsure.",
                    "reason": f"{col_stat['missing_percentage']:.1f}% of rows have an empty value in this column.",
                    "options": options,
                    "details": {"missing_percentage": col_stat["missing_percentage"]},
                    "spelling_pairs": [],
                }
            )

        # 3. Inconsistent spelling / case / whitespace (only for category or general text, NOT IDs/dates/measures/PII)
        if role in ("category", "text") and role not in _SKIP_SPELLING_ROLES:
            pairs = _detect_spelling_case_pairs(series, col_name)
            if pairs:
                affected_vals = {p["old_value"] for p in pairs}
                affected_rows = sum(1 for v in series.tolist() if not _is_missing(v) and str(v) in affected_vals)
                issues.append(
                    {
                        "issue_id": _short_id("inconsistent_text", col_name),
                        "issue_type": "inconsistent_text",
                        "title": f"Inconsistent text or casing in \"{col_name}\" ({len(pairs)} {'pair' if len(pairs) == 1 else 'pairs'})",
                        "column_name": col_name,
                        "column_role": role,
                        "role_source": role_source,
                        "rows_affected": affected_rows,
                        "severity": "review",
                        "default_selected": False,
                        "warning": "Similar values are never merged automatically. Approve or reject each pair below individually.",
                        "reason": "Found values that differ only by spaces, capitalization, or similar spelling.",
                        "options": [
                            {
                                "action_type": "apply_spelling_pairs",
                                "label": "Apply only the approved old → new pairs",
                                "caution": "Unchecked pairs will stay unchanged.",
                            }
                        ],
                        "details": {},
                        "spelling_pairs": pairs,
                    }
                )

        # 4. Wrong numeric types (for measure columns, including user-corrected measure role!)
        if role == "measure":
            non_null_items = [(i, v) for i, v in enumerate(series.tolist()) if not _is_missing(v)]
            invalid_nums = [v for _, v in non_null_items if parse_number_value(v) is None]
            if invalid_nums:
                examples = list(dict.fromkeys(str(v)[:30] for v in invalid_nums))[:5]
                issues.append(
                    {
                        "issue_id": _short_id("wrong_type_numeric", col_name),
                        "issue_type": "wrong_type",
                        "title": f"{len(invalid_nums)} non-numeric {'entry' if len(invalid_nums) == 1 else 'entries'} in \"{col_name}\"",
                        "column_name": col_name,
                        "column_role": role,
                        "role_source": role_source,
                        "rows_affected": len(invalid_nums),
                        "severity": "review",
                        "default_selected": False,
                        "warning": "Review whether these text values mean missing data or belong in a different column.",
                        "reason": f"This column is treated as a measure ({role_source} role), but some cells cannot be read as numbers.",
                        "options": [
                            {
                                "action_type": "coerce_numeric_null",
                                "label": "Clear non-numeric values (set to empty) and standardize numbers",
                                "caution": "Optional — replaces those text cells with empty cells.",
                            },
                            {
                                "action_type": "drop_invalid_numeric_rows",
                                "label": "Remove rows with non-numeric values in this column",
                                "caution": "Optional — removes those rows from the cleaned copy.",
                            },
                        ],
                        "details": {"sample_invalid_count": len(invalid_nums), "invalid_examples": examples},
                        "spelling_pairs": [],
                    }
                )

            # 5. Unusually high (or low) values (IQR rule — strictly optional, NEVER auto-recommended!)
            nums = [parse_number_value(v) for _, v in non_null_items]
            valid_nums = [n for n in nums if n is not None]
            if len(valid_nums) >= 8:
                s_num = pd.Series(valid_nums, dtype="float64")
                q1 = float(s_num.quantile(0.25))
                q3 = float(s_num.quantile(0.75))
                iqr = q3 - q1
                if iqr > 0:
                    lower = q1 - 1.5 * iqr
                    upper = q3 + 1.5 * iqr
                    min_actual = float(s_num.min())
                    # Never display a negative typical range for data that has no negative values!
                    display_lower = max(0.0, lower) if min_actual >= 0 else lower
                    has_low = int((s_num < display_lower).sum()) > 0
                    has_high = int((s_num > upper).sum()) > 0
                    outlier_count = int(((s_num < display_lower) | (s_num > upper)).sum())
                    if outlier_count > 0:
                        if has_high and has_low:
                            phrase = "unusually high or low value" if outlier_count == 1 else "unusually high or low values"
                        elif has_low:
                            phrase = "unusually low value" if outlier_count == 1 else "unusually low values"
                        else:
                            phrase = "unusually high value" if outlier_count == 1 else "unusually high values"
                        issues.append(
                            {
                                "issue_id": _short_id("possible_outliers", col_name),
                                "issue_type": "possible_outliers",
                                "title": f"{outlier_count} {phrase} in \"{col_name}\"",
                                "column_name": col_name,
                                "column_role": role,
                                "role_source": role_source,
                                "rows_affected": outlier_count,
                                "severity": "optional",
                                "default_selected": False,
                                "warning": "Extreme values can be genuine real-world events, not errors. Never remove or cap them unless you are sure.",
                                "reason": f"Values fall outside the typical range ({display_lower:,.2f} to {upper:,.2f}).",
                                "options": [
                                    {
                                        "action_type": "cap_outliers",
                                        "label": f"Cap extreme values to {display_lower:,.2f} – {upper:,.2f}",
                                        "caution": "Optional — alters the actual recorded extreme values.",
                                    },
                                    {
                                        "action_type": "drop_outliers",
                                        "label": "Remove rows containing these extreme values",
                                        "caution": "Optional — deletes rows from the cleaned copy.",
                                    },
                                ],
                                "details": {
                                    "lower_bound": round(display_lower, 4),
                                    "upper_bound": round(upper, 4),
                                    "q1": round(q1, 4),
                                    "q3": round(q3, 4),
                                },
                                "spelling_pairs": [],
                            }
                        )

        # 6. Invalid dates (for date columns, including user-corrected date role!)
        if role == "date":
            non_null_items = [(i, v) for i, v in enumerate(series.tolist()) if not _is_missing(v)]
            invalid_dates = [v for _, v in non_null_items if parse_date_value(v) is None]
            if invalid_dates:
                examples = list(dict.fromkeys(str(v)[:30] for v in invalid_dates))[:5]
                issues.append(
                    {
                        "issue_id": _short_id("invalid_dates", col_name),
                        "issue_type": "invalid_dates",
                        "title": f"{len(invalid_dates)} invalid {'date' if len(invalid_dates) == 1 else 'dates'} in \"{col_name}\"",
                        "column_name": col_name,
                        "column_role": role,
                        "role_source": role_source,
                        "rows_affected": len(invalid_dates),
                        "severity": "review",
                        "default_selected": False,
                        "warning": "Check whether these cells contain unusual date formats before clearing or dropping them.",
                        "reason": f"This column is treated as a date ({role_source} role), but some entries could not be parsed as valid dates.",
                        "options": [
                            {
                                "action_type": "clear_invalid_dates",
                                "label": "Set invalid dates to empty (and format valid dates as YYYY-MM-DD)",
                                "caution": "Optional — clears unparseable entries.",
                            },
                            {
                                "action_type": "drop_invalid_date_rows",
                                "label": "Remove rows with invalid dates in this column",
                                "caution": "Optional — removes those rows from the cleaned copy.",
                            },
                        ],
                        "details": {"invalid_examples": examples},
                        "spelling_pairs": [],
                    }
                )

    return issues, stats_list


def _apply_single_action(
    df: pd.DataFrame,
    action: dict[str, Any],
    issue_lookup: dict[str, dict[str, Any]],
) -> tuple[pd.DataFrame, int, str]:
    """
    Execute ONE strictly allowlisted cleaning action on a copy of df.
    Returns (updated_df, rows_affected, plain_reason).
    """
    action_type = action.get("action_type", "")
    issue_id = action.get("issue_id", "")
    issue = issue_lookup.get(issue_id)
    if not issue:
        raise ValueError("Selected issue is no longer present in the current version of this dataset.")

    col = issue.get("column_name")
    allowed_types = {opt["action_type"] for opt in issue.get("options", [])}
    if action_type not in allowed_types:
        raise ValueError(f"Action \"{action_type}\" is not allowed for this issue.")

    work = df.copy()

    if action_type == "drop_duplicates":
        before = len(work)
        work = work.drop_duplicates(keep="first").reset_index(drop=True)
        affected = before - len(work)
        return work, affected, "Removed exact duplicate rows (kept first occurrence)."

    if not col or col not in work.columns:
        raise ValueError("The target column could not be found.")

    if action_type == "fill_missing_median":
        nums = [parse_number_value(v) for v in work[col].tolist()]
        valid = [n for n in nums if n is not None]
        if not valid:
            return work, 0, f"No valid numbers available to compute median for \"{col}\"."
        median_val = float(pd.Series(valid, dtype="float64").median())
        if median_val.is_integer():
            fill_val: Any = int(median_val)
        else:
            fill_val = round(median_val, 4)
        mask = work[col].apply(_is_missing)
        affected = int(mask.sum())
        work.loc[mask, col] = fill_val
        return work, affected, f"Filled {affected} missing cell(s) in \"{col}\" with median ({fill_val})."

    if action_type == "fill_missing_mode":
        non_null = [v for v in work[col].tolist() if not _is_missing(v)]
        if not non_null:
            return work, 0, f"No non-empty values available for \"{col}\"."
        mode_val = Counter(non_null).most_common(1)[0][0]
        mask = work[col].apply(_is_missing)
        affected = int(mask.sum())
        work.loc[mask, col] = mode_val
        return work, affected, f"Filled {affected} missing cell(s) in \"{col}\" with most common value (\"{mode_val}\")."

    if action_type == "fill_missing_label":
        mask = work[col].apply(_is_missing)
        affected = int(mask.sum())
        work.loc[mask, col] = "Unknown"
        return work, affected, f"Filled {affected} missing cell(s) in \"{col}\" with \"Unknown\"."

    if action_type == "drop_missing_rows":
        mask = work[col].apply(_is_missing)
        affected = int(mask.sum())
        work = work.loc[~mask].reset_index(drop=True)
        return work, affected, f"Removed {affected} row(s) with missing values in \"{col}\"."

    if action_type == "apply_spelling_pairs":
        approved_ids = set(action.get("approved_pair_ids") or [])
        if not approved_ids:
            return work, 0, f"No spelling/case pairs were approved for \"{col}\"."
        pair_map = {
            p["old_value"]: p["new_value"]
            for p in issue.get("spelling_pairs", [])
            if p["pair_id"] in approved_ids
        }
        if not pair_map:
            return work, 0, f"No matching approved pairs found for \"{col}\"."

        affected = 0
        new_col_vals = []
        for val in work[col].tolist():
            if not _is_missing(val) and str(val) in pair_map:
                new_col_vals.append(pair_map[str(val)])
                affected += 1
            else:
                new_col_vals.append(val)
        work[col] = new_col_vals
        summary_pairs = ", ".join(f"\"{k}\" → \"{v}\"" for k, v in list(pair_map.items())[:5])
        extra = f" (+{len(pair_map) - 5} more)" if len(pair_map) > 5 else ""
        return work, affected, f"Applied approved text changes in \"{col}\": {summary_pairs}{extra}."

    if action_type == "coerce_numeric_null":
        affected = 0
        new_vals = []
        for val in work[col].tolist():
            if _is_missing(val):
                new_vals.append(None)
                continue
            num = parse_number_value(val)
            if num is None:
                new_vals.append(None)
                affected += 1
            else:
                new_vals.append(int(num) if num.is_integer() else num)
        work[col] = new_vals
        return work, affected, f"Cleared {affected} non-numeric cell(s) in \"{col}\" to empty."

    if action_type == "drop_invalid_numeric_rows":
        keep_mask = [
            _is_missing(val) or parse_number_value(val) is not None
            for val in work[col].tolist()
        ]
        affected = keep_mask.count(False)
        work = work.loc[keep_mask].reset_index(drop=True)
        return work, affected, f"Removed {affected} row(s) with non-numeric values in \"{col}\"."

    if action_type == "cap_outliers":
        lower = float(issue["details"]["lower_bound"])
        upper = float(issue["details"]["upper_bound"])
        affected = 0
        new_vals = []
        for val in work[col].tolist():
            num = parse_number_value(val)
            if num is None:
                new_vals.append(val)
            elif num < lower:
                new_vals.append(round(lower, 4))
                affected += 1
            elif num > upper:
                new_vals.append(round(upper, 4))
                affected += 1
            else:
                new_vals.append(val)
        work[col] = new_vals
        return work, affected, f"Capped {affected} extreme value(s) in \"{col}\" to {lower:.2f} – {upper:.2f}."

    if action_type == "drop_outliers":
        lower = float(issue["details"]["lower_bound"])
        upper = float(issue["details"]["upper_bound"])
        keep_mask = []
        for val in work[col].tolist():
            num = parse_number_value(val)
            if num is None:
                keep_mask.append(True)
            else:
                keep_mask.append(lower <= num <= upper)
        affected = keep_mask.count(False)
        work = work.loc[keep_mask].reset_index(drop=True)
        return work, affected, f"Removed {affected} row(s) with extreme values in \"{col}\"."

    if action_type == "clear_invalid_dates":
        affected = 0
        new_vals = []
        for val in work[col].tolist():
            if _is_missing(val):
                new_vals.append(None)
                continue
            dt = parse_date_value(val)
            if dt is None:
                new_vals.append(None)
                affected += 1
            else:
                if dt.hour == 0 and dt.minute == 0 and dt.second == 0:
                    new_vals.append(dt.strftime("%Y-%m-%d"))
                else:
                    new_vals.append(dt.strftime("%Y-%m-%d %H:%M:%S"))
        work[col] = new_vals
        return work, affected, f"Cleared {affected} invalid date(s) in \"{col}\" and standardized valid dates."

    if action_type == "drop_invalid_date_rows":
        keep_mask = [
            _is_missing(val) or parse_date_value(val) is not None
            for val in work[col].tolist()
        ]
        affected = keep_mask.count(False)
        work = work.loc[keep_mask].reset_index(drop=True)
        return work, affected, f"Removed {affected} row(s) with invalid dates in \"{col}\"."

    raise ValueError(f"Unsupported cleaning action: {action_type}")


def run_actions_on_copy(
    df: pd.DataFrame,
    selected_actions: list[dict[str, Any]],
    corrections: dict[str, dict[str, str]],
) -> tuple[pd.DataFrame, list[dict[str, Any]], dict[str, int], dict[str, int], list[dict[str, Any]]]:
    """
    Simulate or execute selected allowlisted actions strictly on a copy of df.
    Returns (new_df, step_logs, before_metrics, after_metrics, sample_diffs).
    """
    issues, _ = detect_cleaning_issues(df, corrections)
    issue_lookup = {item["issue_id"]: item for item in issues}

    before_metrics = compute_basic_metrics(df)
    current = df.copy()
    step_logs: list[dict[str, Any]] = []
    sample_diffs: list[dict[str, Any]] = []

    for action in selected_actions:
        step_before = compute_basic_metrics(current)
        prev_df = current
        next_df, rows_affected, reason = _apply_single_action(current, action, issue_lookup)
        step_after = compute_basic_metrics(next_df)
        issue = issue_lookup.get(action.get("issue_id", ""), {})
        if rows_affected > 0:
            step_logs.append(
                {
                    "action_id": action.get("issue_id", ""),
                    "action_type": action.get("action_type", ""),
                    "column_name": issue.get("column_name"),
                    "reason": reason,
                    "rows_affected": int(rows_affected),
                    "params": {
                        "approved_pair_ids": action.get("approved_pair_ids") or [],
                    },
                    "before_summary": step_before,
                    "after_summary": step_after,
                }
            )
            # Capture compact before/after diffs from THIS step before row counts diverge
            if len(sample_diffs) < 15:
                if len(prev_df) == len(next_df):
                    for row_idx in range(len(prev_df)):
                        changes = []
                        for col in prev_df.columns:
                            col_pos = prev_df.columns.get_loc(col)
                            b_val = prev_df.iat[row_idx, col_pos]
                            a_val = next_df.iat[row_idx, col_pos]
                            b_norm = None if _is_missing(b_val) else b_val
                            a_norm = None if _is_missing(a_val) else a_val
                            if b_norm != a_norm:
                                changes.append({"column": str(col), "before": b_norm, "after": a_norm})
                        if changes:
                            sample_diffs.append({"row_number": row_idx + 1, "changes": changes})
                            if len(sample_diffs) >= 15:
                                break
                else:
                    sample_diffs.append(
                        {
                            "row_number": None,
                            "changes": [
                                {
                                    "column": f"Row count ({issue.get('column_name') or 'table'})",
                                    "before": step_before["row_count"],
                                    "after": step_after["row_count"],
                                }
                            ],
                        }
                    )
            current = next_df

    after_metrics = compute_basic_metrics(current)
    return current, step_logs, before_metrics, after_metrics, sample_diffs
