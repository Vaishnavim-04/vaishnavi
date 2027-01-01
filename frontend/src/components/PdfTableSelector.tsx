import { useState } from 'react';
import { AlertTriangle, FileText, Loader2, X } from 'lucide-react';
import type { PdfInspectResponse } from '../types/dataset';
import { formatFileSize, formatNumber } from '../lib/format';

interface PdfTableSelectorProps {
  info: PdfInspectResponse;
  isSubmitting: boolean;
  onConfirm: (tableId: string) => void;
  onCancel: () => void;
}

export function PdfTableSelector({
  info,
  isSubmitting,
  onConfirm,
  onCancel,
}: PdfTableSelectorProps) {
  const [keepSeparate, setKeepSeparate] = useState(false);
  const activeList = keepSeparate ? info.separate_tables : info.tables;
  const [selectedId, setSelectedId] = useState<string>(activeList[0]?.table_id ?? '');

  const currentSelection =
    activeList.find((t) => t.table_id === selectedId) ?? activeList[0] ?? null;

  const handleToggleSeparate = (nextSeparate: boolean) => {
    setKeepSeparate(nextSeparate);
    const list = nextSeparate ? info.separate_tables : info.tables;
    setSelectedId(list[0]?.table_id ?? '');
  };

  return (
    <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6 dark:border-slate-800 dark:bg-slate-900">
      <div className="flex items-start justify-between gap-4">
        <div className="flex min-w-0 items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-50 text-rose-600 dark:bg-rose-500/15 dark:text-rose-400">
            <FileText className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <h2 className="truncate text-base font-semibold text-slate-900 dark:text-white">
              Choose a table from your PDF
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              {info.filename} ({formatFileSize(info.file_size_bytes)} · {info.page_count}{' '}
              {info.page_count === 1 ? 'page' : 'pages'}). Your original PDF stays unchanged.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onCancel}
          disabled={isSubmitting}
          className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800"
          aria-label="Cancel PDF table selection"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      {/* Explicit toggle to separate multi-page merged tables */}
      {info.has_merged_tables && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-indigo-200 bg-indigo-50/60 px-4 py-2.5 text-xs dark:border-indigo-800/60 dark:bg-indigo-950/30">
          <span className="text-indigo-900 dark:text-indigo-200">
            A table continuing across pages was detected. You can import it merged or keep each
            page separate.
          </span>
          <div className="inline-flex rounded-lg border border-indigo-200 bg-white p-0.5 dark:border-indigo-700 dark:bg-slate-900">
            <button
              type="button"
              onClick={() => handleToggleSeparate(false)}
              className={`rounded-md px-2.5 py-1 text-xs font-medium ${
                !keepSeparate
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              Show merged
            </button>
            <button
              type="button"
              onClick={() => handleToggleSeparate(true)}
              className={`rounded-md px-2.5 py-1 text-xs font-medium ${
                keepSeparate
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              Keep pages separate
            </button>
          </div>
        </div>
      )}

      {/* Table cards */}
      <div className="space-y-2.5">
        {activeList.map((tbl) => {
          const active = currentSelection?.table_id === tbl.table_id;
          return (
            <label
              key={tbl.table_id}
              className={`block cursor-pointer rounded-xl border p-3.5 transition-colors ${
                active
                  ? 'border-indigo-500 bg-indigo-50/60 dark:border-indigo-400 dark:bg-indigo-500/10'
                  : 'border-slate-200 hover:border-slate-300 dark:border-slate-700'
              }`}
            >
              <div className="flex items-start gap-2.5">
                <input
                  type="radio"
                  name="pdf-table"
                  checked={active}
                  disabled={isSubmitting}
                  onChange={() => setSelectedId(tbl.table_id)}
                  className="mt-0.5 h-4 w-4 text-indigo-600 focus:ring-indigo-500"
                />
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-slate-900 dark:text-white">
                      {tbl.label}
                    </span>
                    {tbl.is_merged && (
                      <span className="rounded-full bg-indigo-100 px-2 py-0.5 text-[10px] font-semibold text-indigo-800 dark:bg-indigo-500/25 dark:text-indigo-200">
                        Merged pages {tbl.merged_pages.join(' & ')}
                      </span>
                    )}
                    <span className="text-xs text-slate-500 dark:text-slate-400">
                      {formatNumber(tbl.row_count)} rows · {formatNumber(tbl.column_count)} columns
                    </span>
                  </div>
                  {tbl.merge_reason && (
                    <p className="text-[11px] text-indigo-700 dark:text-indigo-300">
                      Why merged: {tbl.merge_reason}
                    </p>
                  )}
                  {tbl.warnings.length > 0 && (
                    <div className="space-y-0.5 pt-0.5">
                      {tbl.warnings.map((w, idx) => (
                        <p
                          key={idx}
                          className="flex items-start gap-1.5 text-[11px] text-amber-800 dark:text-amber-300"
                        >
                          <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                          <span>{w}</span>
                        </p>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </label>
          );
        })}
      </div>

      {/* Preview of selected table's headers & first 5 rows */}
      {currentSelection && (
        <div className="space-y-1.5">
          <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
            Header &amp; row check (first {currentSelection.preview_rows.length} rows):
          </div>
          <div className="data-scroll max-w-full overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                <tr>
                  {currentSelection.headers.map((h, i) => (
                    <th key={i} className="whitespace-nowrap px-3 py-2 font-semibold">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {currentSelection.preview_rows.map((r, rIdx) => (
                  <tr key={rIdx}>
                    {currentSelection.headers.map((_, cIdx) => (
                      <td
                        key={cIdx}
                        className="max-w-[200px] truncate whitespace-nowrap px-3 py-1.5 text-slate-700 dark:text-slate-200"
                      >
                        {r[cIdx] || <span className="italic text-slate-400">Empty</span>}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-end gap-3 pt-1">
        <button
          type="button"
          onClick={onCancel}
          disabled={isSubmitting}
          className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={() => currentSelection && onConfirm(currentSelection.table_id)}
          disabled={!currentSelection || isSubmitting}
          className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
        >
          {isSubmitting && <Loader2 className="h-4 w-4 animate-spin" />}
          {isSubmitting ? 'Importing table...' : 'Import selected table'}
        </button>
      </div>
    </div>
  );
}
