from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Literal, Optional
import uuid

from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import Response
from pydantic import BaseModel, Field

from app import db
from app.agents.dashboard_graph import exclude_total_rows
from app.agents.llm import GeminiUnavailableError
from app.agents.report_graph import run_report_graph
from app.services.dataset_state import get_effective_corrections
from app.services.profiler import build_column_stats, detect_wide_column_groups
from app.services.quality_checker import run_quality_check
from app.services.report_exporter import (
    export_report_to_docx_bytes,
    export_report_to_pdf_bytes,
)
from app.services.sql_runner import load_dataset_version_dataframe

router = APIRouter(prefix="/api/reports", tags=["reports"])


class GenerateReportRequest(BaseModel):
    dataset_id: str
    version_number: int = 0
    dashboard_id: Optional[str] = None
    prompt: str = Field(
        default="Write a clear, factual summary report with key findings, charts, suggested actions, and limitations."
    )


class FindingEditInput(BaseModel):
    statement: str
    source_id: str


class UpdateReportRequest(BaseModel):
    title: Optional[str] = None
    summary: Optional[str] = None
    key_findings: Optional[list[FindingEditInput]] = None
    suggested_actions: Optional[list[str]] = None
    possible_causes: Optional[list[str]] = None
    limitations: Optional[str] = None
    recheck: bool = False


@router.get("")
def list_saved_reports() -> list[dict[str, Any]]:
    return db.list_reports()


@router.post("/generate", status_code=201)
def generate_report(body: GenerateReportRequest) -> dict[str, Any]:
    try:
        raw_df, ds_record, resolved_ver = load_dataset_version_dataframe(
            body.dataset_id, body.version_number
        )
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc

    linked_spec = None
    if body.dashboard_id:
        dash = db.get_dashboard(body.dashboard_id)
        if dash and dash["dataset_id"] == body.dataset_id:
            linked_spec = dash.get("spec")

    corrections = get_effective_corrections(body.dataset_id)
    saved_u = db.get_understanding(body.dataset_id)
    u_summary = (
        saved_u.get("summary")
        if (saved_u and saved_u.get("ai_generated"))
        else None
    )
    cleaning_logs = db.list_cleaning_logs(body.dataset_id)

    try:
        result = run_report_graph(
            filename=ds_record["original_filename"],
            version_number=resolved_ver,
            raw_df=raw_df,
            corrections=corrections,
            prompt=body.prompt.strip() or "Write a clear summary report.",
            title_rows=ds_record.get("title_rows") or [],
            understanding_summary=u_summary,
            cleaning_logs=cleaning_logs,
            linked_dashboard_spec=linked_spec,
        )
    except GeminiUnavailableError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc

    now_iso = datetime.now(timezone.utc).isoformat()
    qr = result["quality_report"]
    record = {
        "id": uuid.uuid4().hex,
        "dataset_id": body.dataset_id,
        "version_number": resolved_ver,
        "dashboard_id": body.dashboard_id,
        "title": result["title"],
        "prompt": body.prompt.strip(),
        "content": result["content"],
        "evidence": result["evidence"],
        "quality_report": qr,
        "excluded_total_rows": result["excluded_total_rows"],
        "verification_status": qr.get("verification_status", "needs_review"),
        "status_outdated": False,
        "quality_checked_at": qr.get("checked_at"),
        "created_at": now_iso,
        "updated_at": now_iso,
    }
    db.insert_report(record)
    saved = db.get_report(record["id"])
    assert saved is not None
    return saved


@router.get("/{report_id}")
def get_saved_report(report_id: str) -> dict[str, Any]:
    record = db.get_report(report_id)
    if record is None:
        raise HTTPException(status_code=404, detail="That saved report could not be found.")
    return record


