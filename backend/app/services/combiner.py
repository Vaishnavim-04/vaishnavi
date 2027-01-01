from collections import Counter
from datetime import datetime, timezone
from difflib import SequenceMatcher
import io
import math
from pathlib import Path
import re
from typing import Any, Literal, Optional
import uuid

import pandas as pd

from app import db
from app.agents.dashboard_graph import exclude_total_rows
from app.services.data_loader import load_csv_bytes
from app.services.dataset_state import get_effective_corrections
from app.services.profiler import build_column_stats, detect_wide_column_groups, parse_number_value
from app.services.sql_runner import load_dataset_version_dataframe
from app.services.storage import delete_original_file, save_original_file

CombineMode = Literal["keep_file1", "only_matches", "keep_all"]

MAX_COMBINED_ROWS = 250_000

# More restrictive role wins if the two files disagree on a shared column
_ROLE_RESTRICTIVENESS: dict[str, int] = {
    "contact": 100,
    "address": 95,
    "name": 90,
    "id": 85,
    "free_text": 80,
    "text": 50,
    "date": 40,
    "boolean": 35,
    "category": 30,
    "measure": 25,
    "empty": 0,
}

_SENSITIVE_ROLES = frozenset({"contact", "address", "name", "id", "free_text"})
_LEADING_ZERO_ID_RE = re.compile(r"^0\d+$")
_NORM_NAME_RE = re.compile(r"[^a-z0-9]+")


class CombineError(ValueError):
    """Plain-language validation error during combine."""


class CombineBlockedError(ValueError):
    """Raised when saving is blocked until the user resolves duplicates or explicitly confirms."""


def _is_empty_cell(val: Any) -> bool:
    if val is None:
        return True
    if isinstance(val, float) and math.isnan(val):
        return True
    if isinstance(val, str):
        return val.strip() == ""
    return False


def _display_key(val: Any) -> str:
    """Convert cell to exact display text while preserving leading zeros and stripping outer space."""
    if _is_empty_cell(val):
        return ""
    if isinstance(val, float) and val.is_integer():
        return str(int(val))
    return str(val).strip()


def _normalize_match_key(val: Any) -> Optional[str]:
    """
    Normalize a join key for matching:
    - Empty/blank/null values return None (and MUST NEVER match each other).
    - Leading zeros (e.g., '00123') stay intact as strings.
    - Outer/repeated whitespace ignored, case ignored.
    """
    if _is_empty_cell(val):
        return None
    if isinstance(val, float) and val.is_integer():
        text = str(int(val))
    else:
        text = str(val).replace("\xa0", " ").replace("\u200b", "")
    collapsed = " ".join(text.split()).lower()
    return collapsed if collapsed else None


def _normalize_col_name(name: str) -> str:
    return _NORM_NAME_RE.sub("", str(name).lower())


def _short_label(filename: str) -> str:
    stem = Path(filename).stem
    short = re.sub(r"[^A-Za-z0-9]+", "_", stem).strip("_")[:18]
    return short or "file"


def _load_clean_copy(dataset_id: str, version_number: int) -> tuple[pd.DataFrame, dict[str, Any], int, int]:
    raw_df, record, resolved_ver = load_dataset_version_dataframe(dataset_id, version_number)
    clean_df, excluded_totals = exclude_total_rows(raw_df)
    return clean_df, record, resolved_ver, excluded_totals


