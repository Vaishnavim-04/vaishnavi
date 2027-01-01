import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Loader2,
  Merge,
  ShieldCheck,
} from 'lucide-react';
import {
  ApiError,
  fetchChatDatasets,
  previewCombineFiles,
  saveCombinedFile,
  suggestCombineColumns,
} from '../lib/api';
import { formatNumber } from '../lib/format';
import type {
  ChatDatasetOption,
  CombineMode,
  CombinePreviewResponse,
  CombineSuggestResponse,
  DatasetDetail,
} from '../types/dataset';

interface CombineFilesPanelProps {
  initialLeftDatasetId?: string;
  onCombinedSaved: (dataset: DatasetDetail) => void;
  onCancel: () => void;
}

export function CombineFilesPanel({
  initialLeftDatasetId,
  onCombinedSaved,
  onCancel,
}: CombineFilesPanelProps) {
  const [datasets, setDatasets] = useState<ChatDatasetOption[]>([]);
  const [loading, setLoading] = useState(true);

  const [leftId, setLeftId] = useState('');
  const [leftVer, setLeftVer] = useState(0);
  const [rightId, setRightId] = useState('');
  const [rightVer, setRightVer] = useState(0);

  const [suggestInfo, setSuggestInfo] = useState<CombineSuggestResponse | null>(null);
  const [loadingSuggest, setLoadingSuggest] = useState(false);

  const [leftKey, setLeftKey] = useState('');
  const [rightKey, setRightKey] = useState('');
  const [mode, setMode] = useState<CombineMode>('keep_file1');
  const [dedupeExactFile2, setDedupeExactFile2] = useState(false);
  const [outputName, setOutputName] = useState('');

  const [preview, setPreview] = useState<CombinePreviewResponse | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [allowMultiplyTotals, setAllowMultiplyTotals] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    setLoading(true);
    fetchChatDatasets()
      .then((list) => {
        setDatasets(list);
        if (list.length >= 2) {
          const first =
            list.find((d) => d.id === initialLeftDatasetId) ?? list[0];
          const second = list.find((d) => d.id !== first.id) ?? list[1];
          setLeftId(first.id);
          setLeftVer(first.versions[first.versions.length - 1]?.version_number ?? 0);
          setRightId(second.id);
          setRightVer(second.versions[second.versions.length - 1]?.version_number ?? 0);
        }
      })
      .catch((err) =>
        setErrorMessage(err instanceof ApiError ? err.message : 'Could not load uploaded files.')
      )
      .finally(() => setLoading(false));
  }, [initialLeftDatasetId]);

  const loadSuggestions = useCallback(async (lId: string, lV: number, rId: string, rV: number) => {
    if (!lId || !rId || (lId === rId && lV === rV)) {
      setSuggestInfo(null);
      return;
    }
    setLoadingSuggest(true);
    setErrorMessage(null);
    setPreview(null);
    setConfirmed(false);
    setAllowMultiplyTotals(false);
    setDedupeExactFile2(false);
    try {
      const info = await suggestCombineColumns({
        left_dataset_id: lId,
        left_version_number: lV,
        right_dataset_id: rId,
        right_version_number: rV,
      });
      setSuggestInfo(info);
      setLeftKey(info.recommended_left_col ?? '');
      setRightKey(info.recommended_right_col ?? '');
    } catch (err) {
      setErrorMessage(
        err instanceof ApiError ? err.message : 'Could not inspect those files for matching columns.'
      );
      setSuggestInfo(null);
    } finally {
      setLoadingSuggest(false);
    }
  }, []);

  useEffect(() => {
    if (leftId && rightId && !(leftId === rightId && leftVer === rightVer)) {
      void loadSuggestions(leftId, leftVer, rightId, rightVer);
    }
  }, [leftId, leftVer, rightId, rightVer, loadSuggestions]);

  const runPreview = async (overrideDedupe?: boolean) => {
    if (!leftId || !rightId || !leftKey || !rightKey) return;
    const dedupeVal = overrideDedupe !== undefined ? overrideDedupe : dedupeExactFile2;
    setLoadingPreview(true);
    setErrorMessage(null);
    setConfirmed(false);
    setAllowMultiplyTotals(false);
    try {
      const res = await previewCombineFiles({
        left_dataset_id: leftId,
        left_version_number: leftVer,
        right_dataset_id: rightId,
        right_version_number: rightVer,
        left_key: leftKey,
        right_key: rightKey,
        mode,
        dedupe_exact_file2: dedupeVal,
      });
      setPreview(res);
    } catch (err) {
      setErrorMessage(err instanceof ApiError ? err.message : 'Could not check how these files match.');
    } finally {
      setLoadingPreview(false);
    }
  };

  const handleSave = async () => {
    if (!preview || !confirmed) return;
    if (preview.requires_multiplication_confirm && !allowMultiplyTotals) return;
    setSaving(true);
    setErrorMessage(null);
    try {
      const created = await saveCombinedFile({
        left_dataset_id: leftId,
        left_version_number: leftVer,
        right_dataset_id: rightId,
        right_version_number: rightVer,
        left_key: leftKey,
        right_key: rightKey,
        mode,
        dedupe_exact_file2: dedupeExactFile2,
        confirmed: true,
        allow_multiply_totals: allowMultiplyTotals,
        output_name: outputName.trim() || undefined,
      });
      onCombinedSaved(created);
    } catch (err) {
      setErrorMessage(err instanceof ApiError ? err.message : 'Could not save the combined file.');
    } finally {
      setSaving(false);
    }
  };

  const leftDs = datasets.find((d) => d.id === leftId) ?? null;
  const rightDs = datasets.find((d) => d.id === rightId) ?? null;

  const canSave =
    Boolean(preview) &&
    confirmed &&
    (!preview!.requires_multiplication_confirm || allowMultiplyTotals) &&
    !saving;

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center rounded-2xl border border-slate-200 bg-white py-16 text-slate-500 dark:border-slate-800 dark:bg-slate-900">
        <Loader2 className="h-6 w-6 animate-spin text-indigo-500" />
        <p className="mt-3 text-sm">Loading your uploaded files...</p>
      </div>
    );
  }

  return (
    <div className="w-full min-w-0 space-y-5">
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <button
          type="button"
          onClick={onCancel}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-indigo-600 dark:text-slate-400 dark:hover:text-indigo-400"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back
        </button>
        <div className="mt-2 flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-400">
            <Merge className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
              Combine two files
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Your original files are never changed. Everything runs locally on your computer — no
              data is sent to the AI during combining.
            </p>
          </div>
        </div>
      </div>

      {datasets.length < 2 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center text-sm text-slate-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400">
          Upload at least two files first so you can combine them here.
        </div>
      ) : (
        <>
          {/* Step 1: Choose files and matching columns */}
          <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <div className="text-sm font-semibold text-slate-900 dark:text-white">
              1. Choose the two files and the column that links them
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2 rounded-xl border border-slate-100 bg-slate-50/60 p-3.5 dark:border-slate-800 dark:bg-slate-800/30">
                <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                  File 1 (main file)
                </div>
                <select
                  value={leftId}
                  onChange={(e) => {
                    const id = e.target.value;
                    setLeftId(id);
                    const found = datasets.find((d) => d.id === id);
                    setLeftVer(found?.versions[found.versions.length - 1]?.version_number ?? 0);
                    setPreview(null);
                  }}
                  className="block w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-600 dark:bg-slate-800 dark:text-white"
                >
                  {datasets.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.original_filename}
                      {d.sheet_name ? ` (${d.sheet_name})` : ''}
                    </option>
                  ))}
                </select>
                {(leftDs?.versions.length ?? 0) > 1 && (
                  <select
                    value={leftVer}
                    onChange={(e) => {
                      setLeftVer(Number(e.target.value));
                      setPreview(null);
                    }}
                    className="block w-full rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 dark:border-slate-600 dark:bg-slate-800 dark:text-white"
                  >
                    {(leftDs?.versions ?? []).map((v) => (
                      <option key={v.version_number} value={v.version_number}>
                        {v.label} · {formatNumber(v.row_count)} rows
                      </option>
                    ))}
                  </select>
                )}
              </div>

              <div className="space-y-2 rounded-xl border border-slate-100 bg-slate-50/60 p-3.5 dark:border-slate-800 dark:bg-slate-800/30">
                <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                  File 2 (add matching details from)
                </div>
                <select
                  value={rightId}
                  onChange={(e) => {
                    const id = e.target.value;
                    setRightId(id);
                    const found = datasets.find((d) => d.id === id);
                    setRightVer(found?.versions[found.versions.length - 1]?.version_number ?? 0);
                    setPreview(null);
                  }}
                  className="block w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-600 dark:bg-slate-800 dark:text-white"
                >
                  {datasets.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.original_filename}
                      {d.sheet_name ? ` (${d.sheet_name})` : ''}
                    </option>
                  ))}
                </select>
                {(rightDs?.versions.length ?? 0) > 1 && (
                  <select
                    value={rightVer}
                    onChange={(e) => {
                      setRightVer(Number(e.target.value));
                      setPreview(null);
                    }}
                    className="block w-full rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 dark:border-slate-600 dark:bg-slate-800 dark:text-white"
                  >
                    {(rightDs?.versions ?? []).map((v) => (
                      <option key={v.version_number} value={v.version_number}>
                        {v.label} · {formatNumber(v.row_count)} rows
                      </option>
                    ))}
                  </select>
                )}
              </div>
            </div>

            {leftId === rightId && leftVer === rightVer && (
              <div className="text-xs text-amber-700 dark:text-amber-300">
                Please choose two different files (or different versions) to combine.
              </div>
            )}

            {loadingSuggest ? (
              <div className="flex items-center gap-2 py-2 text-xs text-slate-500">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-500" />
                Looking for matching columns...
              </div>
            ) : suggestInfo ? (
              <div className="space-y-4 border-t border-slate-100 pt-4 dark:border-slate-800">
                {suggestInfo.suggestions.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs text-slate-500 dark:text-slate-400">Suggested:</span>
                    {suggestInfo.suggestions.slice(0, 3).map((s, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => {
                          setLeftKey(s.left_col);
                          setRightKey(s.right_col);
                          setPreview(null);
                        }}
                        className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                          leftKey === s.left_col && rightKey === s.right_col
                            ? 'border-indigo-400 bg-indigo-50 text-indigo-700 dark:border-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-200'
                            : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                        }`}
                      >
                        {s.left_col} ↔ {s.right_col} ({s.overlap_count} shared)
                      </button>
                    ))}
                  </div>
                )}

                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="text-xs font-medium text-slate-600 dark:text-slate-300">
                    Matching column in File 1
                    <select
                      value={leftKey}
                      onChange={(e) => {
                        setLeftKey(e.target.value);
                        setPreview(null);
                      }}
                      className="mt-1 block w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-600 dark:bg-slate-800 dark:text-white"
                    >
                      {suggestInfo.file1.columns.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="text-xs font-medium text-slate-600 dark:text-slate-300">
                    Matching column in File 2
                    <select
                      value={rightKey}
                      onChange={(e) => {
                        setRightKey(e.target.value);
                        setPreview(null);
                      }}
                      className="mt-1 block w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-600 dark:bg-slate-800 dark:text-white"
                    >
                      {suggestInfo.file2.columns.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="text-xs font-medium text-slate-600 dark:text-slate-300">
                    Which rows to keep
                    <select
                      value={mode}
                      onChange={(e) => {
                        setMode(e.target.value as CombineMode);
                        setPreview(null);
                      }}
                      className="mt-1 block w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-600 dark:bg-slate-800 dark:text-white"
                    >
                      <option value="keep_file1">
                        Keep all rows from File 1 and add matching details from File 2 (default)
                      </option>
                      <option value="only_matches">Keep only rows that match in both files</option>
                      <option value="keep_all">Keep all rows from both files</option>
                    </select>
                  </label>
                  <label className="text-xs font-medium text-slate-600 dark:text-slate-300">
                    Name for combined file (optional)
                    <input
                      type="text"
                      value={outputName}
                      onChange={(e) => setOutputName(e.target.value)}
                      placeholder="Leave blank for automatic name"
                      className="mt-1 block w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 dark:border-slate-600 dark:bg-slate-800 dark:text-white"
                    />
                  </label>
                </div>

                <div className="flex justify-end">
                  <button
                    type="button"
                    disabled={!leftKey || !rightKey || loadingPreview}
                    onClick={() => void runPreview()}
                    className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
                  >
                    {loadingPreview ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <CheckCircle2 className="h-4 w-4" />
                    )}
                    Check match
                  </button>
                </div>
              </div>
            ) : null}
          </div>

          {errorMessage && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{errorMessage}</span>
            </div>
          )}

          {/* Step 2: Review match result, warnings, totals, and confirm */}
          {preview && (
            <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-semibold uppercase tracking-wide text-indigo-600 dark:text-indigo-400">
                    2. Review before saving
                  </div>
                  <h3 className="mt-0.5 text-xl font-bold text-slate-900 dark:text-white">
                    {preview.match_summary}
                  </h3>
                </div>
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
                  <ShieldCheck className="h-3.5 w-3.5" />
                  {formatNumber(preview.combined_row_count)} rows in combined copy
                </span>
              </div>

              {/* Match counts */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="rounded-xl border border-slate-100 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-800/40">
                  <div className="text-xs text-slate-500 dark:text-slate-400">Matched rows</div>
                  <div className="mt-1 text-lg font-bold text-emerald-700 dark:text-emerald-300">
                    {formatNumber(preview.matched_file1_rows)} of {formatNumber(preview.file1_row_count)}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-100 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-800/40">
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    Unmatched in File 1
                  </div>
                  <div className="mt-1 text-lg font-bold text-slate-900 dark:text-white">
                    {formatNumber(preview.unmatched_file1_rows)}
                  </div>
                  {preview.unmatched_file1_samples.length > 0 && (
                    <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                      e.g., {preview.unmatched_file1_samples.slice(0, 5).join(', ')}
                      {preview.unmatched_file1_samples.length > 5 ? '…' : ''}
                    </div>
                  )}
                </div>
                <div className="rounded-xl border border-slate-100 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-800/40">
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    Unmatched in File 2
                  </div>
                  <div className="mt-1 text-lg font-bold text-slate-900 dark:text-white">
                    {formatNumber(preview.unmatched_file2_rows)}
                  </div>
                  {preview.unmatched_file2_samples.length > 0 && (
                    <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                      e.g., {preview.unmatched_file2_samples.slice(0, 5).join(', ')}
                      {preview.unmatched_file2_samples.length > 5 ? '…' : ''}
                    </div>
                  )}
                </div>
              </div>

              {/* Warnings + repeated-key dedupe option */}
              {preview.warnings.length > 0 && (
                <div className="space-y-2 rounded-xl border border-amber-300 bg-amber-50/80 p-3.5 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/35 dark:text-amber-200">
                  {preview.warnings.map((w, i) => (
                    <div key={i} className="flex items-start gap-2">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                      <span>{w}</span>
                    </div>
                  ))}
                  {preview.exact_dupes_available_file2 > 0 && !dedupeExactFile2 && (
                    <button
                      type="button"
                      onClick={() => {
                        setDedupeExactFile2(true);
                        void runPreview(true);
                      }}
                      className="mt-1 inline-flex items-center gap-1.5 rounded-lg bg-amber-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-amber-800"
                    >
                      Ignore {preview.exact_dupes_available_file2} exact duplicate{' '}
                      {preview.exact_dupes_available_file2 === 1 ? 'row' : 'rows'} in File 2
                    </button>
                  )}
                  {dedupeExactFile2 && preview.exact_dupes_removed_file2 > 0 && (
                    <div className="flex items-center gap-2 pt-1 text-emerald-800 dark:text-emerald-300">
                      <Check className="h-3.5 w-3.5" />
                      <span>
                        Ignoring {preview.exact_dupes_removed_file2} exact duplicate row(s) in a
                        copy of File 2 (original unchanged).
                      </span>
                    </div>
                  )}
                </div>
              )}

              {/* Privacy carry-over notes */}
              {preview.privacy_notes.length > 0 && (
                <div className="space-y-1 rounded-xl border border-indigo-200 bg-indigo-50/60 px-3.5 py-2.5 text-xs text-indigo-900 dark:border-indigo-800/60 dark:bg-indigo-950/30 dark:text-indigo-200">
                  {preview.privacy_notes.map((note, i) => (
                    <div key={i} className="flex items-start gap-2">
                      <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span>{note}</span>
                    </div>
                  ))}
                </div>
              )}

              {/* Totals before & after */}
              {preview.totals_comparison.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Totals check (before vs. after combining)
                  </div>
                  <div className="data-scroll max-h-56 overflow-auto rounded-xl border border-slate-200 dark:border-slate-800">
                    <table className="w-full text-left text-xs">
                      <thead className="sticky top-0 bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                        <tr>
                          <th className="px-3 py-2 font-semibold">Source</th>
                          <th className="px-3 py-2 font-semibold">Column</th>
                          <th className="px-3 py-2 text-right font-semibold">Before</th>
                          <th className="px-3 py-2 text-right font-semibold">After</th>
                          <th className="px-3 py-2 text-right font-semibold">Difference</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {preview.totals_comparison.map((row, idx) => (
                          <tr
                            key={idx}
                            className={row.increased ? 'bg-amber-50/70 dark:bg-amber-950/30' : ''}
                          >
                            <td className="px-3 py-1.5 text-slate-500 dark:text-slate-400">
                              {row.source}
                            </td>
                            <td className="px-3 py-1.5 font-medium text-slate-800 dark:text-slate-100">
                              {row.column}
                            </td>
                            <td className="px-3 py-1.5 text-right tabular-nums text-slate-700 dark:text-slate-200">
                              {row.before_total.toLocaleString()}
                            </td>
                            <td className="px-3 py-1.5 text-right tabular-nums font-medium text-slate-900 dark:text-white">
                              {row.after_total.toLocaleString()}
                            </td>
                            <td
                              className={`px-3 py-1.5 text-right tabular-nums font-medium ${
                                row.increased
                                  ? 'text-amber-800 dark:text-amber-300'
                                  : row.difference !== 0
                                    ? 'text-slate-600 dark:text-slate-300'
                                    : 'text-emerald-700 dark:text-emerald-300'
                              }`}
                            >
                              {row.difference === 0
                                ? 'Unchanged'
                                : `${row.difference > 0 ? '+' : ''}${row.difference.toLocaleString()}`}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* 10-row sample preview */}
              <div className="space-y-1.5">
                <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                  Preview (first {preview.preview_rows.length} rows)
                </div>
                <div className="data-scroll max-h-60 overflow-auto rounded-xl border border-slate-200 dark:border-slate-800">
                  <table className="w-full border-collapse text-left text-[11px]">
                    <thead className="sticky top-0 bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                      <tr>
                        {preview.preview_columns.map((c) => (
                          <th key={c} className="whitespace-nowrap px-2.5 py-1.5 font-semibold">
                            {c}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {preview.preview_rows.map((r, rIdx) => (
                        <tr key={rIdx}>
                          {preview.preview_columns.map((c, cIdx) => (
                            <td
                              key={`${rIdx}-${c}`}
                              className="max-w-[200px] truncate whitespace-nowrap px-2.5 py-1.5 text-slate-700 dark:text-slate-200"
                            >
                              {r[cIdx] === null || r[cIdx] === undefined ? (
                                <span className="text-amber-600 dark:text-amber-400">Empty</span>
                              ) : (
                                String(r[cIdx])
                              )}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Extra confirmation required if repeated keys / multiplied totals! */}
              {preview.requires_multiplication_confirm && (
                <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-rose-300 bg-rose-50/80 p-3 text-xs text-rose-900 dark:border-rose-800 dark:bg-rose-950/35 dark:text-rose-200">
                  <input
                    type="checkbox"
                    checked={allowMultiplyTotals}
                    onChange={(e) => setAllowMultiplyTotals(e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded border-rose-400 text-rose-600 focus:ring-rose-500"
                  />
                  <span>
                    <strong className="font-semibold">Extra confirmation required:</strong> I
                    understand that repeated values in File 2 create duplicate rows and can
                    multiply totals, and I want to combine them anyway.
                  </span>
                </label>
              )}

              {/* Standard confirmation */}
              <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-200">
                <input
                  type="checkbox"
                  checked={confirmed}
                  onChange={(e) => setConfirmed(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
                <span>
                  I reviewed the match counts ({preview.match_summary}), unmatched items, and
                  totals above. Save this as a new combined file (originals stay untouched).
                </span>
              </label>

              <div className="flex flex-wrap justify-end gap-2">
                <button
                  type="button"
                  onClick={onCancel}
                  disabled={saving}
                  className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={!canSave}
                  onClick={() => void handleSave()}
                  className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Merge className="h-4 w-4" />}
                  Save combined file
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
