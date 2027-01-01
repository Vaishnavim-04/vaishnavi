from typing import Any, Optional

from pydantic import BaseModel, Field


class ColumnProfile(BaseModel):
    name: str
    original_name: str
    detected_type: str
    raw_type: str
    missing_count: int
    missing_percentage: float
    is_empty_column: bool = False
    is_mixed_type: bool = False
    type_note: Optional[str] = None


class ExcelSheetInfo(BaseModel):
    name: str
    row_count: int
    column_count: int
    is_empty: bool


class ExcelInspectResponse(BaseModel):
    filename: str
    file_size_bytes: int
    sheets: list[ExcelSheetInfo]


class DatasetSummary(BaseModel):
    id: str
    original_filename: str
    file_type: str
    file_size_bytes: int
    sheet_name: Optional[str] = None
    row_count: int
    column_count: int
    missing_cell_count: int
    duplicate_row_count: int
    empty_column_count: int
    mixed_column_count: int
    encoding_used: Optional[str] = None
    delimiter_used: Optional[str] = None
    notes: list[str] = Field(default_factory=list)
    title_rows: list[str] = Field(default_factory=list)
    header_rows: list[int] = Field(default_factory=list)
    data_start_row: int = 2
    header_override: bool = False
    total_row_count: int = 0
    uploaded_at: str


class DatasetDetail(DatasetSummary):
    columns: list[ColumnProfile]
    preview_rows: list[list[Any]]
    preview_row_count: int
    total_row_indices: list[int] = Field(default_factory=list)
    duckdb_verified: bool