def suggest_matching_columns(
    left_id: str,
    left_version: int,
    right_id: str,
    right_version: int,
) -> dict[str, Any]:
    """
    Suggest likely matching column pairs between two uploaded datasets using
    normalized column-name similarity and actual non-empty value overlap.
    100% local — nothing sent to AI.
    """
    left_df, left_rec, left_ver, _ = _load_clean_copy(left_id, left_version)
    right_df, right_rec, right_ver, _ = _load_clean_copy(right_id, right_version)

    left_cols = [str(c) for c in left_df.columns]
    right_cols = [str(c) for c in right_df.columns]

    # Precompute normalized non-empty key sets per column (cap sample size for speed)
    left_keys: dict[str, set[str]] = {}
    for col in left_cols:
        vals = {_normalize_match_key(v) for v in left_df[col].tolist()[:5000]}
        vals.discard(None)
        left_keys[col] = vals  # type: ignore[assignment]

    right_keys: dict[str, set[str]] = {}
    for col in right_cols:
        vals = {_normalize_match_key(v) for v in right_df[col].tolist()[:5000]}
        vals.discard(None)
        right_keys[col] = vals  # type: ignore[assignment]

    candidates: list[dict[str, Any]] = []
    for lc in left_cols:
        l_norm = _normalize_col_name(lc)
        l_set = left_keys[lc]
        if not l_set:
            continue
        for rc in right_cols:
            r_norm = _normalize_col_name(rc)
            r_set = right_keys[rc]
            if not r_set:
                continue
            name_sim = SequenceMatcher(None, l_norm, r_norm).ratio() if (l_norm and r_norm) else 0.0
            exact_name = l_norm == r_norm and bool(l_norm)
            overlap = len(l_set & r_set)
            if overlap == 0 and name_sim < 0.72:
                continue
            overlap_ratio_left = overlap / len(l_set) if l_set else 0.0
            overlap_ratio_right = overlap / len(r_set) if r_set else 0.0
            # Penalize pure boolean/tiny-value overlaps slightly vs rich key overlaps
            richness = min(1.0, len(l_set & r_set) / 3.0)
            score = (
                (0.45 * (1.0 if exact_name else name_sim))
                + (0.55 * max(overlap_ratio_left, overlap_ratio_right) * richness)
            )
            if score < 0.25:
                continue
            reason_parts = []
            if exact_name:
                reason_parts.append("same column name")
            elif name_sim >= 0.72:
                reason_parts.append("similar column name")
            if overlap > 0:
                reason_parts.append(f"{overlap} matching values")
            candidates.append(
                {
                    "left_col": lc,
                    "right_col": rc,
                    "score": round(score, 3),
                    "overlap_count": overlap,
                    "reason": " and ".join(reason_parts) or "Possible match",
                }
            )

    candidates.sort(key=lambda x: (-x["score"], -x["overlap_count"], x["left_col"].lower()))
    best = candidates[0] if candidates else None

    return {
        "file1": {
            "id": left_id,
            "original_filename": left_rec["original_filename"],
            "version_number": left_ver,
            "row_count": int(len(left_df)),
            "columns": left_cols,
        },
        "file2": {
            "id": right_id,
            "original_filename": right_rec["original_filename"],
            "version_number": right_ver,
            "row_count": int(len(right_df)),
            "columns": right_cols,
        },
        "suggestions": candidates[:5],
        "recommended_left_col": best["left_col"] if best else (left_cols[0] if left_cols else None),
        "recommended_right_col": best["right_col"] if best else (right_cols[0] if right_cols else None),
    }


def _numeric_totals_map(df: pd.DataFrame, corrections: dict[str, dict[str, str]]) -> dict[str, float]:
    """Compute exact sums for numeric measure columns (skipping IDs, codes, percentages)."""
    if len(df) == 0:
        return {}
    stats = build_column_stats(df, corrections)
    wide = detect_wide_column_groups(stats)
    skip = {x["column"] for x in wide["non_summable_columns"]}
    totals: dict[str, float] = {}
    for s in stats:
        col = s["name"]
        if col in skip or col == "Match status":
            continue
        if s["raw_type"] in ("integer", "decimal") or s["effective_role"] == "measure":
            vals = [parse_number_value(v) for v in df[col].tolist()]
            clean = [v for v in vals if v is not None]
            if clean:
                totals[col] = round(float(sum(clean)), 4)
    return totals


