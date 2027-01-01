from dataclasses import dataclass
from io import BytesIO
import re
import time
from typing import Any, Optional

import pdfplumber
from pdfminer.pdfdocument import PDFPasswordIncorrect

from app.services.data_loader import (
    DataLoadError,
    ParsedDataset,
    _clean_header_text,
    _classify_scalar,
    _detect_header_structure,
    _build_combined_headers,
    _finalize_dataset,
    _is_cell_blank,
)

PDF_MAX_PAGES = 50
PDF_TIMEOUT_SECONDS = 25.0

_CID_GLYPH_RE = re.compile(r"\(cid:\d+\)")


@dataclass
class RawPdfTable:
    table_id: str  # e.g., "single:p1_t0"
    page_number: int  # 1-based
    table_index: int  # 0-based on page
    bbox: tuple[float, float, float, float]
    page_height: float
    rows: list[list[str]]
    warnings: list[str]


def _clean_pdf_cell(value: Any) -> tuple[str, bool, bool]:
    """
    Clean a PDF table cell text.
    Returns (cleaned_text, had_unreadable_glyph, had_multiline_merge).
    """
    if value is None:
        return "", False, False
    raw = str(value)
    unreadable = ("\ufffd" in raw) or bool(_CID_GLYPH_RE.search(raw))
    multiline = "\n" in raw.strip()
    cleaned = raw.replace("\r", "\n").replace("\n", " ")
    cleaned = _clean_header_text(cleaned)
    return cleaned, unreadable, multiline


def _row_type_signature(row: list[str]) -> list[str]:
    sig: list[str] = []
    for cell in row:
        if not cell.strip():
            sig.append("empty")
        else:
            cat = _classify_scalar(cell)
            sig.append("num" if cat in ("integer", "decimal") else cat)
    return sig


def _signature_match_ratio(sig_a: list[str], sig_b: list[str]) -> float:
    if not sig_a or len(sig_a) != len(sig_b):
        return 0.0
    comparable = 0
    matches = 0
    for a, b in zip(sig_a, sig_b):
        if a == "empty" or b == "empty":
            continue
        comparable += 1
        if a == b:
            matches += 1
    if comparable == 0:
        return 0.0
    return matches / comparable


