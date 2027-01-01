import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  BarChart3,
  ChevronDown,
  ChevronRight,
  Download,
  Loader2,
  Maximize2,
  Minimize2,
  Plus,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
  Undo2,
  Upload,
} from 'lucide-react';
import { PlotlyChart } from '../components/PlotlyChart';
import type { PlotlyChartHandle } from '../components/PlotlyChart';
import { PrivacyNotice } from '../components/PrivacyNotice';
import {
  ApiError,
  createDashboard,
  deleteDashboardChart,
  fetchChatDatasets,
  fetchDashboardDetail,
  patchDashboardChart,
  sendDashboardFollowup,
  undoDashboardLastChange,
} from '../lib/api';
import { formatNumber } from '../lib/format';
import type {
  CellValue,
  ChartType,
  ChatDatasetOption,
  DashboardChart,
  DashboardDetail,
  DashboardKpi,
} from '../types/dataset';

const CHART_TYPE_OPTIONS: Array<{ value: ChartType; label: string }> = [
  { value: 'bar', label: 'Bar' },
  { value: 'horizontal_bar', label: 'Horizontal bar' },
  { value: 'line', label: 'Line' },
  { value: 'area', label: 'Area' },
  { value: 'pie', label: 'Pie' },
  { value: 'donut', label: 'Donut' },
  { value: 'scatter', label: 'Scatter' },
  { value: 'table', label: 'Table' },
];

function formatKpiValue(val: CellValue, unit: string | null): string {
  if (val === null || val === undefined) return '—';
  if (typeof val === 'number') {
    const formatted = Number.isInteger(val)
      ? val.toLocaleString()
      : val.toLocaleString(undefined, { maximumFractionDigits: 2 });
    return unit ? `${formatted} ${unit}` : formatted;
  }
  return unit ? `${String(val)} ${unit}` : String(val);
}