def _build_combined_dataframe(
    left_df: pd.DataFrame,
    right_df: pd.DataFrame,
    left_key: str,
    right_key: str,
    left_filename: str,
    right_filename: str,
    mode: CombineMode,
    dedupe_exact_file2: bool,
) -> tuple[pd.DataFrame, dict[str, Any]]:
    """
    Core deterministic combine logic:
    - Empty keys NEVER match each other (kept separate with explicit Match status).
    - Leading-zero IDs preserved strictly as strings.
    - Tracks repeated keys, unmatched keys, exact duplicates removed in File 2, and
      column rename map so user corrections/privacy choices carry over accurately.
    """
    l_df = left_df.copy().reset_index(drop=True)
    r_df = right_df.copy().reset_index(drop=True)

    # Optional: remove exact duplicate rows from File 2 copy ONLY (never touches original!)
    exact_dupes_removed = 0
    if dedupe_exact_file2 and len(r_df) > 0:
        before_len = len(r_df)
        r_df = r_df.drop_duplicates().reset_index(drop=True)
        exact_dupes_removed = before_len - len(r_df)

    # Compute normalized keys strictly preserving leading zeros (string comparison)
    l_norm_list = [_normalize_match_key(v) for v in l_df[left_key].tolist()]
    r_norm_list = [_normalize_match_key(v) for v in r_df[right_key].tolist()]

    # Track display text for each normalized key
    l_display_by_norm: dict[str, str] = {}
    for raw, norm in zip(l_df[left_key].tolist(), l_norm_list):
        if norm is not None and norm not in l_display_by_norm:
            l_display_by_norm[norm] = _display_key(raw)
    r_display_by_norm: dict[str, str] = {}
    for raw, norm in zip(r_df[right_key].tolist(), r_norm_list):
        if norm is not None and norm not in r_display_by_norm:
            r_display_by_norm[norm] = _display_key(raw)

    l_counts = Counter(k for k in l_norm_list if k is not None)
    r_counts = Counter(k for k in r_norm_list if k is not None)

    l_repeated = [
        {"value": l_display_by_norm[k], "count": cnt}
        for k, cnt in l_counts.most_common(20)
        if cnt > 1
    ]
    r_repeated = [
        {"value": r_display_by_norm[k], "count": cnt}
        for k, cnt in r_counts.most_common(20)
        if cnt > 1
    ]

    l_key_set = set(l_counts.keys())
    r_key_set = set(r_counts.keys())

    # Rename colliding non-key columns clearly with source file short names
    l_tag = _short_label(left_filename)
    r_tag = _short_label(right_filename)
    if l_tag.lower() == r_tag.lower():
        l_tag = "file1"
        r_tag = "file2"

    left_col_map: dict[str, str] = {}
    right_col_map: dict[str, str] = {}

    left_non_key_lower = {str(c).lower() for c in l_df.columns if str(c) != left_key}
    right_non_key_lower = {str(c).lower() for c in r_df.columns if str(c) != right_key}

    output_cols: list[str] = []
    used_lower: set[str] = set()

    def _unique_name(base: str) -> str:
        candidate = base
        idx = 2
        while candidate.lower() in used_lower:
            candidate = f"{base} ({idx})"
            idx += 1
        used_lower.add(candidate.lower())
        return candidate

    for col in l_df.columns:
        cname = str(col)
        if cname == left_key:
            out_name = _unique_name(cname)
        elif cname.lower() in right_non_key_lower:
            out_name = _unique_name(f"{cname} ({l_tag})")
        else:
            out_name = _unique_name(cname)
        left_col_map[cname] = out_name
        output_cols.append(out_name)

    for col in r_df.columns:
        cname = str(col)
        if cname == right_key:
            right_col_map[cname] = left_col_map[left_key]
            continue
        if cname.lower() in left_non_key_lower or cname.lower() in used_lower:
            out_name = _unique_name(f"{cname} ({r_tag})")
        else:
            out_name = _unique_name(cname)
        right_col_map[cname] = out_name
        output_cols.append(out_name)

    match_status_col = _unique_name("Match status")
    output_cols.append(match_status_col)

    # Index File 2 rows by normalized non-empty key (NEVER index empty keys!)
    r_rows_by_key: dict[str, list[dict[str, Any]]] = {}
    r_records = r_df.to_dict(orient="records")
    for r_row, norm in zip(r_records, r_norm_list):
        if norm is not None:
            r_rows_by_key.setdefault(norm, []).append(r_row)

    # Build combined rows deterministically, enforcing row-expansion cap!
    combined_rows: list[dict[str, Any]] = []
    matched_left_rows = 0
    unmatched_left_rows = 0
    empty_left_rows = 0
    unmatched_left_keys_seen: list[str] = []
    unmatched_right_keys_seen: list[str] = []
    matched_right_norm_keys: set[str] = set()

    l_records = l_df.to_dict(orient="records")
    for l_row, norm in zip(l_records, l_norm_list):
        base: dict[str, Any] = {left_col_map[str(k)]: v for k, v in l_row.items()}
        if norm is None:
            empty_left_rows += 1
            unmatched_left_rows += 1
            if mode in ("keep_file1", "keep_all"):
                row_out = {**base, match_status_col: "No match (empty key)"}
                combined_rows.append(row_out)
            continue

        matches = r_rows_by_key.get(norm)
        if matches:
            matched_left_rows += 1
            matched_right_norm_keys.add(norm)
            for r_row in matches:
                if len(combined_rows) >= MAX_COMBINED_ROWS:
                    raise CombineError(
                        f"Combining these files with repeated keys would exceed the safety limit of {MAX_COMBINED_ROWS:,} rows. "
                        "Please check for duplicate keys first."
                    )
                merged = dict(base)
                for rk, rv in r_row.items():
                    if str(rk) != right_key:
                        merged[right_col_map[str(rk)]] = rv
                merged[match_status_col] = "Matched"
                combined_rows.append(merged)
        else:
            unmatched_left_rows += 1
            disp = l_display_by_norm[norm]
            if disp not in unmatched_left_keys_seen and len(unmatched_left_keys_seen) < 20:
                unmatched_left_keys_seen.append(disp)
            if mode in ("keep_file1", "keep_all"):
                row_out = {**base, match_status_col: "No match in File 2"}
                combined_rows.append(row_out)

    # Track File 2 unmatched rows (including empty keys!)
    empty_right_rows = sum(1 for k in r_norm_list if k is None)
    unmatched_right_rows = 0
    for r_row, norm in zip(r_records, r_norm_list):
        if norm is None or norm not in matched_right_norm_keys:
            unmatched_right_rows += 1
            if norm is not None:
                disp = r_display_by_norm[norm]
                if disp not in unmatched_right_keys_seen and len(unmatched_right_keys_seen) < 20:
                    unmatched_right_keys_seen.append(disp)
            if mode == "keep_all":
                if len(combined_rows) >= MAX_COMBINED_ROWS:
                    raise CombineError(
                        f"Combining these files would exceed the safety limit of {MAX_COMBINED_ROWS:,} rows."
                    )
                row_out: dict[str, Any] = {}
                for rk, rv in r_row.items():
                    row_out[right_col_map[str(rk)]] = rv
                row_out[match_status_col] = (
                    "No match (empty key)" if norm is None else "Only in File 2"
                )
                combined_rows.append(row_out)

    combined_df = pd.DataFrame(combined_rows, columns=output_cols, dtype=object)
    # Normalize pandas NaN to None cleanly while preserving leading-zero strings
    combined_df = combined_df.where(pd.notna(combined_df), None)

    total_left_rows = int(len(l_df))
    repeated_f2_matching = [
        item for item in r_repeated if _normalize_match_key(item["value"]) in l_key_set
    ]
    blocked_by_dupes = len(repeated_f2_matching) > 0 or (
        len(r_repeated) > 0 and mode == "keep_all"
    )
    # Build plain-language match summary
    match_summary = f"{matched_left_rows} of {total_left_rows} {'row' if total_left_rows == 1 else 'rows'} matched"
    if empty_left_rows > 0:
        match_summary += f" ({empty_left_rows} empty {'value' if empty_left_rows == 1 else 'values'} kept unmatched)"

    meta = {
        "match_summary": match_summary,
        "file1_row_count": total_left_rows,
        "file2_row_count": int(len(r_df)),
        "exact_dupes_removed_file2": exact_dupes_removed,
        "matched_file1_rows": matched_left_rows,
        "unmatched_file1_rows": unmatched_left_rows,
        "empty_file1_keys": empty_left_rows,
        "unmatched_file2_rows": unmatched_right_rows,
        "empty_file2_keys": empty_right_rows,
        "unmatched_file1_samples": unmatched_left_keys_seen,
        "unmatched_file2_samples": unmatched_right_keys_seen,
        "file1_repeated_keys": l_repeated,
        "file2_repeated_keys": r_repeated,
        "file2_repeated_matching_keys": repeated_f2_matching,
        "blocked_by_duplicate_keys": blocked_by_dupes,
        "combined_row_count": int(len(combined_df)),
        "left_col_map": left_col_map,
        "right_col_map": right_col_map,
        "match_status_col": match_status_col,
    }
    return combined_df, meta


