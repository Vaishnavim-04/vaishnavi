from typing import Literal, Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from app.schemas import DatasetDetail
from app.services.combiner import (
    CombineBlockedError,
    CombineError,
    preview_combine,
    save_combined_dataset,
    suggest_matching_columns,
)

router = APIRouter(prefix="/api/combine", tags=["combine"])


class SuggestCombineRequest(BaseModel):
    left_dataset_id: str
    left_version_number: int = 0
    right_dataset_id: str
    right_version_number: int = 0


class PreviewCombineRequest(BaseModel):
    left_dataset_id: str
    left_version_number: int = 0
    right_dataset_id: str
    right_version_number: int = 0
    left_key: str
    right_key: str
    mode: Literal["keep_file1", "only_matches", "keep_all"] = "keep_file1"
    dedupe_exact_file2: bool = False


class SaveCombineRequest(PreviewCombineRequest):
    confirmed: bool = False
    allow_multiply_totals: bool = False
    output_name: Optional[str] = None


@router.post("/suggest")
def suggest_combine(body: SuggestCombineRequest) -> dict:
    try:
        return suggest_matching_columns(
            left_id=body.left_dataset_id,
            left_version=body.left_version_number,
            right_id=body.right_dataset_id,
            right_version=body.right_version_number,
        )
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except CombineError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/preview")
def preview_combine_endpoint(body: PreviewCombineRequest) -> dict:
    try:
        return preview_combine(
            left_id=body.left_dataset_id,
            left_version=body.left_version_number,
            right_id=body.right_dataset_id,
            right_version=body.right_version_number,
            left_key=body.left_key,
            right_key=body.right_key,
            mode=body.mode,
            dedupe_exact_file2=body.dedupe_exact_file2,
        )
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except CombineError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/save", response_model=DatasetDetail, status_code=201)
def save_combine_endpoint(body: SaveCombineRequest) -> DatasetDetail:
    try:
        record, parsed = save_combined_dataset(
            left_id=body.left_dataset_id,
            left_version=body.left_version_number,
            right_id=body.right_dataset_id,
            right_version=body.right_version_number,
            left_key=body.left_key,
            right_key=body.right_key,
            mode=body.mode,
            dedupe_exact_file2=body.dedupe_exact_file2,
            confirmed=body.confirmed,
            allow_multiply_totals=body.allow_multiply_totals,
            output_name=body.output_name,
        )
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except (CombineError, CombineBlockedError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    return DatasetDetail(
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
        title_rows=record["title_rows"],
        header_rows=record["header_rows"],
        data_start_row=record["data_start_row"],
        header_override=record["header_override"],
        total_row_count=record["total_row_count"],
        uploaded_at=record["uploaded_at"],
        columns=parsed.columns,
        preview_rows=parsed.preview_rows,
        preview_row_count=len(parsed.preview_rows),
        total_row_indices=parsed.total_row_indices,
        duckdb_verified=parsed.duckdb_verified,
    )
