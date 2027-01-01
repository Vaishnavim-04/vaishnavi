import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  FileText,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import { PlotlyChart } from '../components/PlotlyChart';
import { PrivacyNotice } from '../components/PrivacyNotice';
import {
  ApiError,
  fetchChatDatasets,
  fetchReportDetail,
  fetchSavedDashboards,
  generateReport,
  getReportDownloadUrl,
  recheckReport,
  updateReport,
} from '../lib/api';
import { formatDateTime, formatNumber } from '../lib/format';
import type {
  ChatDatasetOption,
  DashboardSummary,
  ReportDetail,
  ReportEvidence,
  ReportKeyFinding,
} from '../types/dataset';

function EvidenceDrawer({ ev }: { ev: ReportEvidence }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mt-1.5">
      <button
        type="button"
        onClick={() => setOpen((p) => !p)}
        className="inline-flex items-center gap-1 text-[11px] font-medium text-indigo-600 hover:underline dark:text-indigo-400"
      >
        {open ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
        How this was calculated ({ev.id}: {ev.title})
      </button>
      {open && (
        <div className="mt-2 space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs dark:border-slate-700 dark:bg-slate-800/50">
          <div className="data-scroll max-h-48 max-w-full overflow-auto rounded-lg border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900">
            <table className="w-full text-left text-[11px]">
              <thead className="bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                <tr>
                  {ev.columns.map((col) => (
                    <th key={col} className="whitespace-nowrap px-2.5 py-1.5 font-semibold">
                      {col}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {ev.rows.slice(0, 15).map((r, rIdx) => (
                  <tr key={rIdx}>
                    {ev.columns.map((col, cIdx) => (
                      <td
                        key={`${rIdx}-${col}`}
                        className="whitespace-nowrap px-2.5 py-1 tabular-nums text-slate-700 dark:text-slate-200"
                      >
                        {r[cIdx] === null || r[cIdx] === undefined ? 'Empty' : String(r[cIdx])}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <pre className="data-scroll max-h-36 max-w-full overflow-auto whitespace-pre rounded-lg bg-slate-900 p-2 text-[10px] text-emerald-200">
            {ev.sql_query}
          </pre>
        </div>
      )}
    </div>
  );
}

interface ReportsPageProps {
  isDark: boolean;
  reopenReportId: string | null;
  onReportLoaded: () => void;
  onGoToUpload: () => void;
  onReportsChanged?: () => void;
}

export function ReportsPage({
  isDark,
  reopenReportId,
  onReportLoaded,
  onGoToUpload,
  onReportsChanged,
}: ReportsPageProps) {
  const [datasets, setDatasets] = useState<ChatDatasetOption[]>([]);
  const [dashboards, setDashboards] = useState<DashboardSummary[]>([]);
  const [loadingDatasets, setLoadingDatasets] = useState(true);
  const [selectedDatasetId, setSelectedDatasetId] = useState('');
  const [selectedVersion, setSelectedVersion] = useState(0);
  const [selectedDashboardId, setSelectedDashboardId] = useState('');
  const [prompt, setPrompt] = useState('');

  const [report, setReport] = useState<ReportDetail | null>(null);
  const [isGenerating, setIsGenerating] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isRechecking, setIsRechecking] = useState(false);
  const [showQualityDetails, setShowQualityDetails] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  // Edit mode state
  const [editing, setEditing] = useState(false);
  const [draftTitle, setDraftTitle] = useState('');
  const [draftSummary, setDraftSummary] = useState('');
  const [draftFindings, setDraftFindings] = useState<ReportKeyFinding[]>([]);
  const [draftActions, setDraftActions] = useState('');
  const [draftCauses, setDraftCauses] = useState('');
  const [draftLimitations, setDraftLimitations] = useState('');

  const loadOptions = useCallback(async () => {
    setLoadingDatasets(true);
    try {
      const [dsList, dashList] = await Promise.all([
        fetchChatDatasets(),
        fetchSavedDashboards(),
      ]);
      setDatasets(dsList);
      setDashboards(dashList);
      if (dsList.length > 0 && !selectedDatasetId) {
        setSelectedDatasetId(dsList[0].id);
        const latest = dsList[0].versions[dsList[0].versions.length - 1];
        setSelectedVersion(latest ? latest.version_number : 0);
      }
    } catch (err) {
      setErrorMessage(err instanceof ApiError ? err.message : 'Could not load uploaded files.');
    } finally {
      setLoadingDatasets(false);
    }
  }, [selectedDatasetId]);

  useEffect(() => {
    void loadOptions();
  }, [loadOptions]);

  useEffect(() => {
    if (!reopenReportId) return;
    setIsGenerating(true);
    setErrorMessage(null);
    fetchReportDetail(reopenReportId)
      .then((detail) => {
        setReport(detail);
        setSelectedDatasetId(detail.dataset_id);
        setSelectedVersion(detail.version_number);
        setEditing(false);
        onReportLoaded();
      })
      .catch((err) => {
        setErrorMessage(err instanceof ApiError ? err.message : 'Could not reopen that report.');
        onReportLoaded();
      })
      .finally(() => setIsGenerating(false));
  }, [reopenReportId, onReportLoaded]);

  const activeDataset = datasets.find((d) => d.id === selectedDatasetId) ?? null;
  const matchingDashboards = dashboards.filter((d) => d.dataset_id === selectedDatasetId);

  const handleGenerate = async () => {
    if (!selectedDatasetId || isGenerating) return;
    setIsGenerating(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const detail = await generateReport({
        dataset_id: selectedDatasetId,
        version_number: selectedVersion,
        dashboard_id: selectedDashboardId || null,
        prompt:
          prompt.trim() ||
          'Write a clear summary report with key findings, charts, suggested actions, and limitations.',
      });
      setReport(detail);
      setEditing(false);
      setStatusMessage('Report generated, quality-checked, and saved to History.');
      onReportsChanged?.();
    } catch (err) {
      setErrorMessage(
        err instanceof ApiError ? err.message : 'Could not generate that report right now.'
      );
    } finally {
      setIsGenerating(false);
    }
  };

  const startEditing = () => {
    if (!report) return;
    setDraftTitle(report.title);
    setDraftSummary(report.content.summary);
    setDraftFindings(report.content.key_findings.map((f) => ({ ...f })));
    setDraftActions((report.content.suggested_actions ?? []).join('\n'));
    setDraftCauses((report.content.possible_causes ?? []).join('\n'));
    setDraftLimitations(report.content.limitations ?? '');
    setEditing(true);
    setStatusMessage(null);
  };

  const handleSaveEdit = async (recheck: boolean) => {
    if (!report) return;
    setIsSaving(true);
    setErrorMessage(null);
    try {
      const updated = await updateReport(report.id, {
        title: draftTitle,
        summary: draftSummary,
        key_findings: draftFindings,
        suggested_actions: draftActions
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean),
        possible_causes: draftCauses
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean),
        limitations: draftLimitations,
        recheck,
      });
      setReport(updated);
      setEditing(false);
      setStatusMessage(
        recheck
          ? 'Saved changes and re-ran the Quality Checker.'
          : 'Saved changes. Quality check status is now marked outdated until you re-check.'
      );
      onReportsChanged?.();
    } catch (err) {
      setErrorMessage(err instanceof ApiError ? err.message : 'Could not save report edits.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleRecheck = async () => {
    if (!report) return;
    setIsRechecking(true);
    setErrorMessage(null);
    try {
      const updated = await recheckReport(report.id);
      setReport(updated);
      setStatusMessage('Quality check re-run on current report text.');
      onReportsChanged?.();
    } catch (err) {
      setErrorMessage(err instanceof ApiError ? err.message : 'Could not re-check the report.');
    } finally {
      setIsRechecking(false);
    }
  };

  if (loadingDatasets) {
    return (
      <div className="flex flex-col items-center justify-center rounded-2xl border border-slate-200 bg-white py-20 text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
        <Loader2 className="h-6 w-6 animate-spin text-indigo-500" />
        <p className="mt-3 text-sm">Loading your datasets...</p>
      </div>
    );
  }

  if (datasets.length === 0) {
    return (
      <div className="mx-auto max-w-2xl py-10">
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-16 text-center dark:border-slate-700 dark:bg-slate-900">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-slate-100 text-slate-400 dark:bg-slate-800 dark:text-slate-500">
            <FileText className="h-7 w-7" />
          </div>
          <h1 className="mt-4 text-xl font-bold text-slate-900 dark:text-white">
            Upload a file to generate reports
          </h1>
          <p className="mx-auto mt-2 max-w-md text-sm text-slate-500 dark:text-slate-400">
            Once you upload a CSV or Excel file, generate quality-checked PDF and Word reports
            backed strictly by real calculations.
          </p>
          <button
            type="button"
            onClick={onGoToUpload}
            className="mt-6 inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-indigo-700"
          >
            <Upload className="h-4 w-4" />
            Upload your first file
          </button>
        </div>
      </div>
    );
  }

  const evidenceMap = new Map((report?.evidence ?? []).map((e) => [e.id, e]));
  const qr = report?.quality_report;

  return (
    <div className="w-full min-w-0 space-y-6">
      {/* Builder Card */}
      <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
              Reports
            </h1>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Every finding links directly to calculated results from your file and is checked
              before export.
            </p>
          </div>

          {report && (
            <button
              type="button"
              onClick={() => {
                setReport(null);
                setEditing(false);
                setStatusMessage(null);
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <Plus className="h-3.5 w-3.5" />
              New report
            </button>
          )}
        </div>

        {!report && (
          <div className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="text-xs font-medium text-slate-600 dark:text-slate-300">
                File
                <select
                  value={selectedDatasetId}
                  onChange={(e) => {
                    const id = e.target.value;
                    setSelectedDatasetId(id);
                    setSelectedDashboardId('');
                    const found = datasets.find((d) => d.id === id);
                    const latest = found?.versions[found.versions.length - 1];
                    setSelectedVersion(latest ? latest.version_number : 0);
                  }}
                  className="mt-1 block w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-600 dark:bg-slate-800 dark:text-white"
                >
                  {datasets.map((ds) => (
                    <option key={ds.id} value={ds.id}>
                      {ds.original_filename}
                      {ds.sheet_name ? ` (${ds.sheet_name})` : ''}
                    </option>
                  ))}
                </select>
              </label>

              <label className="text-xs font-medium text-slate-600 dark:text-slate-300">
                Version
                <select
                  value={selectedVersion}
                  onChange={(e) => setSelectedVersion(Number(e.target.value))}
                  className="mt-1 block w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-600 dark:bg-slate-800 dark:text-white"
                >
                  {(activeDataset?.versions ?? []).map((v) => (
                    <option key={v.version_number} value={v.version_number}>
                      {v.label} · {formatNumber(v.row_count)} rows
                    </option>
                  ))}
                </select>
              </label>

              <label className="text-xs font-medium text-slate-600 dark:text-slate-300">
                Link saved dashboard (optional)
                <select
                  value={selectedDashboardId}
                  onChange={(e) => setSelectedDashboardId(e.target.value)}
                  className="mt-1 block w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-600 dark:bg-slate-800 dark:text-white"
                >
                  <option value="">None (plan fresh charts)</option>
                  {matchingDashboards.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.title} ({d.chart_count} charts)
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="flex flex-col gap-3 sm:flex-row">
              <input
                type="text"
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                disabled={isGenerating}
                placeholder="Describe what the report should focus on..."
                className="flex-1 rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none dark:border-slate-600 dark:bg-slate-800 dark:text-white"
              />
              <button
                type="button"
                disabled={isGenerating}
                onClick={() => void handleGenerate()}
                className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
              >
                {isGenerating ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Sparkles className="h-4 w-4" />
                )}
                {isGenerating ? 'Drafting & checking...' : 'Generate report'}
              </button>
            </div>
          </div>
        )}
      </div>

      <PrivacyNotice mode="reports" />

      {errorMessage && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{errorMessage}</span>
        </div>
      )}

      {statusMessage && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-200">
          {statusMessage}
        </div>
      )}

      {isGenerating && !report && (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-slate-200 bg-white py-16 text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
          <Loader2 className="h-6 w-6 animate-spin text-indigo-500" />
          <p className="mt-3 text-sm">
            Drafting report, calculating results, and checking every figure...
          </p>
        </div>
      )}

      {report && qr && (
        <div className="space-y-5">
          {/* Header & Export Actions */}
          <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:flex-row sm:items-start sm:justify-between dark:border-slate-800 dark:bg-slate-900">
            <div className="min-w-0 space-y-1">
              <h2 className="text-xl font-bold text-slate-900 dark:text-white">{report.title}</h2>
              <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                <span>
                  {report.original_filename} (
                  {report.version_number === 0
                    ? 'Original file'
                    : `Cleaned copy ${report.version_number}`}
                  )
                </span>
                <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-300">
                  <ShieldCheck className="h-3.5 w-3.5" />
                  Saved in History
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {!editing && (
                <button
                  type="button"
                  onClick={startEditing}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  <Pencil className="h-3.5 w-3.5" />
                  Edit text
                </button>
              )}
              <button
                type="button"
                disabled={isRechecking}
                onClick={() => void handleRecheck()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${isRechecking ? 'animate-spin' : ''}`} />
                Re-check
              </button>
              <a
                href={getReportDownloadUrl(report.id, 'pdf')}
                download
                className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3 py-2 text-xs font-medium text-white hover:bg-indigo-700"
              >
                <Download className="h-3.5 w-3.5" />
                PDF
              </a>
              <a
                href={getReportDownloadUrl(report.id, 'docx')}
                download
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                <Download className="h-3.5 w-3.5" />
                Word
              </a>
            </div>
          </div>

          {/* Quality Checker — collapsed single status line with "View details" */}
          <div
            className={`rounded-2xl border px-4 py-3 ${
              report.status_outdated || report.verification_status !== 'fully_verified'
                ? 'border-amber-300 bg-amber-50/70 dark:border-amber-800 dark:bg-amber-950/30'
                : 'border-emerald-300 bg-emerald-50/70 dark:border-emerald-800 dark:bg-emerald-950/30'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 text-xs sm:text-sm">
                {report.status_outdated || report.verification_status !== 'fully_verified' ? (
                  <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300" />
                ) : (
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700 dark:text-emerald-300" />
                )}
                <span className="font-semibold text-slate-900 dark:text-white">
                  {report.status_outdated
                    ? 'Outdated — edited since last check'
                    : report.verification_status === 'fully_verified'
                      ? 'Quality check passed'
                      : 'Needs review'}
                </span>
                <span className="text-xs text-slate-600 dark:text-slate-300">
                  · Checked {report.quality_checked_at ? formatDateTime(report.quality_checked_at) : 'not yet'}
                  {' '}· {qr.passed.length} passed
                  {qr.corrected.length > 0 ? `, ${qr.corrected.length} corrected` : ''}
                  {qr.not_verified.length > 0 ? `, ${qr.not_verified.length} not verified` : ''}
                  {qr.failed.length > 0 ? `, ${qr.failed.length} failed` : ''}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setShowQualityDetails((p) => !p)}
                className="inline-flex shrink-0 items-center gap-0.5 text-xs font-medium text-indigo-700 hover:underline dark:text-indigo-300"
              >
                {showQualityDetails ? 'Hide details' : 'View details'}
              </button>
            </div>

            {showQualityDetails && (
              <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
                {(['failed', 'not_verified', 'corrected', 'passed'] as const).map((key) => {
                  const items = qr[key];
                  if (!items || items.length === 0) return null;
                  const title =
                    key === 'not_verified'
                      ? 'Not verified'
                      : key === 'corrected'
                        ? 'Corrected automatically'
                        : key === 'failed'
                          ? 'Failed checks'
                          : 'Passed checks';
                  return (
                    <div
                      key={key}
                      className="rounded-xl border border-white/70 bg-white/80 p-3 text-xs dark:border-slate-800 dark:bg-slate-900/80"
                    >
                      <div className="font-semibold text-slate-800 dark:text-slate-100">
                        {title} ({items.length})
                      </div>
                      <ul className="mt-1.5 space-y-1 text-slate-600 dark:text-slate-300">
                        {items.map((item, idx) => (
                          <li key={idx}>
                            <strong>[{item.target}]</strong> {item.detail}
                          </li>
                        ))}
                      </ul>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Edit Mode OR Read Mode */}
          {editing ? (
            <div className="space-y-4 rounded-2xl border border-indigo-300 bg-white p-5 shadow-sm dark:border-indigo-700 dark:bg-slate-900">
              <div className="flex items-center justify-between">
                <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                  Edit report text
                </h3>
                <button
                  type="button"
                  onClick={() => setEditing(false)}
                  className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Title
                <input
                  type="text"
                  value={draftTitle}
                  onChange={(e) => setDraftTitle(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-600 dark:bg-slate-800 dark:text-white"
                />
              </label>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Executive summary
                <textarea
                  rows={4}
                  value={draftSummary}
                  onChange={(e) => setDraftSummary(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-600 dark:bg-slate-800 dark:text-white"
                />
              </label>
              <div className="space-y-2">
                <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Key findings
                </div>
                {draftFindings.map((f, idx) => (
                  <div key={idx} className="flex gap-2">
                    <input
                      type="text"
                      value={f.statement}
                      onChange={(e) => {
                        const next = [...draftFindings];
                        next[idx] = { ...next[idx], statement: e.target.value };
                        setDraftFindings(next);
                      }}
                      className="flex-1 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 dark:border-slate-600 dark:bg-slate-800 dark:text-white"
                    />
                    <span className="self-center rounded-lg bg-slate-100 px-2 py-1 text-xs text-slate-500 dark:bg-slate-800">
                      {f.source_id}
                    </span>
                  </div>
                ))}
              </div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Suggested actions (one per line)
                <textarea
                  rows={3}
                  value={draftActions}
                  onChange={(e) => setDraftActions(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-600 dark:bg-slate-800 dark:text-white"
                />
              </label>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Possible causes (unverified guesses, one per line)
                <textarea
                  rows={2}
                  value={draftCauses}
                  onChange={(e) => setDraftCauses(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-600 dark:bg-slate-800 dark:text-white"
                />
              </label>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Limitations
                <textarea
                  rows={2}
                  value={draftLimitations}
                  onChange={(e) => setDraftLimitations(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-600 dark:bg-slate-800 dark:text-white"
                />
              </label>
              <div className="flex flex-wrap justify-end gap-2">
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => void handleSaveEdit(false)}
                  className="rounded-xl border border-slate-300 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  Save draft (mark outdated)
                </button>
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => void handleSaveEdit(true)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
                >
                  {isSaving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Save &amp; re-check
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-5">
              {/* 1. Executive Summary */}
              <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
                <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                  Executive summary
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-slate-700 dark:text-slate-200">
                  {report.content.summary}
                </p>
              </section>

              {/* 2. Key Findings (lead with 3–5 findings right after summary) */}
              <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
                <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                  Key findings
                </h3>
                <ol className="mt-3 space-y-3 text-sm text-slate-800 dark:text-slate-100">
                  {report.content.key_findings.map((f, idx) => {
                    const ev = evidenceMap.get(f.source_id);
                    return (
                      <li key={idx} className="rounded-xl border border-slate-100 bg-slate-50/60 p-3 dark:border-slate-800 dark:bg-slate-800/30">
                        <div>
                          <span className="font-semibold">{idx + 1}.</span> {f.statement}
                        </div>
                        {ev && <EvidenceDrawer ev={ev} />}
                      </li>
                    );
                  })}
                </ol>
              </section>

              {/* 3. Charts */}
              {report.evidence.length > 0 && (
                <section className="grid gap-5 lg:grid-cols-2">
                  {report.evidence.map((ev) => (
                    <div
                      key={ev.id}
                      className="min-w-0 overflow-hidden rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900"
                    >
                      <h4 className="text-sm font-semibold text-slate-900 dark:text-white">
                        {ev.title} ({ev.id})
                      </h4>
                      {ev.incomplete_period_warnings.length > 0 && (
                        <p className="mt-1 text-[11px] text-amber-700 dark:text-amber-300">
                          {ev.incomplete_period_warnings[0]}
                        </p>
                      )}
                      {ev.effective_chart_type !== 'table' && (
                        <div className="mt-2">
                          <PlotlyChart
                            chartType={ev.effective_chart_type}
                            columns={ev.columns}
                            rows={ev.rows}
                            xCol={ev.x_col}
                            yCol={ev.y_col}
                            xLabel={ev.x_label}
                            yLabel={ev.y_label}
                            unit={ev.unit}
                            isDark={isDark}
                          />
                        </div>
                      )}
                    </div>
                  ))}
                </section>
              )}

              {/* 4. Suggested Actions */}
              <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
                <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                  Suggested actions
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Suggestions only — review carefully before acting.
                </p>
                <ul className="mt-2 space-y-1.5 text-sm text-slate-700 dark:text-slate-200">
                  {(report.content.suggested_actions ?? []).map((act, idx) => (
                    <li key={idx} className="flex items-start gap-2">
                      <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-teal-500" />
                      <span>{act}</span>
                    </li>
                  ))}
                </ul>
              </section>

              {/* Supporting context: Data overview, Data quality notes, Limitations */}
              <div className="grid gap-5 lg:grid-cols-2">
                <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
                  <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                    Data overview
                  </h3>
                  <p className="mt-2 text-sm text-slate-700 dark:text-slate-200">
                    {report.content.data_overview}
                  </p>
                </section>
                <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
                  <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                    Data quality notes
                  </h3>
                  <ul className="mt-2 space-y-1.5 text-sm text-slate-700 dark:text-slate-200">
                    {(report.content.data_quality_notes ?? []).map((note, idx) => (
                      <li key={idx} className="flex items-start gap-2">
                        <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-indigo-500" />
                        <span>{note}</span>
                      </li>
                    ))}
                  </ul>
                </section>
              </div>

              <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
                <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                  Limitations
                </h3>
                <p className="mt-2 text-sm text-slate-700 dark:text-slate-200">
                  {report.content.limitations}
                </p>
              </section>

              {(report.content.possible_causes ?? []).length > 0 && (
                <section className="rounded-2xl border border-dashed border-amber-300 bg-amber-50/50 p-5 dark:border-amber-700/70 dark:bg-amber-950/20">
                  <h3 className="text-sm font-semibold uppercase tracking-wide text-amber-800 dark:text-amber-300">
                    Possible causes (unverified guesses — not proven by your data)
                  </h3>
                  <ul className="mt-2 space-y-1.5 text-sm text-amber-900 dark:text-amber-100">
                    {report.content.possible_causes.map((c, idx) => (
                      <li key={idx} className="flex items-start gap-2">
                        <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" />
                        <span>{c}</span>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