def _merge_corrections_conservatively(
    left_corr: dict[str, dict[str, Any]],
    right_corr: dict[str, dict[str, Any]],
    left_col_map: dict[str, str],
    right_col_map: dict[str, str],
    left_key: str,
    right_key: str,
) -> tuple[dict[str, dict[str, Any]], list[str]]:
    """
    Carry over user column role corrections, descriptions, and 'not personal'
    (allow_labels) choices into the combined dataset.
    STRICT PRIVACY RULE: if both files disagree on a shared column's sensitivity
    or allow_labels choice, ALWAYS keep the column masked (more restrictive role,
    allow_labels=False).
    """
    merged: dict[str, dict[str, Any]] = {}
    privacy_notes: list[str] = []

    def _entry_for(c: dict[str, Any]) -> dict[str, Any]:
        return {k: v for k, v in c.items() if k in ("role", "description", "allow_labels") and v is not None}

    for orig_col, corr in left_corr.items():
        if orig_col == left_key or orig_col not in left_col_map:
            continue
        cleaned = _entry_for(corr)
        if cleaned:
            merged[left_col_map[orig_col]] = cleaned

    for orig_col, corr in right_corr.items():
        if orig_col == right_key or orig_col not in right_col_map:
            continue
        cleaned = _entry_for(corr)
        if cleaned:
            merged[right_col_map[orig_col]] = cleaned

    # Shared key column — conservative merge!
    l_kc = _entry_for(left_corr.get(left_key) or {})
    r_kc = _entry_for(right_corr.get(right_key) or {})
    if l_kc or r_kc:
        out_key_col = left_col_map[left_key]
        key_entry: dict[str, Any] = {}
        l_role, r_role = l_kc.get("role"), r_kc.get("role")
        if l_role and r_role:
            if l_role == r_role:
                key_entry["role"] = l_role
            else:
                pick = (
                    l_role
                    if _ROLE_RESTRICTIVENESS.get(l_role, 50) >= _ROLE_RESTRICTIVENESS.get(r_role, 50)
                    else r_role
                )
                key_entry["role"] = pick
                privacy_notes.append(
                    f'Column "{out_key_col}" kept as the more private role ({pick}) because the two files disagreed.'
                )
        elif l_role or r_role:
            key_entry["role"] = l_role or r_role

        # allow_labels ONLY stays True if BOTH files agree / neither restricts it as sensitive!
        l_allow = bool(l_kc.get("allow_labels")) if "allow_labels" in l_kc else None
        r_allow = bool(r_kc.get("allow_labels")) if "allow_labels" in r_kc else None
        final_role = key_entry.get("role")
        if l_allow is True and r_allow is True and final_role not in _SENSITIVE_ROLES:
            key_entry["allow_labels"] = True
        elif (l_allow is True and r_allow is False) or (l_allow is False and r_allow is True):
            key_entry["allow_labels"] = False
            privacy_notes.append(
                f'Column "{out_key_col}" kept masked because one file kept it masked.'
            )
        elif (l_allow is True or r_allow is True) and final_role in _SENSITIVE_ROLES:
            key_entry["allow_labels"] = False
            privacy_notes.append(
                f'Column "{out_key_col}" kept masked because it is classified as {final_role}.'
            )
        elif l_allow is True and r_allow is None:
            # Conservative rule: if the other file did not also allow labels, keep masked
            key_entry["allow_labels"] = False
            privacy_notes.append(
                f'Column "{out_key_col}" kept masked because only one file marked it as not personal.'
            )
        elif r_allow is True and l_allow is None:
            key_entry["allow_labels"] = False
            privacy_notes.append(
                f'Column "{out_key_col}" kept masked because only one file marked it as not personal.'
            )

        desc = l_kc.get("description") or r_kc.get("description")
        if desc:
            key_entry["description"] = desc

        if key_entry:
            merged[out_key_col] = key_entry

    return merged, privacy_notes


