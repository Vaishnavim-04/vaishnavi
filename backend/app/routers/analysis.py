from datetime import datetime, timezone
import json
from pathlib import Path
from typing import Any, Literal, Optional
import uuid

from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import Response, StreamingResponse
from pydantic import BaseModel, Field

from app import db
from app.agents.cleaning_graph import run_cleaning_graph
from app.agents.llm import GeminiUnavailableError
from app.agents.understanding_graph import run_understanding_graph
from app.services.cleaner import detect_cleaning_issues, run_actions_on_copy
from app.services.dataset_state import (
    compute_basic_metrics,
    compute_context_hash,
    get_effective_corrections,
    load_current_dataframe,
    save_new_cleaned_snapshot,
)
from app.services.exporter import (
    export_dataframe_to_csv_bytes,
    export_dataframe_to_xlsx_bytes,
)
from app.services.profiler import VALID_ROLES, build_column_stats
from app.services.storage import delete_cleaned_file

router = APIRouter(prefix="/api/datasets", tags=["analysis"])


class ColumnCorrectionInput(BaseModel):
    column_name: str
    role: Optional[str] = None
    description: Optional[str] = None
    allow_labels: Optional[bool] = None


class CorrectionsUpdateRequest(BaseModel):
    corrections: list[ColumnCorrectionInput]


class SelectedActionInput(BaseModel):
    issue_id: str
    action_type: str
    approved_pair_ids: list[str] = Field(default_factory=list)


class CleaningActionsRequest(BaseModel):
    actions: list[SelectedActionInput]


def _sse_event(event_type: str, data: dict[str, Any]) -> str:
    return f"event: {event_type}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"


def _build_understanding_response(dataset_id: str) -> dict[str, Any]:
    try:
        df, record, version_number = load_current_dataframe(dataset_id)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc

    corrections = get_effective_corrections(dataset_id)
    stats_list = build_column_stats(df, corrections)
    saved = db.get_understanding(dataset_id)
    expected_hash = compute_context_hash(dataset_id, version_number, corrections, extra="understanding_v2")

    withheld_cols = [s["name"] for s in stats_list if s["samples_withheld"]]
    has_fresh_ai = bool(saved and saved.get("ai_generated") and saved.get("context_hash") == expected_hash)

    # Merge saved AI explanations (if any) with live Pandas stats & user corrections
    saved_cols_map = {c["name"]: c for c in (saved.get("columns", []) if saved else [])}
    merged_columns = []
    for s in stats_list:
        col_name = s["name"]
        saved_col = saved_cols_map.get(col_name) or {}
        user_corr = corrections.get(col_name) or {}
        user_role = user_corr.get("role")
        user_desc = user_corr.get("description")
        ai_role = saved_col.get("ai_role") if (saved and saved.get("ai_generated")) else None
        if s.get("raw_type") in ("integer", "decimal") and ai_role == "free_text":
            ai_role = "measure"
        effective_role = user_role if user_role in VALID_ROLES else (ai_role or s["heuristic_role"])
        is_uncertain = (
            False
            if (user_role or user_desc)
            else (saved_col.get("is_uncertain", s["heuristic_uncertain"]) if saved_col else s["heuristic_uncertain"])
        )
        uncertainty_reason = (
            None
            if not is_uncertain
            else (
                saved_col.get("uncertainty_reason", s["heuristic_reason"])
                if saved_col
                else s["heuristic_reason"]
            )
        )
        merged_columns.append(
            {
                "name": col_name,
                "detected_type": s["detected_type"],
                "missing_count": s["missing_count"],
                "missing_percentage": s["missing_percentage"],
                "unique_count": s["unique_count"],
                "ai_role": ai_role,
                "ai_meaning": saved_col.get("ai_meaning") if (saved and saved.get("ai_generated")) else None,
                "heuristic_role": s["heuristic_role"],
                "is_uncertain": is_uncertain,
                "uncertainty_reason": uncertainty_reason,
                "user_role": user_role,
                "user_description": user_desc,
                "allow_labels": bool(user_corr.get("allow_labels")),
                "is_name_flagged": bool(s.get("is_name_flagged")),
                "effective_role": effective_role,
                "samples_withheld": s["samples_withheld"],
                "samples_withheld_reason": s["samples_withheld_reason"],
            }
        )

    return {
        "dataset_id": dataset_id,
        "original_filename": record["original_filename"],
        "version_number": version_number,
        "valid_roles": list(VALID_ROLES),
        "ai_generated": bool(saved and saved.get("ai_generated")),
        "is_stale": bool(saved and saved.get("ai_generated") and not has_fresh_ai),
        "from_cache": has_fresh_ai,
        "summary": saved.get("summary") if (saved and saved.get("ai_generated")) else None,
        "domain_guess": saved.get("domain_guess") if (saved and saved.get("ai_generated")) else None,
        "overall_confidence": saved.get("overall_confidence") if (saved and saved.get("ai_generated")) else None,
        "model_used": saved.get("model_used") if saved else None,
        "updated_at": saved.get("updated_at") if saved else None,
        "columns": merged_columns,
        "privacy_report": {
            "samples_withheld_count": len(withheld_cols),
            "samples_withheld_columns": withheld_cols,
            "total_columns": len(stats_list),
        },
    }