def _extract_raw_tables(content: bytes) -> tuple[list[RawPdfTable], int, list[str]]:
    """
    Extract raw tables from a text-based PDF with strict page & time limits.
    Raises DataLoadError with plain-language message for encrypted, oversized,
    scanned/image-only, or table-free PDFs.
    """
    t0 = time.perf_counter()
    global_warnings: list[str] = []
    extracted: list[RawPdfTable] = []
    total_text_chars = 0

    try:
        with pdfplumber.open(BytesIO(content)) as pdf:
            page_count = len(pdf.pages)
            if page_count == 0:
                raise DataLoadError("This PDF has no pages.")
            if page_count > PDF_MAX_PAGES:
                raise DataLoadError(
                    f"This PDF has {page_count} pages, which exceeds the {PDF_MAX_PAGES}-page limit. "
                    "Please split the PDF to include only the pages containing your table."
                )

            for p_idx, page in enumerate(pdf.pages):
                if (time.perf_counter() - t0) > PDF_TIMEOUT_SECONDS:
                    raise DataLoadError(
                        f"Reading this PDF took longer than {int(PDF_TIMEOUT_SECONDS)} seconds and was stopped. "
                        "Try uploading a smaller PDF with only the table pages."
                    )

                page_text = page.extract_text() or ""
                total_text_chars += len(page_text.strip())
                page_height = float(page.height or 800.0)

                found_tables = page.find_tables() or []
                for t_idx, tbl in enumerate(found_tables):
                    raw_rows = tbl.extract() or []
                    if not raw_rows:
                        continue

                    max_cols = max((len(r) for r in raw_rows), default=0)
                    if max_cols < 2 or len(raw_rows) < 2:
                        continue

                    unreadable_cells = 0
                    multiline_cells = 0
                    ragged_rows = 0
                    cleaned_rows: list[list[str]] = []

                    for r in raw_rows:
                        if len(r) != max_cols:
                            ragged_rows += 1
                        c_row: list[str] = []
                        for cell in r:
                            txt, bad_glyph, multi = _clean_pdf_cell(cell)
                            if bad_glyph:
                                unreadable_cells += 1
                            if multi:
                                multiline_cells += 1
                            c_row.append(txt)
                        while len(c_row) < max_cols:
                            c_row.append("")
                        if any(c.strip() for c in c_row):
                            cleaned_rows.append(c_row)

                    if len(cleaned_rows) < 2:
                        continue

                    warnings: list[str] = []
                    if unreadable_cells > 0:
                        warnings.append(
                            f"{unreadable_cells} cell(s) contained characters that could not be decoded reliably."
                        )
                    if multiline_cells > 0:
                        warnings.append(
                            f"{multiline_cells} cell(s) spanned multiple lines and were flattened to single lines — please verify headers and values."
                        )
                    if ragged_rows > 0:
                        warnings.append(
                            f"{ragged_rows} row(s) had inconsistent column counts."
                        )

                    extracted.append(
                        RawPdfTable(
                            table_id=f"single:p{p_idx + 1}_t{t_idx}",
                            page_number=p_idx + 1,
                            table_index=t_idx,
                            bbox=tuple(float(x) for x in tbl.bbox),
                            page_height=page_height,
                            rows=cleaned_rows,
                            warnings=warnings,
                        )
                    )
    except PDFPasswordIncorrect as exc:
        raise DataLoadError(
            "This PDF is password-protected. Please remove the password protection and upload it again."
        ) from exc
    except DataLoadError:
        raise
    except Exception as exc:
        msg = str(exc).lower()
        if "password" in msg or "encrypt" in msg:
            raise DataLoadError(
                "This PDF is password-protected. Please remove the password protection and upload it again."
            ) from exc
        raise DataLoadError(
            "This PDF could not be read. Make sure it is a valid, unencrypted PDF file."
        ) from exc

    if total_text_chars < 20:
        raise DataLoadError(
            "This PDF appears to be scanned or image-only (no selectable text was found). "
            "We do not run guesses or OCR on scanned PDFs — please upload a text-based PDF, CSV, or Excel file."
        )

    if not extracted:
        raise DataLoadError(
            "No structured tables were found in this text-based PDF. "
            "Try exporting the data as a CSV or Excel file instead."
        )

    return extracted, page_count, global_warnings


def _can_merge_consecutive_tables(
    prev: RawPdfTable,
    nxt: RawPdfTable,
) -> Optional[str]:
    """
    Strict continuation check: NEVER merge just because column counts match!
    Returns plain-language merge reason string, or None if tables should stay separate.
    """
    if nxt.page_number != prev.page_number + 1:
        return None
    if len(prev.rows[0]) != len(nxt.rows[0]):
        return None

    # Condition 1: Exact repeated header row on the next page
    prev_hdr = [c.strip().lower() for c in prev.rows[0]]
    nxt_hdr = [c.strip().lower() for c in nxt.rows[0]]
    non_empty_hdr = [c for c in prev_hdr if c]
    if non_empty_hdr and prev_hdr == nxt_hdr:
        return f"Repeated header row matched across pages {prev.page_number} and {nxt.page_number}"

    # Condition 2: Bottom-of-page to top-of-next-page continuation WITH matching data-type signature
    prev_near_bottom = prev.bbox[3] >= (prev.page_height * 0.65)
    nxt_near_top = nxt.bbox[1] <= (nxt.page_height * 0.35)
    if prev_near_bottom and nxt_near_top:
        last_sig = _row_type_signature(prev.rows[-1])
        first_sig = _row_type_signature(nxt.rows[0])
        if _signature_match_ratio(last_sig, first_sig) >= 0.75:
            return (
                f"Table reaches bottom of page {prev.page_number} and continues at top of page "
                f"{nxt.page_number} with matching column data pattern"
            )

    return None