def preview_combine(
    left_id: str,
    left_version: int,
    right_id: str,
    right_version: int,
    left_key: str,
    right_key: str,
    mode: CombineMode = "keep_file1",
    dedupe_exact_file2: bool = False,
) -> dict[str, Any]:
    if left_id == right_id and left_version == right_version:
        raise CombineError("Please choose two different files (or different versions) to combine.")

    left_df, left_rec, left_ver, left_excluded = _load_clean_copy(left_id, left_version)
    right_df, right_rec, right_ver, right_excluded = _load_clean_copy(right_id, right_version)

    if left_key not in left_df.columns:
        raise CombineError(f'Column "{left_key}" was not found in File 1.')
    if right_key not in right_df.columns:
        raise CombineError(f'Column "{right_key}" was not found in File 2.')

    left_corr = get_effective_corrections(left_id)
    right_corr = get_effective_corrections(right_id)

    combined_df, meta = _build_combined_dataframe(
        left_df=left_df,
        right_df=right_df,
        left_key=left_key,
        right_key=right_key,
        left_filename=left_rec["original_filename"],
        right_filename=right_rec["original_filename"],
        mode=mode,
        dedupe_exact_file2=dedupe_exact_file2,
    )

    merged_corr, privacy_notes = _merge_corrections_conservatively(
        left_corr=left_corr,
        right_corr=right_corr,
        left_col_map=meta["left_col_map"],
        right_col_map=meta["right_col_map"],
        left_key=left_key,
        right_key=right_key,
    )

    # Totals before & after (strictly numeric measure columns, excluding total rows)
    left_before = _numeric_totals_map(left_df, left_corr)
    right_for_totals = right_df.drop_duplicates() if dedupe_exact_file2 else right_df
    right_before = _numeric_totals_map(right_for_totals, right_corr)
    after_totals = _numeric_totals_map(combined_df, merged_corr)

    totals_comparison: list[dict[str, Any]] = []
    multiplies_totals = False

    for orig_col, before_val in left_before.items():
        out_col = meta["left_col_map"][orig_col]
        after_val = after_totals.get(out_col, 0.0)
        diff = round(after_val - before_val, 4)
        changed_up = after_val > before_val + 1e-6
        if changed_up:
            multiplies_totals = True
        totals_comparison.append(
            {
                "source": "File 1",
                "column": out_col,
                "before_total": before_val,
                "after_total": after_val,
                "difference": diff,
                "increased": changed_up,
            }
        )

    for orig_col, before_val in right_before.items():
        if orig_col == right_key:
            continue
        out_col = meta["right_col_map"][orig_col]
        after_val = after_totals.get(out_col, 0.0)
        diff = round(after_val - before_val, 4)
        changed_up = after_val > before_val + 1e-6
        if changed_up:
            multiplies_totals = True
        totals_comparison.append(
            {
                "source": "File 2",
                "column": out_col,
                "before_total": before_val,
                "after_total": after_val,
                "difference": diff,
                "increased": changed_up,
            }
        )

    requires_mult_confirm = meta["blocked_by_duplicate_keys"] or multiplies_totals

    # 10-row sample preview (JSON-safe)
    preview_rows = [
        [
            None if (v is None or (isinstance(v, float) and math.isnan(v))) else (v if isinstance(v, (int, float, bool, str)) else str(v))
            for v in row
        ]
        for row in combined_df.head(10).itertuples(index=False, name=None)
    ]

    exact_dupes_available = 0
    if not dedupe_exact_file2 and len(right_df) > 0:
        exact_dupes_available = int(right_df.duplicated().sum())

    warnings: list[str] = []
    if meta["blocked_by_duplicate_keys"]:
        sample_rep = ", ".join(
            f'"{x["value"]}" ({x["count"]}×)' for x in (meta["file2_repeated_matching_keys"] or meta["file2_repeated_keys"])[:4]
        )
        warnings.append(
            f"Saving is blocked by default because File 2 repeats matching values ({sample_rep}). "
            "Combining would create extra rows and could multiply your totals."
        )
    if multiplies_totals and not meta["blocked_by_duplicate_keys"]:
        warnings.append(
            "One or more totals increased after combining. Review the before-and-after totals carefully before saving."
        )
    if meta["empty_file1_keys"] > 0 or meta["empty_file2_keys"] > 0:
        warnings.append(
            "Empty values were never matched to each other and are labeled clearly as unmatched."
        )
    if left_excluded > 0 or right_excluded > 0:
        warnings.append(
            f"Skipped detected total rows during combining ({left_excluded} from File 1, {right_excluded} from File 2) so totals are not double-counted."
        )

    return {
        "file1_name": left_rec["original_filename"],
        "file2_name": right_rec["original_filename"],
        "left_key": left_key,
        "right_key": right_key,
        "mode": mode,
        "dedupe_exact_file2": dedupe_exact_file2,
        "exact_dupes_available_file2": exact_dupes_available,
        "excluded_totals_file1": left_excluded,
        "excluded_totals_file2": right_excluded,
        "warnings": warnings,
        "privacy_notes": privacy_notes,
        "carried_over_corrections_count": len(merged_corr),
        "multiplies_totals": multiplies_totals,
        "requires_multiplication_confirm": requires_mult_confirm,
        "totals_comparison": totals_comparison,
        "preview_columns": [str(c) for c in combined_df.columns],
        "preview_rows": preview_rows,
        **{
            k: v
            for k, v in meta.items()
            if k not in ("left_col_map", "right_col_map", "match_status_col")
        },
    }