def _build_cleaning_state_response(dataset_id: str) -> dict[str, Any]:
    try:
        df, record, version_number = load_current_dataframe(dataset_id)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc

    corrections = get_effective_corrections(dataset_id)
    issues, _ = detect_cleaning_issues(df, corrections)
    versions = db.list_cleaning_versions(dataset_id)
    logs = db.list_cleaning_logs(dataset_id)
    metrics = compute_basic_metrics(df)

    expected_hash = compute_context_hash(dataset_id, version_number, corrections, extra="cleaning_v1")
    cached = db.get_cleaning_ai_cache(dataset_id)
    ai_explanations = None
    is_stale = False
    if cached:
        if cached["context_hash"] == expected_hash:
            ai_explanations = {
                "overview": cached["explanations"].get("overview"),
                "by_issue_id": cached["explanations"].get("by_issue_id", {}),
                "model_used": cached["model_used"],
                "updated_at": cached["updated_at"],
                "from_cache": True,
            }
        else:
            is_stale = True

    return {
        "dataset_id": dataset_id,
        "original_filename": record["original_filename"],
        "version_number": version_number,
        "can_undo": version_number > 0,
        "metrics": metrics,
        "issues": issues,
        "ai_explanations": ai_explanations,
        "ai_is_stale": is_stale,
        "versions": versions,
        "logs": logs,
        "active_role_corrections": {
            col: corr["role"]
            for col, corr in corrections.items()
            if corr.get("role") in VALID_ROLES
        },
    }


@router.get("/{dataset_id}/suggested-questions")
def get_suggested_questions(dataset_id: str) -> dict[str, list[str]]:
    """Generate dynamic, domain-agnostic starter questions strictly from actual column names & roles."""
    try:
        df, _record, _ver = load_current_dataframe(dataset_id)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc

    corrections = get_effective_corrections(dataset_id)
    stats = build_column_stats(df, corrections)
    from app.services.profiler import detect_wide_column_groups

    wide_info = detect_wide_column_groups(stats)
    total_cols = set(wide_info["total_columns"])
    non_sum = {item["column"] for item in wide_info["non_summable_columns"]}

    measures = [
        s["name"]
        for s in stats
        if s["effective_role"] == "measure" and s["name"] not in non_sum and s["name"] not in total_cols
    ]
    categories = [
        s["name"]
        for s in stats
        if s["effective_role"] == "category" or (s["effective_role"] == "text" and s["unique_count"] <= 30)
    ]
    dates = [s["name"] for s in stats if s["effective_role"] == "date"]

    suggestions = ["What is this dataset about?"]
    if wide_info["wide_groups"]:
        grp = wide_info["wide_groups"][0]["group_prefix"]
        suggestions.append(f"Compare the {grp} columns ranked from highest to lowest")
    if measures and categories:
        suggestions.append(f"Show total {measures[0]} by {categories[0]} ranked highest to lowest")
        suggestions.append(f"What are the top 5 {categories[0]} values by {measures[0]}?")
    elif measures:
        suggestions.append(f"What are the total, average, minimum, and maximum of {measures[0]}?")
    if dates and measures:
        suggestions.append(f"Show the trend of {measures[0]} over time using {dates[0]}")
    elif categories:
        suggestions.append(f"How many rows are there for each {categories[0]}?")

    return {"questions": suggestions[:5]}