def _build_table_summary(
    table_id: str,
    label: str,
    rows: list[list[str]],
    merged_pages: list[int],
    is_merged: bool,
    merge_reason: Optional[str],
    warnings: list[str],
) -> dict[str, Any]:
    max_cols = max((len(r) for r in rows), default=1)
    _, hdr_rows_1, data_start_1 = _detect_header_structure(rows, None)
    headers = _build_combined_headers(rows, hdr_rows_1, max_cols, None)
    headers = [h if h else f"Column {i + 1}" for i, h in enumerate(headers)]
    data_rows = rows[data_start_1 - 1 :]
    return {
        "table_id": table_id,
        "label": label,
        "merged_pages": merged_pages,
        "is_merged": is_merged,
        "merge_reason": merge_reason,
        "row_count": len(data_rows),
        "column_count": max_cols,
        "headers": headers,
        "preview_rows": data_rows[:5],
        "warnings": warnings,
    }


def _group_continuing_tables(raw_tables: list[RawPdfTable]) -> list[tuple[list[RawPdfTable], list[str]]]:
    groups: list[tuple[list[RawPdfTable], list[str]]] = []
    for tbl in raw_tables:
        if groups:
            prev_group, prev_reasons = groups[-1]
            reason = _can_merge_consecutive_tables(prev_group[-1], tbl)
            if reason:
                prev_group.append(tbl)
                prev_reasons.append(reason)
                continue
        groups.append(([tbl], []))
    return groups


def _merge_group_rows(group: list[RawPdfTable]) -> list[list[str]]:
    merged_rows: list[list[str]] = [list(r) for r in group[0].rows]
    first_hdr = [c.strip().lower() for c in group[0].rows[0]]
    for tbl in group[1:]:
        nxt_hdr = [c.strip().lower() for c in tbl.rows[0]]
        start_idx = 1 if (any(first_hdr) and nxt_hdr == first_hdr) else 0
        for r in tbl.rows[start_idx:]:
            merged_rows.append(list(r))
    return merged_rows


def inspect_pdf_bytes(content: bytes) -> dict[str, Any]:
    raw_tables, page_count, global_warnings = _extract_raw_tables(content)
    groups = _group_continuing_tables(raw_tables)

    merged_options: list[dict[str, Any]] = []
    separate_options: list[dict[str, Any]] = []

    for g_idx, (grp, reasons) in enumerate(groups):
        if len(grp) > 1:
            pages = [t.page_number for t in grp]
            page_range = f"p{pages[0]}-{pages[-1]}"
            table_id = f"merged:{page_range}_g{g_idx}"
            combined_rows = _merge_group_rows(grp)
            combined_warnings = list(dict.fromkeys(w for t in grp for w in t.warnings))
            label = f"Merged pages {', '.join(str(p) for p in pages)} (table {g_idx + 1})"
            merged_options.append(
                _build_table_summary(
                    table_id=table_id,
                    label=label,
                    rows=combined_rows,
                    merged_pages=pages,
                    is_merged=True,
                    merge_reason="; ".join(reasons),
                    warnings=combined_warnings,
                )
            )
            # Also expose each page separately so the user can UNMERGE / separate them!
            for t in grp:
                separate_options.append(
                    _build_table_summary(
                        table_id=t.table_id,
                        label=f"Page {t.page_number} only (table {t.table_index + 1})",
                        rows=t.rows,
                        merged_pages=[t.page_number],
                        is_merged=False,
                        merge_reason=None,
                        warnings=t.warnings,
                    )
                )
        else:
            t = grp[0]
            opt = _build_table_summary(
                table_id=t.table_id,
                label=f"Page {t.page_number} (table {t.table_index + 1})",
                rows=t.rows,
                merged_pages=[t.page_number],
                is_merged=False,
                merge_reason=None,
                warnings=t.warnings,
            )
            merged_options.append(opt)
            separate_options.append(opt)

    return {
        "page_count": page_count,
        "has_merged_tables": any(t["is_merged"] for t in merged_options),
        "tables": merged_options,
        "separate_tables": separate_options,
        "warnings": global_warnings,
    }