function KpiCard({ kpi }: { kpi: DashboardKpi }) {
  const [showSql, setShowSql] = useState(false);
  const combinedCols = kpi.combined_columns ?? [];
  return (
    <div className="min-w-0 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
      <div className="text-xs font-medium text-slate-500 dark:text-slate-400">{kpi.label}</div>
      {kpi.error ? (
        <div className="mt-2 text-xs text-rose-600 dark:text-rose-400">{kpi.error}</div>
      ) : (
        <div className="mt-1.5 truncate text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
          {formatKpiValue(kpi.value, kpi.unit)}
        </div>
      )}
      {combinedCols.length >= 2 && (
        <p className="mt-1 text-[11px] leading-snug text-slate-500 dark:text-slate-400">
          Combines: {combinedCols.join(', ')}
        </p>
      )}
      <button
        type="button"
        onClick={() => setShowSql((p) => !p)}
        className="mt-2 inline-flex items-center gap-1 text-[11px] font-medium text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400"
      >
        {showSql ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
        How this was calculated
      </button>
      {showSql && (
        <div className="mt-2 space-y-1.5 text-[11px]">
          <p className="text-slate-600 dark:text-slate-300">{kpi.calculation_note}</p>
          <pre className="data-scroll max-h-32 max-w-full overflow-auto whitespace-pre rounded-lg bg-slate-900 p-2 text-[10px] text-emerald-200">
            {kpi.sql_query}
          </pre>
        </div>
      )}
    </div>
  );
}

interface ChartCardProps {
  chart: DashboardChart;
  isDark: boolean;
  isBusy: boolean;
  onChangeType: (chartId: string, nextType: ChartType) => void;
  onToggleSize: (chartId: string, nextSize: 'half' | 'full') => void;
  onChangeTopN: (chartId: string, nextTopN: number) => void;
  onRemove: (chartId: string) => void;
}

function ChartCard({
  chart,
  isDark,
  isBusy,
  onChangeType,
  onToggleSize,
  onChangeTopN,
  onRemove,
}: ChartCardProps) {
  const chartRef = useRef<PlotlyChartHandle>(null);
  const [filterText, setFilterText] = useState('');
  const [showCalc, setShowCalc] = useState(false);

  const filteredRows = useMemo(() => {
    let rows = chart.rows;
    if (filterText.trim()) {
      const q = filterText.trim().toLowerCase();
      rows = rows.filter((row) =>
        row.some((cell) => String(cell ?? '').toLowerCase().includes(q))
      );
    }
    if (chart.top_n && chart.top_n > 0) {
      rows = rows.slice(0, chart.top_n);
    }
    return rows;
  }, [chart.rows, filterText, chart.top_n]);

  const activeType = chart.effective_chart_type;
  const isShortened =
    chart.truncated || Boolean(chart.top_n && chart.rows.length > chart.top_n);

  return (
    <div
      className={`flex min-w-0 flex-col gap-3 overflow-hidden rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5 dark:border-slate-800 dark:bg-slate-900 ${
        chart.size === 'full' ? 'lg:col-span-2' : ''
      }`}
    >
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1 space-y-0.5">
          <h3 className="truncate text-base font-semibold text-slate-900 dark:text-white">
            {chart.title}
          </h3>
          {chart.subtitle && (
            <p className="text-xs text-slate-500 dark:text-slate-400">{chart.subtitle}</p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <select
            aria-label={`Chart type for ${chart.title}`}
            value={chart.chart_type}
            disabled={isBusy}
            onChange={(e) => onChangeType(chart.id, e.target.value as ChartType)}
            className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-xs text-slate-700 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            {CHART_TYPE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>

          <select
            aria-label={`Limit rows for ${chart.title}`}
            value={chart.top_n ?? 0}
            disabled={isBusy}
            onChange={(e) => onChangeTopN(chart.id, Number(e.target.value))}
            className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-xs text-slate-700 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <option value={0}>All</option>
            <option value={5}>Top 5</option>
            <option value={10}>Top 10</option>
            <option value={20}>Top 20</option>
          </select>

          <button
            type="button"
            disabled={isBusy}
            onClick={() => onToggleSize(chart.id, chart.size === 'full' ? 'half' : 'full')}
            title={chart.size === 'full' ? 'Resize to half width' : 'Resize to full width'}
            className="hidden rounded-lg border border-slate-200 p-1.5 text-slate-500 hover:bg-slate-100 lg:inline-flex dark:border-slate-700 dark:text-slate-400 dark:hover:bg-slate-800"
          >
            {chart.size === 'full' ? (
              <Minimize2 className="h-3.5 w-3.5" />
            ) : (
              <Maximize2 className="h-3.5 w-3.5" />
            )}
          </button>

          {activeType !== 'table' && filteredRows.length > 0 && (
            <button
              type="button"
              onClick={() => void chartRef.current?.downloadPng(chart.title)}
              title="Download chart as PNG"
              className="rounded-lg border border-slate-200 p-1.5 text-slate-500 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-400 dark:hover:bg-slate-800"
            >
              <Download className="h-3.5 w-3.5" />
            </button>
          )}

          <button
            type="button"
            disabled={isBusy}
            onClick={() => onRemove(chart.id)}
            title="Remove chart"
            className="rounded-lg border border-transparent p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40 dark:hover:text-rose-400"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Filter input */}
      {chart.rows.length > 3 && (
        <input
          type="text"
          value={filterText}
          onChange={(e) => setFilterText(e.target.value)}
          placeholder="Filter categories in this chart..."
          className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-800 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none sm:max-w-xs dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-100"
        />
      )}

      {/* Warnings */}
      {(chart.chart_type_note || isShortened || chart.incomplete_period_warnings.length > 0) && (
        <div className="space-y-1">
          {chart.chart_type_note && (
            <div className="flex items-start gap-2 rounded-lg bg-indigo-50/70 px-3 py-1.5 text-[11px] text-indigo-800 dark:bg-indigo-950/40 dark:text-indigo-200">
              <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
              <span>{chart.chart_type_note}</span>
            </div>
          )}
          {isShortened && (
            <div className="flex items-start gap-2 rounded-lg bg-amber-50/80 px-3 py-1.5 text-[11px] text-amber-800 dark:bg-amber-950/30 dark:text-amber-200">
              <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
              <span>
                Showing {filteredRows.length} of {chart.returned_row_count} items
                {chart.truncated ? ' (showing first 200)' : ''}.
              </span>
            </div>
          )}
          {chart.incomplete_period_warnings.map((w, i) => (
            <div
              key={i}
              className="flex items-start gap-2 rounded-lg bg-amber-50/80 px-3 py-1.5 text-[11px] text-amber-800 dark:bg-amber-950/30 dark:text-amber-200"
            >
              <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
              <span>{w}</span>
            </div>
          ))}
        </div>
      )}

      {/* Chart or table */}
      {chart.error ? (
        <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-6 text-xs text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{chart.error}</span>
        </div>
      ) : filteredRows.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-200 py-10 text-center text-xs text-slate-400 dark:border-slate-700">
          No matching values to display.
        </div>
      ) : activeType === 'table' ? (
        <div className="data-scroll max-h-72 max-w-full overflow-auto rounded-xl border border-slate-200 dark:border-slate-800">
          <table className="w-full text-left text-xs">
            <thead className="sticky top-0 bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
              <tr>
                {chart.columns.map((col) => (
                  <th key={col} className="whitespace-nowrap px-3 py-2 font-semibold">
                    {col}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {filteredRows.map((r, rIdx) => (
                <tr key={rIdx}>
                  {chart.columns.map((col, cIdx) => (
                    <td
                      key={`${rIdx}-${col}`}
                      className="whitespace-nowrap px-3 py-1.5 tabular-nums text-slate-700 dark:text-slate-200"
                    >
                      {r[cIdx] === null || r[cIdx] === undefined ? 'Empty' : String(r[cIdx])}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <PlotlyChart
          ref={chartRef}
          chartType={activeType}
          columns={chart.columns}
          rows={filteredRows}
          xCol={chart.x_col}
          yCol={chart.y_col}
          xLabel={chart.x_label}
          yLabel={chart.y_label}
          unit={chart.unit}
          isDark={isDark}
        />
      )}

      {/* Expandable calculation details */}
      <div className="border-t border-slate-100 pt-2 dark:border-slate-800">
        <button
          type="button"
          onClick={() => setShowCalc((p) => !p)}
          className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-indigo-600 dark:text-slate-400 dark:hover:text-indigo-400"
        >
          {showCalc ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
          How this was calculated
        </button>
        {showCalc && (
          <div className="mt-2 space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs dark:border-slate-800 dark:bg-slate-800/50">
            <p className="text-slate-700 dark:text-slate-200">{chart.calculation_note}</p>
            <div className="text-[11px] text-slate-500 dark:text-slate-400">
              {formatNumber(chart.returned_row_count)} rows · {chart.duration_ms} ms
            </div>
            <pre className="data-scroll max-h-52 max-w-full overflow-auto whitespace-pre rounded-lg bg-slate-900 p-2.5 text-[11px] text-emerald-200">
              {chart.sql_query}
            </pre>
          </div>
        )}
      </div>
    </div>
  );
}

interface DashboardsPageProps {
  isDark: boolean;
  reopenDashboardId: string | null;
  onDashboardLoaded: () => void;
  onGoToUpload: () => void;
  onDashboardsChanged?: () => void;
}

export function DashboardsPage({
  isDark,
  reopenDashboardId,
  onDashboardLoaded,
  onGoToUpload,
  onDashboardsChanged,
}: DashboardsPageProps) {
  const [datasets, setDatasets] = useState<ChatDatasetOption[]>([]);
  const [loadingDatasets, setLoadingDatasets] = useState(true);
  const [selectedDatasetId, setSelectedDatasetId] = useState('');
  const [selectedVersion, setSelectedVersion] = useState(0);

  const [prompt, setPrompt] = useState('');
  const [followup, setFollowup] = useState('');
  const [dashboard, setDashboard] = useState<DashboardDetail | null>(null);
  const [isGenerating, setIsGenerating] = useState(false);
  const [isMutating, setIsMutating] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const loadDatasets = useCallback(async () => {
    setLoadingDatasets(true);
    try {
      const list = await fetchChatDatasets();
      setDatasets(list);
      if (list.length > 0 && !selectedDatasetId) {
        setSelectedDatasetId(list[0].id);
        const latest = list[0].versions[list[0].versions.length - 1];
        setSelectedVersion(latest ? latest.version_number : 0);
      }
    } catch (err) {
      setErrorMessage(err instanceof ApiError ? err.message : 'Could not load uploaded files.');
    } finally {
      setLoadingDatasets(false);
    }
  }, [selectedDatasetId]);

  useEffect(() => {
    void loadDatasets();
  }, [loadDatasets]);

  useEffect(() => {
    if (!reopenDashboardId) return;
    setIsGenerating(true);
    setErrorMessage(null);
    fetchDashboardDetail(reopenDashboardId)
      .then((detail) => {
        setDashboard(detail);
        setSelectedDatasetId(detail.dataset_id);
        setSelectedVersion(detail.version_number);
        setStatusMessage('Reopened saved dashboard with fresh live calculations.');
        onDashboardLoaded();
      })
      .catch((err) => {
        setErrorMessage(
          err instanceof ApiError ? err.message : 'Could not reopen that dashboard.'
        );
        onDashboardLoaded();
      })
      .finally(() => setIsGenerating(false));
  }, [reopenDashboardId, onDashboardLoaded]);

  const activeDataset = datasets.find((d) => d.id === selectedDatasetId) ?? null;

  const handleDatasetChange = (id: string) => {
    setSelectedDatasetId(id);
    const found = datasets.find((d) => d.id === id);
    if (found && found.versions.length > 0) {
      setSelectedVersion(found.versions[found.versions.length - 1].version_number);
    } else {
      setSelectedVersion(0);
    }
  };

  const handleCreate = async (auto: boolean) => {
    if (!selectedDatasetId || isGenerating) return;
    setIsGenerating(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const detail = await createDashboard({
        dataset_id: selectedDatasetId,
        version_number: selectedVersion,
        prompt: auto ? '' : prompt.trim(),
        auto,
      });
      setDashboard(detail);
      setPrompt('');
      setStatusMessage('Dashboard created and saved to History.');
      onDashboardsChanged?.();
    } catch (err) {
      setErrorMessage(
        err instanceof ApiError ? err.message : 'Could not create the dashboard right now.'
      );
    } finally {
      setIsGenerating(false);
    }
  };

  const handleFollowup = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!dashboard || !followup.trim() || isMutating) return;
    setIsMutating(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const updated = await sendDashboardFollowup(dashboard.id, followup.trim());
      setDashboard(updated);
      setFollowup('');
      setStatusMessage(updated.change_summary ?? 'Dashboard updated.');
      onDashboardsChanged?.();
    } catch (err) {
      setErrorMessage(
        err instanceof ApiError ? err.message : 'Could not update the dashboard.'
      );
    } finally {
      setIsMutating(false);
    }
  };

  const handleChartPatch = async (
    chartId: string,
    patch: { chart_type?: ChartType; size?: 'half' | 'full'; top_n?: number }
  ) => {
    if (!dashboard) return;
    setIsMutating(true);
    setErrorMessage(null);
    try {
      const updated = await patchDashboardChart(dashboard.id, chartId, patch);
      setDashboard(updated);
    } catch (err) {
      setErrorMessage(err instanceof ApiError ? err.message : 'Could not update that chart.');
    } finally {
      setIsMutating(false);
    }
  };

  const handleRemoveChart = async (chartId: string) => {
    if (!dashboard) return;
    setIsMutating(true);
    setErrorMessage(null);
    try {
      const updated = await deleteDashboardChart(dashboard.id, chartId);
      setDashboard(updated);
      setStatusMessage('Chart removed. You can undo this change anytime.');
      onDashboardsChanged?.();
    } catch (err) {
      setErrorMessage(err instanceof ApiError ? err.message : 'Could not remove that chart.');
    } finally {
      setIsMutating(false);
    }
  };

  const handleUndo = async () => {
    if (!dashboard) return;
    setIsMutating(true);
    setErrorMessage(null);
    try {
      const updated = await undoDashboardLastChange(dashboard.id);
      setDashboard(updated);
      setStatusMessage('Undid the last dashboard change.');
      onDashboardsChanged?.();
    } catch (err) {
      setErrorMessage(err instanceof ApiError ? err.message : 'Could not undo last change.');
    } finally {
      setIsMutating(false);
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
            <BarChart3 className="h-7 w-7" />
          </div>
          <h1 className="mt-4 text-xl font-bold text-slate-900 dark:text-white">
            Upload a file to create dashboards
          </h1>
          <p className="mx-auto mt-2 max-w-md text-sm text-slate-500 dark:text-slate-400">
            Once you upload a CSV or Excel file, you can describe the dashboard you want or click
            Auto dashboard to build interactive charts grounded in your data.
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

  return (
    <div className="w-full min-w-0 space-y-6">
      {/* Builder / Top bar */}
      <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
              Dashboards
            </h1>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              All numbers are calculated directly from your file, with total and subtotal rows
              excluded so nothing is counted twice.
            </p>
          </div>

          <div className="flex flex-wrap items-end gap-2.5">
            <label className="text-xs font-medium text-slate-600 dark:text-slate-300">
              File
              <select
                value={selectedDatasetId}
                disabled={isGenerating}
                onChange={(e) => handleDatasetChange(e.target.value)}
                className="mt-1 block max-w-[220px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-600 dark:bg-slate-800 dark:text-white"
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
                disabled={isGenerating}
                onChange={(e) => setSelectedVersion(Number(e.target.value))}
                className="mt-1 block rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-600 dark:bg-slate-800 dark:text-white"
              >
                {(activeDataset?.versions ?? []).map((v) => (
                  <option key={v.version_number} value={v.version_number}>
                    {v.label} · {formatNumber(v.row_count)} rows
                  </option>
                ))}
              </select>
            </label>

            {dashboard && (
              <button
                type="button"
                onClick={() => {
                  setDashboard(null);
                  setStatusMessage(null);
                  setErrorMessage(null);
                }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <Plus className="h-3.5 w-3.5" />
                New dashboard
              </button>
            )}
          </div>
        </div>

        {!dashboard && (
          <div className="flex flex-col gap-3 sm:flex-row">
            <input
              type="text"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && prompt.trim()) {
                  e.preventDefault();
                  void handleCreate(false);
                }
              }}
              disabled={isGenerating}
              placeholder="Describe the dashboard you want (or click Auto dashboard)..."
              className="flex-1 rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none dark:border-slate-600 dark:bg-slate-800 dark:text-white"
            />
            <div className="flex shrink-0 flex-wrap gap-2">
              <button
                type="button"
                disabled={isGenerating || !prompt.trim()}
                onClick={() => void handleCreate(false)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
              >
                {isGenerating ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Sparkles className="h-4 w-4" />
                )}
                Build
              </button>
              <button
                type="button"
                disabled={isGenerating}
                onClick={() => void handleCreate(true)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50 px-4 py-2.5 text-sm font-medium text-indigo-700 hover:bg-indigo-100 disabled:opacity-50 dark:border-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-200 dark:hover:bg-indigo-500/25"
              >
                <BarChart3 className="h-4 w-4" />
                Auto dashboard
              </button>
            </div>
          </div>
        )}
      </div>

      <PrivacyNotice mode="dashboards" />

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

      {isGenerating && !dashboard && (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-slate-200 bg-white py-16 text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
          <Loader2 className="h-6 w-6 animate-spin text-indigo-500" />
          <p className="mt-3 text-sm">Building your cards and charts from your data...</p>
        </div>
      )}

      {dashboard && (
        <div className="space-y-5">
          {/* Active Dashboard title & Undo */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1">
              <h2 className="text-xl font-bold text-slate-900 dark:text-white">
                {dashboard.title}
              </h2>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                <span>
                  {dashboard.original_filename} (
                  {dashboard.version_number === 0
                    ? 'Original file'
                    : `Cleaned copy ${dashboard.version_number}`}
                  )
                </span>
                <span>{formatNumber(dashboard.analyzed_row_count)} rows analyzed</span>
                <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-300">
                  <ShieldCheck className="h-3.5 w-3.5" />
                  Saved in History
                </span>
              </div>
            </div>

            <button
              type="button"
              disabled={!dashboard.can_undo || isMutating}
              onClick={() => void handleUndo()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <Undo2 className="h-3.5 w-3.5" />
              Undo last change
            </button>
          </div>

          {dashboard.excluded_total_rows > 0 && (
            <div className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50/70 px-4 py-2.5 text-xs text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>
                Excluded {dashboard.excluded_total_rows} detected total/subtotal{' '}
                {dashboard.excluded_total_rows === 1 ? 'row' : 'rows'} so values are not counted
                twice.
              </span>
            </div>
          )}

          {/* KPI Grid */}
          {dashboard.kpis.length > 0 && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {dashboard.kpis.map((kpi) => (
                <KpiCard key={kpi.id} kpi={kpi} />
              ))}
            </div>
          )}

          {/* Charts Grid */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            {dashboard.charts.map((chart) => (
              <ChartCard
                key={chart.id}
                chart={chart}
                isDark={isDark}
                isBusy={isMutating}
                onChangeType={(id, nextType) => void handleChartPatch(id, { chart_type: nextType })}
                onToggleSize={(id, nextSize) => void handleChartPatch(id, { size: nextSize })}
                onChangeTopN={(id, nextTopN) => void handleChartPatch(id, { top_n: nextTopN })}
                onRemove={(id) => void handleRemoveChart(id)}
              />
            ))}
          </div>

          {/* Follow-up editor bar */}
          <form
            onSubmit={(e) => void handleFollowup(e)}
            className="flex flex-col gap-2.5 rounded-2xl border border-slate-200 bg-white p-3.5 shadow-sm sm:flex-row sm:items-center dark:border-slate-700 dark:bg-slate-900"
          >
            <input
              type="text"
              value={followup}
              onChange={(e) => setFollowup(e.target.value)}
              disabled={isMutating}
              placeholder='Ask a follow-up (e.g., "add a chart comparing category columns" or "show only the top 10")...'
              className="flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
            <button
              type="submit"
              disabled={!followup.trim() || isMutating}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
            >
              {isMutating ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Send className="h-4 w-4" />
              )}
              Update dashboard
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
