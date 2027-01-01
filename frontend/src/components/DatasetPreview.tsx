import { useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FileSpreadsheet,
  Info,
  Loader2,
  Rows3,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react';
import { ApiError, fetchRawTopRows, updateDatasetHeaders } from '../lib/api';
import { formatDateTime, formatFileSize, formatNumber } from '../lib/format';
import type {
  CellValue,
  ColumnProfile,
  DatasetDetail,
  RawTopRowsResponse,
} from '../types/dataset';

interface DatasetPreviewProps {
  dataset: DatasetDetail;
  onBack?: () => void;
  backLabel?: string;
  onUploadAnother?: () => void;
  onDatasetUpdated?: (updated: DatasetDetail) => void;
}

function getTypeBadgeStyle(rawType: string): string {
  switch (rawType) {
    case 'integer':
    case 'decimal':
      return 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-500/15 dark:text-blue-300 dark:border-blue-500/30';
    case 'date':
      return 'bg-violet-50 text-violet-700 border-violet-200 dark:bg-violet-500/15 dark:text-violet-300 dark:border-violet-500/30';
    case 'boolean':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30';
    case 'mixed':
      return 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30';
    case 'empty':
      return 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700';
    default:
      return 'bg-slate-50 text-slate-700 border-slate-200 dark:bg-slate-800/80 dark:text-slate-200 dark:border-slate-700';
  }
}

function renderCell(value: CellValue) {
  if (value === null || value === undefined) {
    return (
      <span className="inline-block rounded bg-amber-50 px-1.5 py-0.5 text-[11px] font-medium text-amber-700 dark:bg-amber-500/15 dark:text-amber-300">
        Empty
      </span>
    );
  }
  if (typeof value === 'boolean') {
    return <span>{value ? 'Yes' : 'No'}</span>;
  }
  return <span>{String(value)}</span>;
}

function ColumnHeaderLabel({ column }: { column: ColumnProfile }) {
  const wasRenamed = column.original_name !== column.name;
  return (
    <div className="min-w-0">
      <div className="font-medium text-slate-900 dark:text-white">{column.name}</div>
      {wasRenamed && (
        <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
          {column.original_name
            ? `Original header: "${column.original_name}"`
            : 'Original header was blank'}
        </div>
      )}
    </div>
  );
}

export function DatasetPreview({
  dataset,
  onBack,
  backLabel = 'Back',
  onUploadAnother,
  onDatasetUpdated,
}: DatasetPreviewProps) {
  const [editorOpen, setEditorOpen] = useState(false);
  const [showColumnsTable, setShowColumnsTable] = useState(false);
  const [rawInfo, setRawInfo] = useState<RawTopRowsResponse | null>(null);
  const [selectedHeaderRows, setSelectedHeaderRows] = useState<number[]>([]);
  const [dataStartRow, setDataStartRow] = useState<number>(2);
  const [isLoadingRaw, setIsLoadingRaw] = useState(false);
  const [isSavingHeaders, setIsSavingHeaders] = useState(false);
  const [headerError, setHeaderError] = useState<string | null>(null);
  const [headerNotice, setHeaderNotice] = useState<string | null>(null);

  const totalCells = dataset.row_count * dataset.column_count;
  const missingOverallPct =
    totalCells > 0 ? ((dataset.missing_cell_count / totalCells) * 100).toFixed(1) : '0.0';
  const totalRowSet = new Set(dataset.total_row_indices ?? []);
  const headerRows = dataset.header_rows ?? [];
  const titleRows = dataset.title_rows ?? [];

  const openHeaderEditor = async () => {
    setEditorOpen(true);
    setHeaderError(null);
    setHeaderNotice(null);
    setIsLoadingRaw(true);
    try {
      const info = await fetchRawTopRows(dataset.id);
      setRawInfo(info);
      setSelectedHeaderRows(info.current_header_rows);
      setDataStartRow(info.current_data_start_row);
    } catch (err) {
      setHeaderError(
        err instanceof ApiError ? err.message : 'Could not load raw rows for header editing.'
      );
    } finally {
      setIsLoadingRaw(false);
    }
  };

  const toggleHeaderRow = (rowNum: number) => {
    setSelectedHeaderRows((prev) => {
      const exists = prev.includes(rowNum);
      const next = exists ? prev.filter((r) => r !== rowNum) : [...prev, rowNum].sort((a, b) => a - b);
      if (next.length > 0 && dataStartRow <= Math.max(...next)) {
        setDataStartRow(Math.max(...next) + 1);
      }
      return next;
    });
  };

  const handleSaveHeaders = async () => {
    if (selectedHeaderRows.length === 0) {
      setHeaderError('Please select at least one row as a column header.');
      return;
    }
    setIsSavingHeaders(true);
    setHeaderError(null);
    try {
      const updated = await updateDatasetHeaders(dataset.id, selectedHeaderRows, dataStartRow);
      setEditorOpen(false);
      setHeaderNotice(
        'Header rows updated from the untouched original file. Outdated cached AI results were cleared.'
      );
      onDatasetUpdated?.(updated);
    } catch (err) {
      setHeaderError(
        err instanceof ApiError ? err.message : 'Could not update header rows.'
      );
    } finally {
      setIsSavingHeaders(false);
    }
  };

  return (
    <div className="w-full min-w-0 space-y-6">
      {/* Top action & file summary header */}
      <div className="flex flex-col gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:flex-row sm:items-start sm:justify-between dark:border-slate-800 dark:bg-slate-900">
        <div className="min-w-0 space-y-2">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 transition-colors hover:text-indigo-600 dark:text-slate-400 dark:hover:text-indigo-400"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              {backLabel}
            </button>
          )}
          <div className="flex items-start gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-400">
              <FileSpreadsheet className="h-5.5 w-5.5" />
            </div>
            <div className="min-w-0">
              <h2 className="truncate text-lg font-semibold text-slate-900 dark:text-white">
                {dataset.original_filename}
              </h2>
              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                <span className="font-medium uppercase text-slate-700 dark:text-slate-300">
                  {dataset.file_type}
                </span>
                {dataset.sheet_name && <span>Sheet: {dataset.sheet_name}</span>}
                <span>{formatFileSize(dataset.file_size_bytes)}</span>
                {dataset.encoding_used && <span>Encoding: {dataset.encoding_used}</span>}
                {dataset.delimiter_used && <span>Separator: {dataset.delimiter_used}</span>}
                <span>Uploaded {formatDateTime(dataset.uploaded_at)}</span>
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
              <ShieldCheck className="h-3.5 w-3.5" />
              Original file kept unchanged
            </span>
            {dataset.duckdb_verified && (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                <CheckCircle2 className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
                Counts verified
              </span>
            )}
            {(dataset.total_row_count ?? 0) > 0 && (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">
                <AlertTriangle className="h-3.5 w-3.5" />
                {dataset.total_row_count} possible total{' '}
                {dataset.total_row_count === 1 ? 'row' : 'rows'} flagged
              </span>
            )}
          </div>
        </div>

        {onUploadAnother && (
          <button
            type="button"
            onClick={onUploadAnother}
            className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            <Upload className="h-4 w-4" />
            Upload another file
          </button>
        )}
      </div>

      {/* Detected header structure bar + editor */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-xs text-slate-600 dark:text-slate-300">
            <Rows3 className="mt-0.5 h-4 w-4 shrink-0 text-indigo-600 dark:text-indigo-400" />
            <div className="space-y-0.5">
              <div>
                <strong className="font-semibold text-slate-900 dark:text-white">
                  Header {headerRows.length === 1 ? 'row' : 'rows'}:
                </strong>{' '}
                {headerRows.length > 0 ? headerRows.join(', ') : 'Auto-detected'} ·{' '}
                <strong className="font-semibold text-slate-900 dark:text-white">
                  Data starts:
                </strong>{' '}
                row {dataset.data_start_row ?? 2}
                {dataset.header_override && (
                  <span className="ml-2 rounded-full bg-indigo-50 px-2 py-0.5 text-[10px] font-semibold text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300">
                    Custom
                  </span>
                )}
              </div>
              {titleRows.length > 0 && (
                <div className="text-slate-500 dark:text-slate-400">
                  Detected title above headers: “{titleRows[0]}”
                </div>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={() => (editorOpen ? setEditorOpen(false) : void openHeaderEditor())}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            {editorOpen ? 'Close' : 'Change header rows'}
          </button>
        </div>

        {headerNotice && (
          <div className="mt-3 flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-200">
            <Check className="h-4 w-4 shrink-0" />
            <span>{headerNotice}</span>
          </div>
        )}

        {headerError && (
          <div className="mt-3 flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{headerError}</span>
          </div>
        )}

        {editorOpen && (
          <div className="mt-4 space-y-3 border-t border-slate-200 pt-4 dark:border-slate-800">
            {isLoadingRaw ? (
              <div className="flex items-center gap-2 py-4 text-xs text-slate-500">
                <Loader2 className="h-4 w-4 animate-spin text-indigo-500" />
                Loading top raw rows...
              </div>
            ) : rawInfo ? (
              <>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Check the row(s) that contain column headers (you can pick more than one for
                  multi-row headers). Changing this never modifies your original file.
                </p>
                <div className="data-scroll max-h-64 overflow-auto rounded-xl border border-slate-200 dark:border-slate-800">
                  <table className="w-full text-left text-xs">
                    <thead className="sticky top-0 bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                      <tr>
                        <th className="w-20 px-3 py-2 font-semibold">Header?</th>
                        <th className="w-14 px-2 py-2 font-semibold">Row</th>
                        <th className="px-3 py-2 font-semibold">First cells (preview)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {rawInfo.rows.map((r) => {
                        const checked = selectedHeaderRows.includes(r.row_number);
                        return (
                          <tr
                            key={r.row_number}
                            className={
                              checked
                                ? 'bg-indigo-50/70 dark:bg-indigo-500/10'
                                : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/30'
                            }
                          >
                            <td className="px-3 py-2">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleHeaderRow(r.row_number)}
                                aria-label={`Use row ${r.row_number} as header`}
                                className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                              />
                            </td>
                            <td className="px-2 py-2 font-mono text-slate-500">{r.row_number}</td>
                            <td className="max-w-xl truncate px-3 py-2 text-slate-700 dark:text-slate-200">
                              {r.cells.filter(Boolean).slice(0, 6).join(' | ') || (
                                <span className="italic text-slate-400">(blank row)</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                    First data row:
                    <input
                      type="number"
                      min={selectedHeaderRows.length > 0 ? Math.max(...selectedHeaderRows) + 1 : 2}
                      max={Math.max(2, rawInfo.total_raw_rows)}
                      value={dataStartRow}
                      onChange={(e) => setDataStartRow(Number(e.target.value))}
                      className="w-20 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-900 dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                    />
                  </label>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setEditorOpen(false)}
                      disabled={isSavingHeaders}
                      className="inline-flex items-center gap-1 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200"
                    >
                      <X className="h-3.5 w-3.5" />
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleSaveHeaders()}
                      disabled={isSavingHeaders || selectedHeaderRows.length === 0}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
                    >
                      {isSavingHeaders ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Check className="h-3.5 w-3.5" />
                      )}
                      Save &amp; re-read
                    </button>
                  </div>
                </div>
              </>
            ) : null}
          </div>
        )}
      </div>

      {/* Key numbers */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Total rows</div>
          <div className="mt-1.5 text-2xl font-bold text-slate-900 dark:text-white">
            {formatNumber(dataset.row_count)}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Excluding title &amp; header rows
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Total columns</div>
          <div className="mt-1.5 text-2xl font-bold text-slate-900 dark:text-white">
            {formatNumber(dataset.column_count)}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {dataset.empty_column_count > 0
              ? `${formatNumber(dataset.empty_column_count)} completely empty`
              : 'All columns have values'}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Missing values
          </div>
          <div className="mt-1.5 text-2xl font-bold text-slate-900 dark:text-white">
            {formatNumber(dataset.missing_cell_count)}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {missingOverallPct}% of all cells
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Duplicate rows
          </div>
          <div className="mt-1.5 text-2xl font-bold text-slate-900 dark:text-white">
            {formatNumber(dataset.duplicate_row_count)}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Exact repeated rows found
          </div>
        </div>
      </div>

      {/* Notes */}
      {dataset.notes.length > 0 && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4 dark:border-amber-900/50 dark:bg-amber-950/30">
          <div className="flex items-center gap-2 text-sm font-semibold text-amber-900 dark:text-amber-200">
            <Info className="h-4 w-4 shrink-0" />
            Things we noticed in this file
          </div>
          <ul className="mt-2 space-y-1.5 text-sm text-amber-800 dark:text-amber-200/90">
            {dataset.notes.map((note, idx) => (
              <li key={idx} className="flex items-start gap-2">
                <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" />
                <span>{note}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Column profile table (collapsed by default for simplicity) */}
      <section className="w-full min-w-0 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <button
          type="button"
          onClick={() => setShowColumnsTable((prev) => !prev)}
          className="flex w-full items-center justify-between gap-3 px-5 py-4 text-left transition-colors hover:bg-slate-50/70 dark:hover:bg-slate-800/30"
        >
          <div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-white">
              Columns overview ({formatNumber(dataset.column_count)})
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Detected type and missing values for each column in your file.
            </p>
          </div>
          <span className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 dark:border-slate-700 dark:text-slate-200">
            {showColumnsTable ? (
              <>
                Hide column details
                <ChevronDown className="h-3.5 w-3.5" />
              </>
            ) : (
              <>
                Show column details
                <ChevronRight className="h-3.5 w-3.5" />
              </>
            )}
          </span>
        </button>
        {showColumnsTable && (
        <div className="data-scroll max-w-full overflow-x-auto border-t border-slate-200 dark:border-slate-800">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-500 dark:bg-slate-800/60 dark:text-slate-400">
              <tr>
                <th className="px-5 py-3">Column name</th>
                <th className="px-5 py-3">Detected type</th>
                <th className="px-5 py-3">Missing values</th>
                <th className="px-5 py-3">Notes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {dataset.columns.map((column) => (
                <tr key={column.name} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                  <td className="px-5 py-3 align-top">
                    <ColumnHeaderLabel column={column} />
                  </td>
                  <td className="px-5 py-3 align-top">
                    <span
                      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium ${getTypeBadgeStyle(column.raw_type)}`}
                    >
                      {column.is_mixed_type && <AlertTriangle className="h-3 w-3" />}
                      {column.detected_type}
                    </span>
                  </td>
                  <td className="px-5 py-3 align-top">
                    <div className="flex items-center gap-3">
                      <span className="tabular-nums text-slate-800 dark:text-slate-200">
                        {formatNumber(column.missing_count)}{' '}
                        <span className="text-xs text-slate-500 dark:text-slate-400">
                          ({column.missing_percentage.toFixed(1)}%)
                        </span>
                      </span>
                      <div className="hidden h-1.5 w-20 overflow-hidden rounded-full bg-slate-100 sm:block dark:bg-slate-800">
                        <div
                          className={`h-full rounded-full ${
                            column.missing_percentage === 0
                              ? 'bg-emerald-500'
                              : column.missing_percentage > 50
                                ? 'bg-rose-500'
                                : 'bg-amber-500'
                          }`}
                          style={{ width: `${Math.min(100, column.missing_percentage)}%` }}
                        />
                      </div>
                    </div>
                  </td>
                  <td className="px-5 py-3 align-top text-xs text-slate-500 dark:text-slate-400">
                    {column.type_note ?? (column.missing_count === 0 ? 'Complete' : '—')}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        )}
      </section>

      {/* First 50 rows preview */}
      <section className="w-full min-w-0 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-white">
              Data preview
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              {dataset.row_count === 0
                ? 'This file contains column headers but no data rows yet.'
                : dataset.row_count <= dataset.preview_row_count
                  ? `Showing all ${formatNumber(dataset.row_count)} rows.`
                  : `Showing the first ${formatNumber(dataset.preview_row_count)} of ${formatNumber(dataset.row_count)} rows.`}
            </p>
          </div>
          {dataset.column_count > 6 && (
            <span className="text-xs text-slate-400 dark:text-slate-500">
              Scroll sideways inside this table to see all columns
            </span>
          )}
        </div>

        {dataset.preview_rows.length === 0 ? (
          <div className="px-5 py-10 text-center text-sm text-slate-500 dark:text-slate-400">
            No data rows to display.
          </div>
        ) : (
          <div className="data-scroll max-h-[520px] max-w-full overflow-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead className="sticky top-0 z-10 bg-slate-100 text-slate-600 shadow-xs dark:bg-slate-800 dark:text-slate-300">
                <tr>
                  <th className="sticky left-0 z-20 border-b border-r border-slate-200 bg-slate-100 px-3 py-2.5 text-center font-semibold text-slate-400 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-500">
                    #
                  </th>
                  {dataset.columns.map((column) => (
                    <th
                      key={column.name}
                      className="whitespace-nowrap border-b border-slate-200 px-3.5 py-2.5 font-semibold dark:border-slate-700"
                    >
                      {column.name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {dataset.preview_rows.map((row, rowIdx) => {
                  const isTotalRow = totalRowSet.has(rowIdx);
                  return (
                    <tr
                      key={rowIdx}
                      className={
                        isTotalRow
                          ? 'bg-amber-50/70 dark:bg-amber-950/30'
                          : 'hover:bg-indigo-50/40 dark:hover:bg-indigo-500/5'
                      }
                    >
                      <td className="sticky left-0 border-r border-slate-100 bg-slate-50/90 px-3 py-2 text-center font-medium tabular-nums text-slate-400 dark:border-slate-800 dark:bg-slate-900/95 dark:text-slate-500">
                        <div className="flex flex-col items-center gap-0.5">
                          <span>{rowIdx + 1}</span>
                          {isTotalRow && (
                            <span className="rounded bg-amber-200/80 px-1 text-[9px] font-semibold text-amber-900 dark:bg-amber-700/60 dark:text-amber-100">
                              Total?
                            </span>
                          )}
                        </div>
                      </td>
                      {dataset.columns.map((column, colIdx) => (
                        <td
                          key={`${rowIdx}-${column.name}`}
                          className="max-w-[260px] truncate whitespace-nowrap px-3.5 py-2 text-slate-700 dark:text-slate-200"
                          title={
                            row[colIdx] === null || row[colIdx] === undefined
                              ? 'Empty'
                              : String(row[colIdx])
                          }
                        >
                          {renderCell(row[colIdx])}
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
