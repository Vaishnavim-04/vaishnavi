from datetime import datetime, timezone
from typing import Optional
import uuid

from fastapi import APIRouter, File, Form, HTTPException, UploadFile
from pydantic import BaseModel, Field

from app import db
from app.schemas import DatasetDetail, DatasetSummary, ExcelInspectResponse
from app.services.data_loader import (
    DataLoadError,
    get_raw_top_rows,
    inspect_excel_bytes,
    load_csv_bytes,
    load_excel_bytes,
)
from app.services.pdf_loader import (
    get_pdf_raw_top_rows,
    inspect_pdf_bytes,
    load_pdf_bytes,
)
from app.services.file_validation import (
    FileValidationError,
    sanitize_display_filename,
    validate_file_bytes,
    validate_file_extension,
)
from app.services.storage import (
    delete_cleaned_file,
    delete_original_file,
    read_original_file,
    save_original_file,
)

router = APIRouter(prefix="/api/uploads", tags=["uploads"])


class HeaderOverrideRequest(BaseModel):
    header_rows: list[int] = Field(min_length=1, max_length=6)
    data_start_row: Optional[int] = None


def _to_summary(record: dict) -> DatasetSummary:
    return DatasetSummary(
        id=record["id"],
        original_filename=record["original_filename"],
        file_type=record["file_type"],
        file_size_bytes=record["file_size_bytes"],
        sheet_name=record["sheet_name"],
        row_count=record["row_count"],
        column_count=record["column_count"],
        missing_cell_count=record["missing_cell_count"],
        duplicate_row_count=record["duplicate_row_count"],
        empty_column_count=record["empty_column_count"],
        mixed_column_count=record["mixed_column_count"],
        encoding_used=record["encoding_used"],
        delimiter_used=record["delimiter_used"],
        notes=record["notes"],
        title_rows=record.get("title_rows") or [],
        header_rows=record.get("header_rows") or [],
        data_start_row=int(record.get("data_start_row") or 2),
        header_override=bool(record.get("header_override")),
        total_row_count=int(record.get("total_row_count") or 0),
        uploaded_at=record["uploaded_at"],
    )


