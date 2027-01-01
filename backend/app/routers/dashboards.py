from datetime import datetime, timezone
import json
from typing import Any, Literal, Optional
import uuid

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from app import db
from app.agents.dashboard_graph import (
    apply_followup_patch_with_llm,
    execute_dashboard_spec,
    generate_dashboard_plan,
)
from app.agents.llm import GeminiUnavailableError
from app.services.dataset_state import get_effective_corrections
from app.services.sql_runner import load_dataset_version_dataframe

router = APIRouter(prefix="/api/dashboards", tags=["dashboards"])


class CreateDashboardRequest(BaseModel):
    dataset_id: str
    version_number: int = 0
    prompt: str = Field(
        default="Create a clear overview dashboard with key KPIs and suitable charts for this dataset."
    )
    auto: bool = False


class FollowUpDashboardRequest(BaseModel):
    prompt: str = Field(min_length=1, max_length=800)


class PatchChartManualRequest(BaseModel):
    chart_type: Optional[
        Literal["bar", "horizontal_bar", "line", "area", "pie", "donut", "scatter", "table"]
    ] = None
    size: Optional[Literal["half", "full"]] = None
    top_n: Optional[int] = None
    title: Optional[str] = None


def _render_dashboard_response(
    dashboard_record: dict[str, Any],
    allow_repair: bool = False,
) -> dict[str, Any]:
    raw_df, ds_record, resolved_ver = load_dataset_version_dataframe(
        dashboard_record["dataset_id"],
        int(dashboard_record["version_number"]),
    )
    corrections = get_effective_corrections(dashboard_record["dataset_id"])
    executed = execute_dashboard_spec(
        raw_df=raw_df,
        corrections=corrections,
        spec=dashboard_record["spec"],
        prompt_context=dashboard_record.get("prompt", ""),
        allow_repair=allow_repair,
    )
    return {
        "id": dashboard_record["id"],
        "dataset_id": dashboard_record["dataset_id"],
        "original_filename": ds_record["original_filename"],
        "sheet_name": ds_record.get("sheet_name"),
        "version_number": resolved_ver,
        "title": executed["title"],
        "prompt": dashboard_record.get("prompt", ""),
        "kpis": executed["kpis"],
        "charts": executed["charts"],
        "excluded_total_rows": executed["excluded_total_rows"],
        "analyzed_row_count": executed["analyzed_row_count"],
        "can_undo": len(dashboard_record.get("history") or []) > 0,
        "created_at": dashboard_record["created_at"],
        "updated_at": dashboard_record["updated_at"],
    }


@router.get("")
def list_saved_dashboards() -> list[dict[str, Any]]:
    return db.list_dashboards()


@router.post("", status_code=201)
def create_dashboard(body: CreateDashboardRequest) -> dict[str, Any]:
    try:
        raw_df, ds_record, resolved_ver = load_dataset_version_dataframe(
            body.dataset_id, body.version_number
        )
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc

    corrections = get_effective_corrections(body.dataset_id)
    saved_u = db.get_understanding(body.dataset_id)
    u_summary = (
        saved_u.get("summary")
        if (saved_u and saved_u.get("ai_generated"))
        else None
    )
    effective_prompt = (
        "Create a clear, helpful auto dashboard highlighting the most informative KPIs and comparisons for this table."
        if body.auto or not body.prompt.strip()
        else body.prompt.strip()
    )

    try:
        spec, _model, excluded_count = generate_dashboard_plan(
            filename=ds_record["original_filename"],
            raw_df=raw_df,
            corrections=corrections,
            prompt=effective_prompt,
            title_rows=ds_record.get("title_rows") or [],
            understanding_summary=u_summary,
        )
    except GeminiUnavailableError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc

    now_iso = datetime.now(timezone.utc).isoformat()
    record = {
        "id": uuid.uuid4().hex,
        "dataset_id": body.dataset_id,
        "version_number": resolved_ver,
        "title": spec["title"],
        "prompt": effective_prompt,
        "spec": spec,
        "history": [],
        "excluded_total_rows": excluded_count,
        "created_at": now_iso,
        "updated_at": now_iso,
    }
    db.insert_dashboard(record)
    return _render_dashboard_response(record, allow_repair=True)


@router.get("/{dashboard_id}")
def get_dashboard_detail(dashboard_id: str) -> dict[str, Any]:
    record = db.get_dashboard(dashboard_id)
    if record is None:
        raise HTTPException(status_code=404, detail="That saved dashboard could not be found.")
    try:
        return _render_dashboard_response(record, allow_repair=False)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.post("/{dashboard_id}/followup")