@router.put("/{report_id}")
def update_saved_report(report_id: str, body: UpdateReportRequest) -> dict[str, Any]:
    record = db.get_report(report_id)
    if record is None:
        raise HTTPException(status_code=404, detail="That saved report could not be found.")

    new_content = dict(record["content"])
    if body.summary is not None:
        new_content["summary"] = body.summary
    if body.key_findings is not None:
        new_content["key_findings"] = [f.model_dump() for f in body.key_findings]
    if body.suggested_actions is not None:
        new_content["suggested_actions"] = body.suggested_actions
    if body.possible_causes is not None:
        new_content["possible_causes"] = body.possible_causes
    if body.limitations is not None:
        new_content["limitations"] = body.limitations

    new_title = (body.title.strip() if (body.title and body.title.strip()) else record["title"])
    now_iso = datetime.now(timezone.utc).isoformat()

    if body.recheck:
        try:
            raw_df, _ds, _ver = load_dataset_version_dataframe(
                record["dataset_id"], int(record["version_number"])
            )
            clean_df, excluded_total_rows = exclude_total_rows(raw_df)
            corrections = get_effective_corrections(record["dataset_id"])
            stats_list = build_column_stats(clean_df, corrections)
            wide_info = detect_wide_column_groups(stats_list)
        except FileNotFoundError:
            excluded_total_rows = int(record.get("excluded_total_rows") or 0)
            wide_info = {"total_columns": [], "wide_groups": []}

        qr = run_quality_check(
            content=new_content,
            evidence_list=record["evidence"],
            total_columns=wide_info["total_columns"],
            wide_groups=wide_info["wide_groups"],
            excluded_total_rows=excluded_total_rows,
            run_llm_audit=True,
        )
        updated = db.update_report(
            report_id=report_id,
            title=new_title,
            content=new_content,
            quality_report=qr,
            verification_status=qr.get("verification_status", "needs_review"),
            status_outdated=False,
            quality_checked_at=qr.get("checked_at"),
            updated_at=now_iso,
        )
    else:
        # STRICT RULE: Editing text without re-checking marks old status as OUTDATED!
        updated = db.update_report(
            report_id=report_id,
            title=new_title,
            content=new_content,
            quality_report=record["quality_report"],
            verification_status=record["verification_status"],
            status_outdated=True,
            quality_checked_at=record.get("quality_checked_at"),
            updated_at=now_iso,
        )

    assert updated is not None
    return updated


@router.post("/{report_id}/recheck")
def recheck_saved_report(report_id: str) -> dict[str, Any]:
    record = db.get_report(report_id)
    if record is None:
        raise HTTPException(status_code=404, detail="That saved report could not be found.")

    try:
        raw_df, _ds, _ver = load_dataset_version_dataframe(
            record["dataset_id"], int(record["version_number"])
        )
        clean_df, excluded_total_rows = exclude_total_rows(raw_df)
        corrections = get_effective_corrections(record["dataset_id"])
        stats_list = build_column_stats(clean_df, corrections)
        wide_info = detect_wide_column_groups(stats_list)
    except FileNotFoundError:
        excluded_total_rows = int(record.get("excluded_total_rows") or 0)
        wide_info = {"total_columns": [], "wide_groups": []}

    qr = run_quality_check(
        content=record["content"],
        evidence_list=record["evidence"],
        total_columns=wide_info["total_columns"],
        wide_groups=wide_info["wide_groups"],
        excluded_total_rows=excluded_total_rows,
        run_llm_audit=True,
    )
    updated = db.update_report(
        report_id=report_id,
        title=record["title"],
        content=record["content"],
        quality_report=qr,
        verification_status=qr.get("verification_status", "needs_review"),
        status_outdated=False,
        quality_checked_at=qr.get("checked_at"),
        updated_at=datetime.now(timezone.utc).isoformat(),
    )
    assert updated is not None
    return updated


@router.delete("/{report_id}")
def delete_saved_report(report_id: str) -> dict[str, str]:
    deleted = db.delete_report(report_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="That saved report could not be found.")
    return {"status": "deleted", "id": report_id}


@router.get("/{report_id}/download")
def download_saved_report(
    report_id: str,
    format: Literal["pdf", "docx"] = Query(default="pdf"),
) -> Response:
    record = db.get_report(report_id)
    if record is None:
        raise HTTPException(status_code=404, detail="That saved report could not be found.")

    safe_stem = "".join(
        ch if (ch.isalnum() or ch in ("-", "_")) else "_"
        for ch in (record.get("title") or "report")
    ).strip("_")[:50] or "report"

    if format == "docx":
        content = export_report_to_docx_bytes(record)
        return Response(
            content=content,
            media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            headers={"Content-Disposition": f'attachment; filename="{safe_stem}.docx"'},
        )

    content = export_report_to_pdf_bytes(record)
    return Response(
        content=content,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{safe_stem}.pdf"'},
    )