@router.post("/inspect-excel", response_model=ExcelInspectResponse)
async def inspect_excel(file: UploadFile = File(...)) -> ExcelInspectResponse:
    try:
        filename = sanitize_display_filename(file.filename)
        ext = validate_file_extension(filename)
        if ext != ".xlsx":
            raise FileValidationError("Sheet inspection is only available for .xlsx Excel files.")
        content = await file.read()
        validate_file_bytes(content, ext)
        sheets = inspect_excel_bytes(content)
        return ExcelInspectResponse(
            filename=filename,
            file_size_bytes=len(content),
            sheets=sheets,
        )
    except (FileValidationError, DataLoadError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/inspect-pdf")
async def inspect_pdf(file: UploadFile = File(...)) -> dict:
    try:
        filename = sanitize_display_filename(file.filename)
        ext = validate_file_extension(filename)
        if ext != ".pdf":
            raise FileValidationError("PDF table inspection is only available for .pdf files.")
        content = await file.read()
        validate_file_bytes(content, ext)
        info = inspect_pdf_bytes(content)
        return {
            "filename": filename,
            "file_size_bytes": len(content),
            **info,
        }
    except (FileValidationError, DataLoadError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("", response_model=DatasetDetail, status_code=201)
async def upload_dataset(
    file: UploadFile = File(...),
    sheet_name: Optional[str] = Form(default=None),
    table_id: Optional[str] = Form(default=None),
) -> DatasetDetail:
    stored_filename: Optional[str] = None
    try:
        display_name = sanitize_display_filename(file.filename)
        ext = validate_file_extension(display_name)
        content = await file.read()
        validate_file_bytes(content, ext)

        selected_sheet: Optional[str] = None
        if ext == ".csv":
            parsed = load_csv_bytes(content)
            file_type = "csv"
        elif ext == ".pdf":
            parsed, selected_sheet = load_pdf_bytes(content, table_id=(table_id or sheet_name or None))
            file_type = "pdf"
        else:
            parsed, selected_sheet = load_excel_bytes(content, sheet_name=(sheet_name or None))
            file_type = "xlsx"

        # Only persist the untouched original once parsing succeeds
        stored_filename = save_original_file(content, ext)
        dataset_id = uuid.uuid4().hex
        uploaded_at = datetime.now(timezone.utc).isoformat()

        record = {
            "id": dataset_id,
            "original_filename": display_name,
            "stored_filename": stored_filename,
            "file_type": file_type,
            "file_size_bytes": len(content),
            "sheet_name": selected_sheet,
            "row_count": parsed.row_count,
            "column_count": parsed.column_count,
            "missing_cell_count": parsed.missing_cell_count,
            "duplicate_row_count": parsed.duplicate_row_count,
            "empty_column_count": parsed.empty_column_count,
            "mixed_column_count": parsed.mixed_column_count,
            "encoding_used": parsed.encoding_used,
            "delimiter_used": parsed.delimiter_used,
            "columns": [col.model_dump() for col in parsed.columns],
            "notes": parsed.notes,
            "title_rows": parsed.title_rows,
            "header_rows": parsed.header_rows,
            "data_start_row": parsed.data_start_row,
            "header_override": False,
            "total_row_count": parsed.total_row_count,
            "uploaded_at": uploaded_at,
        }
        db.insert_dataset(record)

        return DatasetDetail(
            **_to_summary(record).model_dump(),
            columns=parsed.columns,
            preview_rows=parsed.preview_rows,
            preview_row_count=parsed.preview_row_count,
            total_row_indices=parsed.total_row_indices,
            duckdb_verified=parsed.duckdb_verified,
        )
    except (FileValidationError, DataLoadError) as exc:
        if stored_filename:
            delete_original_file(stored_filename)
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        if stored_filename:
            delete_original_file(stored_filename)
        raise HTTPException(
            status_code=500,
            detail="Something unexpected went wrong while saving your file. Please try again.",
        ) from exc


@router.get("", response_model=list[DatasetSummary])
def list_uploads() -> list[DatasetSummary]:
    records = db.list_datasets()
    return [_to_summary(r) for r in records]


@router.get("/{dataset_id}", response_model=DatasetDetail)
def get_upload_detail(dataset_id: str) -> DatasetDetail:
    record = db.get_dataset(dataset_id)
    if record is None:
        raise HTTPException(status_code=404, detail="That uploaded file could not be found in History.")

    try:
        content = read_original_file(record["stored_filename"])
        hr_override = record.get("header_rows") if record.get("header_override") else None
        ds_override = record.get("data_start_row") if record.get("header_override") else None
        if record["file_type"] == "csv":
            parsed = load_csv_bytes(
                content,
                header_rows_override=hr_override,
                data_start_row_override=ds_override,
            )
        elif record["file_type"] == "pdf":
            parsed, _ = load_pdf_bytes(
                content,
                table_id=record.get("sheet_name"),
                header_rows_override=hr_override,
                data_start_row_override=ds_override,
            )
        else:
            parsed, _ = load_excel_bytes(
                content,
                sheet_name=record["sheet_name"],
                header_rows_override=hr_override,
                data_start_row_override=ds_override,
            )
    except FileNotFoundError as exc:
        raise HTTPException(
            status_code=404,
            detail="The original uploaded file is missing from storage.",
        ) from exc
    except DataLoadError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    return DatasetDetail(
        **_to_summary(record).model_dump(),
        columns=parsed.columns,
        preview_rows=parsed.preview_rows,
        preview_row_count=parsed.preview_row_count,
        total_row_indices=parsed.total_row_indices,
        duckdb_verified=parsed.duckdb_verified,
    )


@router.get("/{dataset_id}/raw-top-rows")
def get_dataset_raw_top_rows(dataset_id: str) -> dict:
    record = db.get_dataset(dataset_id)
    if record is None:
        raise HTTPException(status_code=404, detail="That uploaded file could not be found.")
    try:
        content = read_original_file(record["stored_filename"])
        if record["file_type"] == "pdf":
            info = get_pdf_raw_top_rows(
                content,
                table_id=record.get("sheet_name"),
                limit=12,
            )
        else:
            info = get_raw_top_rows(
                content,
                file_type=record["file_type"],
                sheet_name=record.get("sheet_name"),
                limit=12,
            )
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail="Original file missing from storage.") from exc
    except DataLoadError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    return {
        **info,
        "current_header_rows": record.get("header_rows") or info["detected_header_rows"],
        "current_data_start_row": record.get("data_start_row") or info["detected_data_start_row"],
        "header_override": bool(record.get("header_override")),
    }


@router.put("/{dataset_id}/headers", response_model=DatasetDetail)
def update_dataset_headers(dataset_id: str, body: HeaderOverrideRequest) -> DatasetDetail:
    record = db.get_dataset(dataset_id)
    if record is None:
        raise HTTPException(status_code=404, detail="That uploaded file could not be found.")

    clean_rows = sorted({int(r) for r in body.header_rows if int(r) >= 1})
    if not clean_rows:
        raise HTTPException(status_code=400, detail="Please choose at least one valid header row.")
    data_start = int(body.data_start_row) if body.data_start_row else max(clean_rows) + 1
    if data_start <= max(clean_rows):
        raise HTTPException(
            status_code=400,
            detail="The first data row must come after the last header row.",
        )

    try:
        content = read_original_file(record["stored_filename"])
        if record["file_type"] == "csv":
            parsed = load_csv_bytes(
                content,
                header_rows_override=clean_rows,
                data_start_row_override=data_start,
            )
        elif record["file_type"] == "pdf":
            parsed, _ = load_pdf_bytes(
                content,
                table_id=record.get("sheet_name"),
                header_rows_override=clean_rows,
                data_start_row_override=data_start,
            )
        else:
            parsed, _ = load_excel_bytes(
                content,
                sheet_name=record.get("sheet_name"),
                header_rows_override=clean_rows,
                data_start_row_override=data_start,
            )
    except DataLoadError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    updates = {
        "row_count": parsed.row_count,
        "column_count": parsed.column_count,
        "missing_cell_count": parsed.missing_cell_count,
        "duplicate_row_count": parsed.duplicate_row_count,
        "empty_column_count": parsed.empty_column_count,
        "mixed_column_count": parsed.mixed_column_count,
        "encoding_used": parsed.encoding_used,
        "delimiter_used": parsed.delimiter_used,
        "columns": [col.model_dump() for col in parsed.columns],
        "notes": parsed.notes,
        "title_rows": parsed.title_rows,
        "header_rows": parsed.header_rows,
        "data_start_row": parsed.data_start_row,
        "header_override": True,
        "total_row_count": parsed.total_row_count,
    }
    db.update_dataset_metadata(dataset_id, updates)
    # Clear outdated cached AI results because column names/structure changed!
    db.clear_dataset_ai_caches(dataset_id)

    refreshed = db.get_dataset(dataset_id)
    assert refreshed is not None
    return DatasetDetail(
        **_to_summary(refreshed).model_dump(),
        columns=parsed.columns,
        preview_rows=parsed.preview_rows,
        preview_row_count=parsed.preview_row_count,
        total_row_indices=parsed.total_row_indices,
        duckdb_verified=parsed.duckdb_verified,
    )


@router.delete("/{dataset_id}")
def delete_upload(dataset_id: str) -> dict[str, str]:
    versions = db.list_cleaning_versions(dataset_id)
    deleted = db.delete_dataset(dataset_id)
    if deleted is None:
        raise HTTPException(status_code=404, detail="That uploaded file could not be found.")
    delete_original_file(deleted["stored_filename"])
    for ver in versions:
        delete_cleaned_file(ver.get("stored_filename"))
    return {"status": "deleted", "id": dataset_id}