@router.get("/{dataset_id}/understanding")
def get_understanding_state(dataset_id: str) -> dict[str, Any]:
    return _build_understanding_response(dataset_id)


@router.post("/{dataset_id}/understanding/run")
def run_understanding_sse(
    dataset_id: str,
    force: bool = Query(default=False),
) -> StreamingResponse:
    try:
        df, record, version_number = load_current_dataframe(dataset_id)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc

    corrections = get_effective_corrections(dataset_id)
    expected_hash = compute_context_hash(dataset_id, version_number, corrections, extra="understanding_v2")
    saved = db.get_understanding(dataset_id)

    def stream():
        # Reuse saved AI result until data or corrections change (unless user clicks Re-run)
        if not force and saved and saved.get("ai_generated") and saved.get("context_hash") == expected_hash:
            yield _sse_event(
                "progress",
                {
                    "step": "cache",
                    "label": "Reusing saved AI understanding (data and corrections unchanged)",
                    "status": "done",
                },
            )
            payload = _build_understanding_response(dataset_id)
            payload["from_cache"] = True
            yield _sse_event("result", payload)
            return

        # Run LangGraph step-by-step via queue/thread so SSE yields live progress immediately
        import queue
        import threading

        q: queue.Queue[tuple[str, Any]] = queue.Queue()

        def worker() -> None:
            try:
                def emit_live(step: str, label: str, status: str) -> None:
                    q.put(("progress", {"step": step, "label": label, "status": status}))

                run_understanding_graph(
                    dataset_id=dataset_id,
                    filename=record["original_filename"],
                    version_number=version_number,
                    df=df,
                    corrections=corrections,
                    on_progress=emit_live,
                )
                q.put(("done", _build_understanding_response(dataset_id)))
            except GeminiUnavailableError as exc:
                q.put(("error", {"detail": str(exc)}))
            except Exception:
                q.put(
                    (
                        "error",
                        {
                            "detail": "Something unexpected went wrong while running the Understanding agent. Non-AI features still work normally."
                        },
                    )
                )

        thread = threading.Thread(target=worker, daemon=True)
        thread.start()

        while True:
            kind, data = q.get()
            if kind == "progress":
                yield _sse_event("progress", data)
            elif kind == "done":
                data["from_cache"] = False
                yield _sse_event("result", data)
                break
            elif kind == "error":
                yield _sse_event("error", data)
                break

    return StreamingResponse(
        stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@router.put("/{dataset_id}/understanding/corrections")
def save_understanding_corrections(
    dataset_id: str,
    body: CorrectionsUpdateRequest,
) -> dict[str, Any]:
    try:
        df, _record, _version_number = load_current_dataframe(dataset_id)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc

    valid_columns = {str(c) for c in df.columns}
    existing = db.get_understanding(dataset_id)
    corrections: dict[str, dict[str, str]] = dict(existing.get("corrections") or {}) if existing else {}

    for item in body.corrections:
        if item.column_name not in valid_columns:
            continue
        entry: dict[str, str] = {}
        if item.role is not None and item.role.strip():
            role_val = item.role.strip()
            if role_val not in VALID_ROLES:
                raise HTTPException(status_code=400, detail=f"Invalid column role: {role_val}")
            entry["role"] = role_val
        if item.description is not None and item.description.strip():
            entry["description"] = item.description.strip()[:500]
        if item.allow_labels is True:
            entry["allow_labels"] = True
        if entry:
            corrections[item.column_name] = entry
        else:
            corrections.pop(item.column_name, None)

    updated_at = datetime.now(timezone.utc).isoformat()
    db.upsert_understanding(
        {
            "dataset_id": dataset_id,
            "context_hash": existing.get("context_hash") if existing else None,
            "summary": existing.get("summary") if existing else None,
            "domain_guess": existing.get("domain_guess") if existing else None,
            "overall_confidence": existing.get("overall_confidence") if existing else None,
            "columns": existing.get("columns", []) if existing else [],
            "corrections": corrections,
            "model_used": existing.get("model_used") if existing else None,
            "ai_generated": existing.get("ai_generated", False) if existing else False,
            "updated_at": updated_at,
        }
    )
    # Invalidate stale cleaning AI cache so Cleaning Agent reflects new user role corrections immediately
    db.clear_cleaning_ai_cache(dataset_id)
    return _build_understanding_response(dataset_id)


@router.get("/{dataset_id}/cleaning")
def get_cleaning_state(dataset_id: str) -> dict[str, Any]:
    return _build_cleaning_state_response(dataset_id)


@router.post("/{dataset_id}/cleaning/run")
def run_cleaning_sse(
    dataset_id: str,
    force: bool = Query(default=False),
) -> StreamingResponse:
    try:
        df, record, version_number = load_current_dataframe(dataset_id)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc

    corrections = get_effective_corrections(dataset_id)
    expected_hash = compute_context_hash(dataset_id, version_number, corrections, extra="cleaning_v1")
    cached = db.get_cleaning_ai_cache(dataset_id)

    def stream():
        if not force and cached and cached["context_hash"] == expected_hash:
            yield _sse_event(
                "progress",
                {
                    "step": "cache",
                    "label": "Reusing saved cleaning explanations (data and roles unchanged)",
                    "status": "done",
                },
            )
            payload = _build_cleaning_state_response(dataset_id)
            yield _sse_event("result", payload)
            return

        import queue
        import threading

        q: queue.Queue[tuple[str, Any]] = queue.Queue()

        def worker() -> None:
            try:
                def emit_live(step: str, label: str, status: str) -> None:
                    q.put(("progress", {"step": step, "label": label, "status": status}))

                run_cleaning_graph(
                    dataset_id=dataset_id,
                    filename=record["original_filename"],
                    version_number=version_number,
                    df=df,
                    corrections=corrections,
                    on_progress=emit_live,
                )
                q.put(("done", _build_cleaning_state_response(dataset_id)))
            except GeminiUnavailableError as exc:
                q.put(("error", {"detail": str(exc)}))
            except Exception:
                q.put(
                    (
                        "error",
                        {
                            "detail": "Something unexpected went wrong while running the Cleaning agent. Pandas issue scanning and manual fixes still work normally."
                        },
                    )
                )

        thread = threading.Thread(target=worker, daemon=True)
        thread.start()

        while True:
            kind, data = q.get()
            if kind == "progress":
                yield _sse_event("progress", data)
            elif kind == "done":
                yield _sse_event("result", data)
                break
            elif kind == "error":
                yield _sse_event("error", data)
                break

    return StreamingResponse(
        stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@router.post("/{dataset_id}/cleaning/preview")
def preview_cleaning_fixes(
    dataset_id: str,
    body: CleaningActionsRequest,
) -> dict[str, Any]:
    if not body.actions:
        raise HTTPException(status_code=400, detail="Please select at least one fix to preview.")
    try:
        df, _record, version_number = load_current_dataframe(dataset_id)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc

    corrections = get_effective_corrections(dataset_id)
    try:
        _new_df, step_logs, before_metrics, after_metrics, sample_diffs = run_actions_on_copy(
            df,
            [a.model_dump() for a in body.actions],
            corrections,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    return {
        "version_number": version_number,
        "before_metrics": before_metrics,
        "after_metrics": after_metrics,
        "steps": step_logs,
        "sample_diffs": sample_diffs,
    }


@router.post("/{dataset_id}/cleaning/apply")
def apply_cleaning_fixes(
    dataset_id: str,
    body: CleaningActionsRequest,
) -> dict[str, Any]:
    if not body.actions:
        raise HTTPException(status_code=400, detail="Please select at least one fix before applying.")
    try:
        df, _record, current_version = load_current_dataframe(dataset_id)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc

    corrections = get_effective_corrections(dataset_id)
    try:
        new_df, step_logs, _before_metrics, after_metrics, _diffs = run_actions_on_copy(
            df,
            [a.model_dump() for a in body.actions],
            corrections,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    if not step_logs:
        raise HTTPException(
            status_code=400,
            detail="The selected options did not change any rows, so no new copy was created.",
        )

    new_version = current_version + 1
    now_iso = datetime.now(timezone.utc).isoformat()
    stored_filename = save_new_cleaned_snapshot(new_df, dataset_id, new_version)

    db.insert_cleaning_version(
        {
            "id": uuid.uuid4().hex,
            "dataset_id": dataset_id,
            "version_number": new_version,
            "stored_filename": stored_filename,
            "row_count": after_metrics["row_count"],
            "column_count": after_metrics["column_count"],
            "missing_cell_count": after_metrics["missing_cell_count"],
            "duplicate_row_count": after_metrics["duplicate_row_count"],
            "created_at": now_iso,
        }
    )
    db.insert_cleaning_logs(
        [
            {
                "id": uuid.uuid4().hex,
                "dataset_id": dataset_id,
                "from_version": current_version,
                "to_version": new_version,
                "action_id": step["action_id"],
                "action_type": step["action_type"],
                "column_name": step["column_name"],
                "reason": step["reason"],
                "rows_affected": step["rows_affected"],
                "params": step["params"],
                "before_summary": step["before_summary"],
                "after_summary": step["after_summary"],
                "applied_at": now_iso,
            }
            for step in step_logs
        ]
    )
    db.clear_cleaning_ai_cache(dataset_id)
    return _build_cleaning_state_response(dataset_id)


@router.post("/{dataset_id}/cleaning/undo")
def undo_last_cleaning(dataset_id: str) -> dict[str, Any]:
    latest = db.get_latest_cleaning_version(dataset_id)
    if not latest or latest["version_number"] <= 0:
        raise HTTPException(
            status_code=400,
            detail="You are already viewing the original file — there are no changes to undo.",
        )

    removed = db.delete_cleaning_version_and_logs(dataset_id, int(latest["version_number"]))
    if removed:
        delete_cleaned_file(removed.get("stored_filename"))
    db.clear_cleaning_ai_cache(dataset_id)
    return _build_cleaning_state_response(dataset_id)


@router.get("/{dataset_id}/cleaning/download")
def download_cleaned_dataset(
    dataset_id: str,
    format: Literal["csv", "xlsx"] = Query(default="csv"),
) -> Response:
    try:
        df, record, version_number = load_current_dataframe(dataset_id)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc

    stem = Path(record["original_filename"]).stem or "dataset"
    suffix = f"_cleaned_v{version_number}" if version_number > 0 else "_copy"

    if format == "xlsx":
        content = export_dataframe_to_xlsx_bytes(df, sheet_name=record.get("sheet_name") or "Data")
        filename = f"{stem}{suffix}.xlsx"
        media_type = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    else:
        content = export_dataframe_to_csv_bytes(df)
        filename = f"{stem}{suffix}.csv"
        media_type = "text/csv; charset=utf-8"

    return Response(
        content=content,
        media_type=media_type,
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
        },
    )