def _select_pdf_table_rows(
    content: bytes,
    table_id: Optional[str],
) -> tuple[list[list[str]], str, list[str], Optional[str]]:
    raw_tables, _page_count, _global_warnings = _extract_raw_tables(content)
    groups = _group_continuing_tables(raw_tables)

    by_id: dict[str, tuple[list[list[str]], list[str], Optional[str]]] = {}
    default_id: Optional[str] = None

    for g_idx, (grp, reasons) in enumerate(groups):
        if len(grp) > 1:
            pages = [t.page_number for t in grp]
            m_id = f"merged:p{pages[0]}-{pages[-1]}_g{g_idx}"
            if default_id is None:
                default_id = m_id
            m_rows = _merge_group_rows(grp)
            m_warn = list(dict.fromkeys(w for t in grp for w in t.warnings))
            by_id[m_id] = (m_rows, m_warn, f"Merged pages {', '.join(str(p) for p in pages)} ({'; '.join(reasons)}).")
        for t in grp:
            if default_id is None:
                default_id = t.table_id
            by_id[t.table_id] = (t.rows, list(t.warnings), None)

    chosen_id = table_id if (table_id and table_id in by_id) else default_id
    if not chosen_id or chosen_id not in by_id:
        raise DataLoadError("The selected PDF table could not be found.")
    rows, warnings, merge_note = by_id[chosen_id]
    return rows, chosen_id, warnings, merge_note


def load_pdf_bytes(
    content: bytes,
    table_id: Optional[str] = None,
    header_rows_override: Optional[list[int]] = None,
    data_start_row_override: Optional[int] = None,
) -> tuple[ParsedDataset, str]:
    rows, chosen_id, warnings, merge_note = _select_pdf_table_rows(content, table_id)
    notes: list[str] = []
    if merge_note:
        notes.append(merge_note)
    notes.extend(warnings)

    max_cols = max((len(r) for r in rows), default=1)
    title_rows_1, auto_header_rows, auto_data_start = _detect_header_structure(rows, None)

    header_rows = (
        sorted({int(r) for r in header_rows_override if 1 <= int(r) <= len(rows)})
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
        _clean_header_text(" ".join(str(c) for c in rows[r - 1] if not _is_cell_blank(c)))
        for r in title_rows_1
        if r < min(header_rows)
    ]
    title_texts = [t for t in title_texts if t]

    raw_headers = _build_combined_headers(rows, header_rows, max_cols, None)
    raw_data_rows = rows[data_start_row - 1 :]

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
    return parsed, chosen_id


def get_pdf_raw_top_rows(
    content: bytes,
    table_id: Optional[str] = None,
    limit: int = 12,
) -> dict[str, Any]:
    rows, _chosen_id, _warnings, _merge_note = _select_pdf_table_rows(content, table_id)
    auto_titles, auto_headers, auto_data_start = _detect_header_structure(rows, None)
    preview_cap = min(len(rows), limit)
    return {
        "rows": [
            {
                "row_number": idx + 1,
                "cells": [str(c) for c in rows[idx][:12]],
                "total_cells": len(rows[idx]),
            }
            for idx in range(preview_cap)
        ],
        "detected_title_rows": auto_titles,
        "detected_header_rows": auto_headers,
        "detected_data_start_row": auto_data_start,
        "total_raw_rows": len(rows),
    }
