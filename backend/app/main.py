from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app import db
from app.config import CORS_ORIGINS, MAX_UPLOAD_MB
from app.routers.analysis import router as analysis_router
from app.routers.chat import router as chat_router
from app.routers.combine import router as combine_router
from app.routers.dashboards import router as dashboards_router
from app.routers.reports import router as reports_router
from app.routers.uploads import router as uploads_router
from app.services.data_loader import load_csv_bytes, load_excel_bytes
from app.services.pdf_loader import load_pdf_bytes
from app.services.storage import ensure_cleaned_dir, ensure_upload_dir, read_original_file


def _backfill_existing_dataset_headers() -> None:
    """Re-parse existing uploads (without modifying original files) when header metadata is missing."""
    for record in db.list_datasets():
        if record.get("header_rows"):
            continue
        try:
            content = read_original_file(record["stored_filename"])
            if record["file_type"] == "csv":
                parsed = load_csv_bytes(content)
            elif record["file_type"] == "pdf":
                parsed, _ = load_pdf_bytes(content, table_id=record.get("sheet_name"))
            else:
                parsed, _ = load_excel_bytes(content, sheet_name=record.get("sheet_name"))
        except Exception:
            continue

        old_cols = [c.get("name") for c in (record.get("columns") or [])]
        new_cols = [c.name for c in parsed.columns]
        headers_or_rows_changed = (
            old_cols != new_cols or record.get("row_count") != parsed.row_count
        )

        db.update_dataset_metadata(
            record["id"],
            {
                "row_count": parsed.row_count,
                "column_count": parsed.column_count,
                "missing_cell_count": parsed.missing_cell_count,
                "duplicate_row_count": parsed.duplicate_row_count,
                "empty_column_count": parsed.empty_column_count,
                "mixed_column_count": parsed.mixed_column_count,
                "encoding_used": parsed.encoding_used,
                "delimiter_used": parsed.delimiter_used,
                "columns": [c.model_dump() for c in parsed.columns],
                "notes": parsed.notes,
                "title_rows": parsed.title_rows,
                "header_rows": parsed.header_rows,
                "data_start_row": parsed.data_start_row,
                "header_override": False,
                "total_row_count": parsed.total_row_count,
            },
        )
        if headers_or_rows_changed:
            db.clear_dataset_ai_caches(record["id"])


def _invalidate_stale_role_caches_once() -> None:
    """One-time invalidation of cached AI results after role-heuristic fixes; keeps user corrections."""
    marker = "clarity_role_cache_v2"
    if db.get_meta(marker) == "done":
        return
    db.invalidate_all_ai_caches_preserving_corrections()
    db.set_meta(marker, "done")


@asynccontextmanager
async def lifespan(_app: FastAPI):
    ensure_upload_dir()
    ensure_cleaned_dir()
    db.init_db()
    _backfill_existing_dataset_headers()
    _invalidate_stale_role_caches_once()
    yield


app = FastAPI(
    title="AI-Powered Data Analyst API",
    version="0.1.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.exception_handler(Exception)
async def unhandled_exception_handler(_request: Request, _exc: Exception) -> JSONResponse:
    return JSONResponse(
        status_code=500,
        content={"detail": "An unexpected server error occurred. Please try again."},
    )


@app.get("/api/health")
def health_check() -> dict:
    return {
        "status": "ok",
        "phase": 6,
        "max_upload_mb": MAX_UPLOAD_MB,
    }


app.include_router(uploads_router)
app.include_router(analysis_router)
app.include_router(chat_router)
app.include_router(combine_router)
app.include_router(dashboards_router)
app.include_router(reports_router)
