import { useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  BarChart3,
  Clock,
  Eye,
  FileSpreadsheet,
  FileText,
  Loader2,
  MessageSquare,
  Trash2,
  Upload,
} from 'lucide-react';
import { DatasetWorkspace } from '../components/DatasetWorkspace';
import {
  ApiError,
  deleteChatSession,
  deleteSavedDashboard,
  deleteSavedReport,
  deleteUploadById,
  fetchUploadDetail,
} from '../lib/api';
import { formatDateTime, formatFileSize, formatNumber } from '../lib/format';
import type {
  ChatSessionSummary,
  DashboardSummary,
  DatasetDetail,
  DatasetSummary,
  ReportSummary,
} from '../types/dataset';

interface HistoryPageProps {
  items: DatasetSummary[];
  chatSessions: ChatSessionSummary[];
  dashboards: DashboardSummary[];
  reports: ReportSummary[];
  isLoading: boolean;
  errorMessage: string | null;
  onRefresh: () => void;
  onDeleted: (id: string) => void;
  onChatDeleted: (sessionId: string) => void;
  onDashboardDeleted: (dashboardId: string) => void;
  onReportDeleted: (reportId: string) => void;
  onReopenChat: (sessionId: string) => void;
  onReopenDashboard: (dashboardId: string) => void;
  onReopenReport: (reportId: string) => void;
  onGoToUpload: () => void;
}