def _dataframe_to_plain_utf8_csv_bytes(df: pd.DataFrame) -> bytes:
    """Serialize combined DataFrame to plain UTF-8 CSV, preserving leading-zero strings cleanly."""
    buf = io.StringIO()
    out_df = df.copy()
    for col in out_df.columns:
        out_df[col] = out_df[col].map(
            lambda v: ""
            if _is_empty_cell(v)
            else (str(int(v)) if isinstance(v, float) and v.is_integer() else str(v))
        )
    out_df.to_csv(buf, index=False)
    return buf.getvalue().encode("utf-8")


def save_combined_dataset(
    left_id: str,
    left_version: int,
    right_id: str,
    right_version: int,
    left_key: str,
    right_key: str,
    mode: CombineMode = "keep_file1",
    dedupe_exact_file2: bool = False,
    confirmed: bool = False,
    allow_multiply_totals: bool = False,
    output_name: Optional[str] = None,
) -> tuple[dict[str, Any], Any]:
    if not confirmed:
        raise CombineBlockedError(
            "Please review the match summary and tick the confirmation box before saving."
        )
    if left_id == right_id and left_version == right_version:
        raise CombineError("Please choose two different files (or different versions) to combine.")

    left_df, left_rec, left_ver, left_excluded = _load_clean_copy(left_id, left_version)
    right_df, right_rec, right_ver, right_excluded = _load_clean_copy(right_id, right_version)

    if left_key not in left_df.columns:
        raise CombineError(f'Column "{left_key}" was not found in File 1.')
    if right_key not in right_df.columns:
        raise CombineError(f'Column "{right_key}" was not found in File 2.')

    combined_df, meta = _build_combined_dataframe(
        left_df=left_df,
        right_df=right_df,
        left_key=left_key,
        right_key=right_key,
        left_filename=left_rec["original_filename"],
        right_filename=right_rec["original_filename"],
        mode=mode,
        dedupe_exact_file2=dedupe_exact_file2,
    )

    left_corr = get_effective_corrections(left_id)
    right_corr = get_effective_corrections(right_id)
    merged_corr, privacy_notes = _merge_corrections_conservatively(
        left_corr=left_corr,
        right_corr=right_corr,
        left_col_map=meta["left_col_map"],
        right_col_map=meta["right_col_map"],
        left_key=left_key,
        right_key=right_key,
    )

    # Check if totals multiply
    left_before = _numeric_totals_map(left_df, left_corr)
    right_before = _numeric_totals_map(
        right_df.drop_duplicates() if dedupe_exact_file2 else right_df,
        right_corr,
    )
    after_totals = _numeric_totals_map(combined_df, merged_corr)
    multiplies = any(
        after_totals.get(meta["left_col_map"][c], 0.0) > val + 1e-6
        for c, val in left_before.items()
    ) or any(
        after_totals.get(meta["right_col_map"][c], 0.0) > val + 1e-6
        for c, val in right_before.items()
        if c != right_key
    )

    if (meta["blocked_by_duplicate_keys"] or multiplies) and not allow_multiply_totals:
        raise CombineBlockedError(
            "Saving is blocked because repeated keys in File 2 can multiply rows and totals. "
            "Either ignore exact duplicate rows in File 2 or confirm that you want to combine anyway."
        )

    csv_bytes = _dataframe_to_plain_utf8_csv_bytes(combined_df)
    parsed = load_csv_bytes(csv_bytes)

    raw_name = (output_name or "").strip()
    if not raw_name:
        raw_name = f"{Path(left_rec['original_filename']).stem} + {Path(right_rec['original_filename']).stem} (combined).csv"
    elif not raw_name.lower().endswith(".csv"):
        raw_name = f"{raw_name}.csv"
    display_name = re.sub(r'[<>:"/\\|?*\x00-\x1f]+', "_", raw_name).strip()[:160]

    stored_filename = save_original_file(csv_bytes, ".csv")
    dataset_id = uuid.uuid4().hex
    now_iso = datetime.now(timezone.utc).isoformat()

    notes = list(parsed.notes)
    notes.insert(
        0,
        f'Combined from "{left_rec["original_filename"]}" and "{right_rec["original_filename"]}" '
        f'by matching "{left_key}" with "{right_key}". {meta["match_summary"]}.',
    )
    if meta["exact_dupes_removed_file2"] > 0:
        notes.append(f'Ignored {meta["exact_dupes_removed_file2"]} exact duplicate row(s) from File 2.')
    if left_excluded > 0 or right_excluded > 0:
        notes.append(
            f"Skipped detected total rows ({left_excluded} from File 1, {right_excluded} from File 2)."
        )
    notes.extend(privacy_notes)

    record = {
        "id": dataset_id,
        "original_filename": display_name,
        "stored_filename": stored_filename,
        "file_type": "csv",
        "file_size_bytes": len(csv_bytes),
        "sheet_name": None,
        "row_count": parsed.row_count,
        "column_count": parsed.column_count,
        "missing_cell_count": parsed.missing_cell_count,
        "duplicate_row_count": parsed.duplicate_row_count,
        "empty_column_count": parsed.empty_column_count,
        "mixed_column_count": parsed.mixed_column_count,
        "encoding_used": "utf-8",
        "delimiter_used": ",",
        "columns": [col.model_dump() for col in parsed.columns],
        "notes": notes,
        "title_rows": [],
        "header_rows": [1],
        "data_start_row": 2,
        "header_override": False,
        "total_row_count": parsed.total_row_count,
        "uploaded_at": now_iso,
    }
    try:
        db.insert_dataset(record)
        # Persist carried-over user column corrections & privacy choices conservatively
        if merged_corr:
            stats = build_column_stats(combined_df, merged_corr)
            db.upsert_understanding(
                {
                    "dataset_id": dataset_id,
                    "context_hash": None,
                    "summary": None,
                    "domain_guess": None,
                    "overall_confidence": None,
                    "columns": [
                        {
                            "name": s["name"],
                            "detected_type": s["detected_type"],
                            "missing_count": s["missing_count"],
                            "missing_percentage": s["missing_percentage"],
                            "unique_count": s["unique_count"],
                            "ai_role": None,
                            "ai_meaning": None,
                            "is_uncertain": s["heuristic_uncertain"],
                            "uncertainty_reason": s["heuristic_reason"] if s["heuristic_uncertain"] else None,
                            "user_role": (merged_corr.get(s["name"]) or {}).get("role"),
                            "user_description": (merged_corr.get(s["name"]) or {}).get("description"),
                            "effective_role": s["effective_role"],
                            "samples_withheld": s["samples_withheld"],
                            "samples_withheld_reason": s["samples_withheld_reason"],
                        }
                        for s in stats
                    ],
                    "corrections": merged_corr,
                    "model_used": None,
                    "ai_generated": False,
                    "updated_at": now_iso,
                }
            )
    except Exception:
        delete_original_file(stored_filename)
        raise

    return record, parsed