def followup_dashboard(dashboard_id: str, body: FollowUpDashboardRequest) -> dict[str, Any]:
    record = db.get_dashboard(dashboard_id)
    if record is None:
        raise HTTPException(status_code=404, detail="That saved dashboard could not be found.")

    try:
        raw_df, ds_record, _resolved_ver = load_dataset_version_dataframe(
            record["dataset_id"], int(record["version_number"])
        )
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc

    corrections = get_effective_corrections(record["dataset_id"])
    saved_u = db.get_understanding(record["dataset_id"])
    u_summary = (
        saved_u.get("summary")
        if (saved_u and saved_u.get("ai_generated"))
        else None
    )

    prev_spec = json.loads(json.dumps(record["spec"]))
    try:
        new_spec, change_summary, _model = apply_followup_patch_with_llm(
            filename=ds_record["original_filename"],
            raw_df=raw_df,
            corrections=corrections,
            current_spec=record["spec"],
            followup_prompt=body.prompt.strip(),
            title_rows=ds_record.get("title_rows") or [],
            understanding_summary=u_summary,
        )
    except GeminiUnavailableError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc

    history = list(record.get("history") or []) + [prev_spec]
    updated = db.update_dashboard_spec(
        dashboard_id=dashboard_id,
        title=new_spec["title"],
        spec=new_spec,
        history=history,
        excluded_total_rows=int(record.get("excluded_total_rows") or 0),
        updated_at=datetime.now(timezone.utc).isoformat(),
    )
    assert updated is not None
    rendered = _render_dashboard_response(updated, allow_repair=True)
    rendered["change_summary"] = change_summary
    return rendered


@router.patch("/{dashboard_id}/charts/{chart_id}")
def patch_chart_manual(
    dashboard_id: str,
    chart_id: str,
    body: PatchChartManualRequest,
) -> dict[str, Any]:
    record = db.get_dashboard(dashboard_id)
    if record is None:
        raise HTTPException(status_code=404, detail="That saved dashboard could not be found.")

    prev_spec = json.loads(json.dumps(record["spec"]))
    new_spec = json.loads(json.dumps(record["spec"]))
    found = False
    for ch in new_spec.get("charts", []):
        if ch["id"] == chart_id:
            found = True
            if body.chart_type is not None:
                ch["chart_type"] = body.chart_type
            if body.size is not None:
                ch["size"] = body.size
            if body.top_n is not None:
                ch["top_n"] = body.top_n if body.top_n > 0 else None
            if body.title is not None and body.title.strip():
                ch["title"] = body.title.strip()
            break
    if not found:
        raise HTTPException(status_code=404, detail="That chart could not be found.")

    history = list(record.get("history") or []) + [prev_spec]
    updated = db.update_dashboard_spec(
        dashboard_id=dashboard_id,
        title=new_spec["title"],
        spec=new_spec,
        history=history,
        excluded_total_rows=int(record.get("excluded_total_rows") or 0),
        updated_at=datetime.now(timezone.utc).isoformat(),
    )
    assert updated is not None
    return _render_dashboard_response(updated, allow_repair=False)


@router.delete("/{dashboard_id}/charts/{chart_id}")
def remove_chart_manual(dashboard_id: str, chart_id: str) -> dict[str, Any]:
    record = db.get_dashboard(dashboard_id)
    if record is None:
        raise HTTPException(status_code=404, detail="That saved dashboard could not be found.")

    prev_spec = json.loads(json.dumps(record["spec"]))
    new_spec = json.loads(json.dumps(record["spec"]))
    before_len = len(new_spec.get("charts", []))
    new_spec["charts"] = [c for c in new_spec.get("charts", []) if c["id"] != chart_id]
    if len(new_spec["charts"]) == before_len:
        raise HTTPException(status_code=404, detail="That chart could not be found.")

    history = list(record.get("history") or []) + [prev_spec]
    updated = db.update_dashboard_spec(
        dashboard_id=dashboard_id,
        title=new_spec["title"],
        spec=new_spec,
        history=history,
        excluded_total_rows=int(record.get("excluded_total_rows") or 0),
        updated_at=datetime.now(timezone.utc).isoformat(),
    )
    assert updated is not None
    return _render_dashboard_response(updated, allow_repair=False)


@router.post("/{dashboard_id}/undo")
def undo_dashboard_change(dashboard_id: str) -> dict[str, Any]:
    record = db.get_dashboard(dashboard_id)
    if record is None:
        raise HTTPException(status_code=404, detail="That saved dashboard could not be found.")
    history = list(record.get("history") or [])
    if not history:
        raise HTTPException(status_code=400, detail="There are no previous changes to undo.")
    restored_spec = history.pop()
    updated = db.update_dashboard_spec(
        dashboard_id=dashboard_id,
        title=restored_spec.get("title", record["title"]),
        spec=restored_spec,
        history=history,
        excluded_total_rows=int(record.get("excluded_total_rows") or 0),
        updated_at=datetime.now(timezone.utc).isoformat(),
    )
    assert updated is not None
    return _render_dashboard_response(updated, allow_repair=False)


@router.delete("/{dashboard_id}")
def delete_saved_dashboard(dashboard_id: str) -> dict[str, str]:
    deleted = db.delete_dashboard(dashboard_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="That saved dashboard could not be found.")
    return {"status": "deleted", "id": dashboard_id}