export function HistoryPage({
  items,
  chatSessions,
  dashboards,
  reports,
  isLoading,
  errorMessage,
  onRefresh,
  onDeleted,
  onChatDeleted,
  onDashboardDeleted,
  onReportDeleted,
  onReopenChat,
  onReopenDashboard,
  onReopenReport,
  onGoToUpload,
}: HistoryPageProps) {
  const [selectedTab, setSelectedTab] = useState<'files' | 'chats' | 'dashboards' | 'reports'>('files');
  const [selectedDetail, setSelectedDetail] = useState<DatasetDetail | null>(null);
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [confirmDeleteChatId, setConfirmDeleteChatId] = useState<string | null>(null);
  const [deletingChatId, setDeletingChatId] = useState<string | null>(null);
  const [confirmDeleteDashId, setConfirmDeleteDashId] = useState<string | null>(null);
  const [deletingDashId, setDeletingDashId] = useState<string | null>(null);
  const [confirmDeleteReportId, setConfirmDeleteReportId] = useState<string | null>(null);
  const [deletingReportId, setDeletingReportId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const handleOpenPreview = async (datasetId: string) => {
    setLoadingId(datasetId);
    setActionError(null);
    try {
      const detail = await fetchUploadDetail(datasetId);
      setSelectedDetail(detail);
    } catch (err) {
      setActionError(
        err instanceof ApiError
          ? err.message
          : 'Could not open that file preview. Please try again.'
      );
    } finally {
      setLoadingId(null);
    }
  };

  const handleConfirmDelete = async (datasetId: string) => {
    setDeletingId(datasetId);
    setActionError(null);
    try {
      await deleteUploadById(datasetId);
      setConfirmDeleteId(null);
      if (selectedDetail?.id === datasetId) {
        setSelectedDetail(null);
      }
      onDeleted(datasetId);
    } catch (err) {
      setActionError(
        err instanceof ApiError ? err.message : 'Could not delete that file. Please try again.'
      );
    } finally {
      setDeletingId(null);
    }
  };

  const handleConfirmDeleteChat = async (sessionId: string) => {
    setDeletingChatId(sessionId);
    setActionError(null);
    try {
      await deleteChatSession(sessionId);
      setConfirmDeleteChatId(null);
      onChatDeleted(sessionId);
    } catch (err) {
      setActionError(
        err instanceof ApiError ? err.message : 'Could not delete that chat. Please try again.'
      );
    } finally {
      setDeletingChatId(null);
    }
  };

  const handleConfirmDeleteDash = async (dashboardId: string) => {
    setDeletingDashId(dashboardId);
    setActionError(null);
    try {
      await deleteSavedDashboard(dashboardId);
      setConfirmDeleteDashId(null);
      onDashboardDeleted(dashboardId);
    } catch (err) {
      setActionError(
        err instanceof ApiError ? err.message : 'Could not delete that dashboard.'
      );
    } finally {
      setDeletingDashId(null);
    }
  };

  const handleConfirmDeleteReport = async (reportId: string) => {
    setDeletingReportId(reportId);
    setActionError(null);
    try {
      await deleteSavedReport(reportId);
      setConfirmDeleteReportId(null);
      onReportDeleted(reportId);
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : 'Could not delete that report.');
    } finally {
      setDeletingReportId(null);
    }
  };

  if (selectedDetail) {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            History
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Reopened directly from your untouched original upload.
          </p>
        </div>
        <DatasetWorkspace
          dataset={selectedDetail}
          onBack={() => setSelectedDetail(null)}
          backLabel="Back to History"
          onDatasetUpdated={(updated) => {
            setSelectedDetail(updated);
            onRefresh();
          }}
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            History
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Reopen uploaded files or resume saved chats anytime.
          </p>
        </div>
        {items.length > 0 && (
          <button
            type="button"
            onClick={onGoToUpload}
            className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-indigo-700"
          >
            <Upload className="h-4 w-4" />
            Upload file
          </button>
        )}
      </div>

      {/* Switcher */}
      <div className="flex flex-wrap gap-1 rounded-2xl border border-slate-200 bg-white p-1 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <button
          type="button"
          onClick={() => setSelectedTab('files')}
          className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-medium transition-colors ${
            selectedTab === 'files'
              ? 'bg-indigo-600 text-white'
              : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
          }`}
        >
          <FileSpreadsheet className="h-4 w-4" />
          Uploaded files ({items.length})
        </button>
        <button
          type="button"
          onClick={() => setSelectedTab('chats')}
          className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-medium transition-colors ${
            selectedTab === 'chats'
              ? 'bg-indigo-600 text-white'
              : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
          }`}
        >
          <MessageSquare className="h-4 w-4" />
          Saved chats ({chatSessions.length})
        </button>
        <button
          type="button"
          onClick={() => setSelectedTab('dashboards')}
          className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-medium transition-colors ${
            selectedTab === 'dashboards'
              ? 'bg-indigo-600 text-white'
              : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
          }`}
        >
          <BarChart3 className="h-4 w-4" />
          Saved dashboards ({dashboards.length})
        </button>
        <button
          type="button"
          onClick={() => setSelectedTab('reports')}
          className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-medium transition-colors ${
            selectedTab === 'reports'
              ? 'bg-indigo-600 text-white'
              : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
          }`}
        >
          <FileText className="h-4 w-4" />
          Saved reports ({reports.length})
        </button>
      </div>

      {(errorMessage || actionError) && (
        <div
          role="alert"
          className="flex items-start justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/50 dark:text-rose-200"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle className="mt-0.5 h-4.5 w-4.5 shrink-0 text-rose-600 dark:text-rose-400" />
            <span>{actionError ?? errorMessage}</span>
          </div>
          {errorMessage && (
            <button
              type="button"
              onClick={onRefresh}
              className="shrink-0 text-xs font-semibold underline hover:no-underline"
            >
              Retry
            </button>
          )}
        </div>
      )}

      {isLoading ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-slate-200 bg-white py-16 text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
          <Loader2 className="h-6 w-6 animate-spin text-indigo-500" />
          <p className="mt-3 text-sm">Loading history...</p>
        </div>
      ) : selectedTab === 'files' ? (
        items.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-16 text-center dark:border-slate-700 dark:bg-slate-900">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-slate-100 text-slate-400 dark:bg-slate-800 dark:text-slate-500">
              <Clock className="h-7 w-7" />
            </div>
            <h2 className="mt-4 text-lg font-semibold text-slate-900 dark:text-white">
              No files uploaded yet
            </h2>
            <p className="mx-auto mt-1.5 max-w-sm text-sm text-slate-500 dark:text-slate-400">
              When you upload a CSV or Excel file, its details will appear here so you can reopen
              or manage it anytime.
            </p>
            <button
              type="button"
              onClick={onGoToUpload}
              className="mt-6 inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-indigo-700"
            >
              <Upload className="h-4 w-4" />
              Upload your first file
            </button>
          </div>
        ) : (
          <div className="space-y-3">
            {items
            .slice()
            .sort((a, b) => b.uploaded_at.localeCompare(a.uploaded_at))
            .map((item) => {
              const hasNotices =
                item.mixed_column_count > 0 ||
                item.empty_column_count > 0 ||
                item.duplicate_row_count > 0;
              const isConfirming = confirmDeleteId === item.id;

              return (
                <div
                  key={item.id}
                  className="flex flex-col gap-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm transition-colors hover:border-slate-300 sm:flex-row sm:items-center sm:justify-between sm:p-5 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-slate-700"
                >
                  <div className="flex min-w-0 items-start gap-3.5">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-400">
                      <FileSpreadsheet className="h-5 w-5" />
                    </div>
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="truncate text-sm font-semibold text-slate-900 dark:text-white">
                          {item.original_filename}
                        </h3>
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold uppercase text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                          {item.file_type}
                        </span>
                        {item.sheet_name && (
                          <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
                            {item.sheet_name}
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                        <span>{formatNumber(item.row_count)} rows</span>
                        <span>{formatNumber(item.column_count)} columns</span>
                        <span>{formatNumber(item.missing_cell_count)} missing</span>
                        <span>{formatFileSize(item.file_size_bytes)}</span>
                        <span>{formatDateTime(item.uploaded_at)}</span>
                      </div>
                      {hasNotices && (
                        <div className="flex flex-wrap items-center gap-2 pt-0.5 text-[11px] text-amber-700 dark:text-amber-300">
                          <span className="inline-flex items-center gap-1">
                            <AlertTriangle className="h-3 w-3" />
                            {[
                              item.duplicate_row_count > 0
                                ? `${formatNumber(item.duplicate_row_count)} duplicate ${item.duplicate_row_count === 1 ? 'row' : 'rows'}`
                                : null,
                              item.empty_column_count > 0
                                ? `${item.empty_column_count} empty ${item.empty_column_count === 1 ? 'column' : 'columns'}`
                                : null,
                              item.mixed_column_count > 0
                                ? `${item.mixed_column_count} mixed-type ${item.mixed_column_count === 1 ? 'column' : 'columns'}`
                                : null,
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-2 self-end sm:self-center">
                    {isConfirming ? (
                      <>
                        <span className="text-xs text-slate-500 dark:text-slate-400">Remove?</span>
                        <button
                          type="button"
                          onClick={() => handleConfirmDelete(item.id)}
                          disabled={deletingId === item.id}
                          className="inline-flex items-center gap-1 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-rose-700 disabled:opacity-50"
                        >
                          {deletingId === item.id && <Loader2 className="h-3 w-3 animate-spin" />}
                          Delete
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          disabled={deletingId === item.id}
                          className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                        >
                          Cancel
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => handleOpenPreview(item.id)}
                          disabled={loadingId === item.id}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                        >
                          {loadingId === item.id ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Eye className="h-3.5 w-3.5" />
                          )}
                          Open
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(item.id)}
                          className="rounded-xl border border-transparent p-2 text-slate-400 transition-colors hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40 dark:hover:text-rose-400"
                          aria-label={`Delete ${item.original_filename}`}
                          title="Delete file from History"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )
      ) : selectedTab === 'chats' ? (
        chatSessions.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-16 text-center dark:border-slate-700 dark:bg-slate-900">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-slate-100 text-slate-400 dark:bg-slate-800 dark:text-slate-500">
            <MessageSquare className="h-7 w-7" />
          </div>
          <h2 className="mt-4 text-lg font-semibold text-slate-900 dark:text-white">
            No saved chats yet
          </h2>
          <p className="mx-auto mt-1.5 max-w-sm text-sm text-slate-500 dark:text-slate-400">
            Ask a question in the Chat section and your conversations will be saved here so you
            can reopen them anytime.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {chatSessions
            .slice()
            .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
            .map((chat) => {
            const isConfirming = confirmDeleteChatId === chat.id;
            return (
              <div
                key={chat.id}
                className="flex flex-col gap-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:flex-row sm:items-center sm:justify-between sm:p-5 dark:border-slate-800 dark:bg-slate-900"
              >
                <div className="flex min-w-0 items-start gap-3.5">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-400">
                    <MessageSquare className="h-5 w-5" />
                  </div>
                  <div className="min-w-0 space-y-1">
                    <h3 className="truncate text-sm font-semibold text-slate-900 dark:text-white">
                      {chat.title}
                    </h3>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                      <span>{chat.original_filename}</span>
                      <span>
                        {chat.version_number === 0
                          ? 'Original file'
                          : `Cleaned copy ${chat.version_number}`}
                      </span>
                      {chat.message_count !== undefined && (
                        <span>
                          {chat.message_count}{' '}
                          {chat.message_count === 1 ? 'message' : 'messages'}
                        </span>
                      )}
                      <span>Updated {formatDateTime(chat.updated_at)}</span>
                    </div>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-2 self-end sm:self-center">
                  {isConfirming ? (
                    <>
                      <span className="text-xs text-slate-500 dark:text-slate-400">Remove?</span>
                      <button
                        type="button"
                        onClick={() => void handleConfirmDeleteChat(chat.id)}
                        disabled={deletingChatId === chat.id}
                        className="inline-flex items-center gap-1 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-rose-700 disabled:opacity-50"
                      >
                        {deletingChatId === chat.id && (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        )}
                        Delete
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteChatId(null)}
                        disabled={deletingChatId === chat.id}
                        className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                      >
                        Cancel
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => onReopenChat(chat.id)}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                      >
                        <MessageSquare className="h-3.5 w-3.5" />
                        Reopen
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteChatId(chat.id)}
                        className="rounded-xl border border-transparent p-2 text-slate-400 transition-colors hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40 dark:hover:text-rose-400"
                        aria-label={`Delete chat ${chat.title}`}
                        title="Delete saved chat"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )
      ) : selectedTab === 'dashboards' ? (
        dashboards.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-16 text-center dark:border-slate-700 dark:bg-slate-900">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-slate-100 text-slate-400 dark:bg-slate-800 dark:text-slate-500">
            <BarChart3 className="h-7 w-7" />
          </div>
          <h2 className="mt-4 text-lg font-semibold text-slate-900 dark:text-white">
            No saved dashboards yet
          </h2>
          <p className="mx-auto mt-1.5 max-w-sm text-sm text-slate-500 dark:text-slate-400">
            Build a dashboard in the Dashboards section and it will appear here so you can reopen
            or delete it anytime.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {dashboards
            .slice()
            .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
            .map((dash) => {
            const isConfirming = confirmDeleteDashId === dash.id;
            return (
              <div
                key={dash.id}
                className="flex flex-col gap-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:flex-row sm:items-center sm:justify-between sm:p-5 dark:border-slate-800 dark:bg-slate-900"
              >
                <div className="flex min-w-0 items-start gap-3.5">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-400">
                    <BarChart3 className="h-5 w-5" />
                  </div>
                  <div className="min-w-0 space-y-1">
                    <h3 className="truncate text-sm font-semibold text-slate-900 dark:text-white">
                      {dash.title}
                    </h3>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                      <span>{dash.original_filename}</span>
                      <span>
                        {dash.version_number === 0
                          ? 'Original file'
                          : `Cleaned copy ${dash.version_number}`}
                      </span>
                      <span>{dash.kpi_count} KPIs</span>
                      <span>{dash.chart_count} charts</span>
                      <span>Updated {formatDateTime(dash.updated_at)}</span>
                    </div>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-2 self-end sm:self-center">
                  {isConfirming ? (
                    <>
                      <span className="text-xs text-slate-500 dark:text-slate-400">Remove?</span>
                      <button
                        type="button"
                        onClick={() => void handleConfirmDeleteDash(dash.id)}
                        disabled={deletingDashId === dash.id}
                        className="inline-flex items-center gap-1 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-rose-700 disabled:opacity-50"
                      >
                        {deletingDashId === dash.id && (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        )}
                        Delete
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteDashId(null)}
                        disabled={deletingDashId === dash.id}
                        className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                      >
                        Cancel
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => onReopenDashboard(dash.id)}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                      >
                        <BarChart3 className="h-3.5 w-3.5" />
                        Reopen
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteDashId(dash.id)}
                        className="rounded-xl border border-transparent p-2 text-slate-400 transition-colors hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40 dark:hover:text-rose-400"
                        aria-label={`Delete dashboard ${dash.title}`}
                        title="Delete saved dashboard"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )
      ) : reports.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-16 text-center dark:border-slate-700 dark:bg-slate-900">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-slate-100 text-slate-400 dark:bg-slate-800 dark:text-slate-500">
            <FileText className="h-7 w-7" />
          </div>
          <h2 className="mt-4 text-lg font-semibold text-slate-900 dark:text-white">
            No saved reports yet
          </h2>
          <p className="mx-auto mt-1.5 max-w-sm text-sm text-slate-500 dark:text-slate-400">
            Generate a report in the Reports section and it will appear here so you can reopen,
            download, or delete it anytime.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {reports
            .slice()
            .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
            .map((rep) => {
            const isConfirming = confirmDeleteReportId === rep.id;
            const statusLabel = rep.status_outdated
              ? 'Outdated'
              : rep.verification_status === 'fully_verified'
                ? 'Fully verified'
                : 'Needs review';
            return (
              <div
                key={rep.id}
                className="flex flex-col gap-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:flex-row sm:items-center sm:justify-between sm:p-5 dark:border-slate-800 dark:bg-slate-900"
              >
                <div className="flex min-w-0 items-start gap-3.5">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-400">
                    <FileText className="h-5 w-5" />
                  </div>
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="truncate text-sm font-semibold text-slate-900 dark:text-white">
                        {rep.title}
                      </h3>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                          !rep.status_outdated && rep.verification_status === 'fully_verified'
                            ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300'
                            : 'bg-amber-50 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300'
                        }`}
                      >
                        {statusLabel}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                      <span>{rep.original_filename}</span>
                      <span>
                        {rep.version_number === 0
                          ? 'Original file'
                          : `Cleaned copy ${rep.version_number}`}
                      </span>
                      <span>Updated {formatDateTime(rep.updated_at)}</span>
                    </div>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-2 self-end sm:self-center">
                  {isConfirming ? (
                    <>
                      <span className="text-xs text-slate-500 dark:text-slate-400">Remove?</span>
                      <button
                        type="button"
                        onClick={() => void handleConfirmDeleteReport(rep.id)}
                        disabled={deletingReportId === rep.id}
                        className="inline-flex items-center gap-1 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-rose-700 disabled:opacity-50"
                      >
                        {deletingReportId === rep.id && (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        )}
                        Delete
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteReportId(null)}
                        disabled={deletingReportId === rep.id}
                        className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                      >
                        Cancel
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => onReopenReport(rep.id)}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                      >
                        <FileText className="h-3.5 w-3.5" />
                        Reopen
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteReportId(rep.id)}
                        className="rounded-xl border border-transparent p-2 text-slate-400 transition-colors hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40 dark:hover:text-rose-400"
                        aria-label={`Delete report ${rep.title}`}
                        title="Delete saved report"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
