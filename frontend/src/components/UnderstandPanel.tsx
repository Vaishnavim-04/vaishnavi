import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  Loader2,
  Pencil,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { AgentProgress } from './AgentProgress';
import { PrivacyNotice } from './PrivacyNotice';
import {
  ApiError,
  fetchUnderstanding,
  runUnderstandingAgent,
  saveUnderstandingCorrections,
} from '../lib/api';
import { formatDateTime, formatNumber } from '../lib/format';
import type {
  AgentProgressStep,
  ColumnRole,
  UnderstandingColumn,
  UnderstandingResponse,
} from '../types/dataset';

const ROLE_LABELS: Record<ColumnRole, string> = {
  date: 'Date',
  category: 'Category',
  measure: 'Measure (number)',
  id: 'ID / Identifier',
  text: 'Text',
  free_text: 'Free text',
  name: 'Person name',
  contact: 'Contact (email / phone)',
  address: 'Address',
  boolean: 'Yes / No',
  empty: 'Empty',
};

function getRoleBadgeClass(role: ColumnRole): string {
  switch (role) {
    case 'date':
      return 'bg-violet-50 text-violet-700 border-violet-200 dark:bg-violet-500/15 dark:text-violet-300 dark:border-violet-500/30';
    case 'measure':
      return 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-500/15 dark:text-blue-300 dark:border-blue-500/30';
    case 'category':
      return 'bg-teal-50 text-teal-700 border-teal-200 dark:bg-teal-500/15 dark:text-teal-300 dark:border-teal-500/30';
    case 'id':
      return 'bg-slate-100 text-slate-700 border-slate-300 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-600';
    case 'name':
    case 'contact':
    case 'address':
    case 'free_text':
      return 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-500/15 dark:text-rose-300 dark:border-rose-500/30';
    case 'boolean':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30';
    default:
      return 'bg-slate-50 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700';
  }
}

interface UnderstandPanelProps {
  datasetId: string;
  onCorrectionsChanged?: () => void;
}

export function UnderstandPanel({ datasetId, onCorrectionsChanged }: UnderstandPanelProps) {
  const [data, setData] = useState<UnderstandingResponse | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isRunning, setIsRunning] = useState(false);
  const [progressSteps, setProgressSteps] = useState<AgentProgressStep[]>([]);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [editingCol, setEditingCol] = useState<string | null>(null);
  const [draftRole, setDraftRole] = useState<ColumnRole>('text');
  const [draftDesc, setDraftDesc] = useState('');
  const [draftAllowLabels, setDraftAllowLabels] = useState(false);
  const [pendingAllowWarnCol, setPendingAllowWarnCol] = useState<string | null>(null);
  const [isSavingEdit, setIsSavingEdit] = useState(false);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);

  const loadState = useCallback(async () => {
    setIsLoading(true);
    setErrorMessage(null);
    try {
      const res = await fetchUnderstanding(datasetId);
      setData(res);
    } catch (err) {
      setErrorMessage(
        err instanceof ApiError ? err.message : 'Could not load column details.'
      );
    } finally {
      setIsLoading(false);
    }
  }, [datasetId]);

  useEffect(() => {
    void loadState();
  }, [loadState]);

  const upsertProgress = (incoming: AgentProgressStep) => {
    setProgressSteps((prev) => {
      const idx = prev.findIndex((s) => s.step === incoming.step);
      if (idx === -1) return [...prev, incoming];
      const next = [...prev];
      next[idx] = incoming;
      return next;
    });
  };

  const handleRunAgent = async (force: boolean) => {
    setIsRunning(true);
    setErrorMessage(null);
    setSaveNotice(null);
    setProgressSteps([]);
    try {
      const res = await runUnderstandingAgent(datasetId, force, upsertProgress);
      setData(res);
    } catch (err) {
      setErrorMessage(
        err instanceof ApiError
          ? err.message
          : 'Could not run the Understanding agent right now.'
      );
      setProgressSteps((prev) =>
        prev.map((s) => (s.status === 'running' ? { ...s, status: 'error' } : s))
      );
    } finally {
      setIsRunning(false);
    }
  };

  const startEdit = (col: UnderstandingColumn) => {
    setEditingCol(col.name);
    setDraftRole(col.effective_role);
    setDraftDesc(col.user_description ?? col.ai_meaning ?? '');
    setDraftAllowLabels(Boolean(col.allow_labels));
    setPendingAllowWarnCol(null);
    setSaveNotice(null);
  };

  const handleSaveEdit = async (colName: string) => {
    setIsSavingEdit(true);
    setErrorMessage(null);
    try {
      const updated = await saveUnderstandingCorrections(datasetId, [
        {
          column_name: colName,
          role: draftRole,
          description: draftDesc,
          allow_labels: draftAllowLabels,
        },
      ]);
      setData(updated);
      setEditingCol(null);
      setPendingAllowWarnCol(null);
      setSaveNotice(
        `Saved correction for "${colName}". Cleaning, Chat, and Dashboards will now use this setting.`
      );
      onCorrectionsChanged?.();
    } catch (err) {
      setErrorMessage(
        err instanceof ApiError ? err.message : 'Could not save your correction.'
      );
    } finally {
      setIsSavingEdit(false);
    }
  };

  if (isLoading) {
    return (
      <div className="flex flex-col items-center justify-center rounded-2xl border border-slate-200 bg-white py-14 text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
        <Loader2 className="h-6 w-6 animate-spin text-indigo-500" />
        <p className="mt-3 text-sm">Checking column details...</p>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="rounded-2xl border border-rose-200 bg-rose-50 p-5 text-sm text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200">
        {errorMessage ?? 'Could not load Understanding view.'}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <PrivacyNotice mode="understand" withheldCount={data.privacy_report.samples_withheld_count} />

      {/* Action bar */}
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:flex-row sm:items-center sm:justify-between dark:border-slate-800 dark:bg-slate-900">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-base font-semibold text-slate-900 dark:text-white">
              Data Understanding Agent
            </h3>
            {data.from_cache && data.ai_generated && (
              <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-medium text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
                Saved result reused
              </span>
            )}
            {data.is_stale && (
              <span className="rounded-full bg-amber-50 px-2.5 py-0.5 text-[11px] font-medium text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">
                Data or corrections changed
              </span>
            )}
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {data.ai_generated && data.updated_at
              ? `Last explained ${formatDateTime(data.updated_at)} (model: ${data.model_used}). Your role corrections are always kept and used by the Cleaning tab.`
              : 'Run the Understanding agent to explain what this file appears to be and what each column means.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {data.ai_generated && (
            <button
              type="button"
              disabled={isRunning}
              onClick={() => void handleRunAgent(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isRunning ? 'animate-spin' : ''}`} />
              Re-run AI
            </button>
          )}
          <button
            type="button"
            disabled={isRunning}
            onClick={() => void handleRunAgent(false)}
            className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-indigo-700 disabled:opacity-50"
          >
            {isRunning ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Sparkles className="h-4 w-4" />
            )}
            {data.ai_generated
              ? data.is_stale
                ? 'Update AI explanation'
                : 'View saved AI result'
              : 'Understand my data'}
          </button>
        </div>
      </div>

      {progressSteps.length > 0 && <AgentProgress steps={progressSteps} />}

      {errorMessage && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
          <span>{errorMessage}</span>
        </div>
      )}

      {saveNotice && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-200">
          <Check className="h-4 w-4 shrink-0" />
          <span>{saveNotice}</span>
        </div>
      )}

      {/* AI Summary card (only when real AI output exists!) */}
      {data.ai_generated && data.summary && (
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-semibold text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300">
              {data.domain_guess || 'General table'}
            </span>
            {data.overall_confidence && (
              <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                Confidence: {data.overall_confidence}
              </span>
            )}
          </div>
          <p className="mt-3 text-sm leading-relaxed text-slate-700 dark:text-slate-200">
            {data.summary}
          </p>
        </div>
      )}

      {/* Column roles & meanings */}
      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <h4 className="text-base font-semibold text-slate-900 dark:text-white">
            Columns &amp; roles
          </h4>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Correct any uncertain guess or wrong role below — your corrections immediately guide
            the Cleaning Agent.
          </p>
        </div>

        <div className="divide-y divide-slate-100 dark:divide-slate-800">
          {data.columns.map((col) => {
            const isEditing = editingCol === col.name;
            const roleLabel = ROLE_LABELS[col.effective_role] ?? col.effective_role;
            return (
              <div key={col.name} className="p-4 sm:px-5">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-slate-900 dark:text-white">
                        {col.name}
                      </span>
                      <span
                        className={`rounded-full border px-2.5 py-0.5 text-xs font-medium ${getRoleBadgeClass(col.effective_role)}`}
                      >
                        {roleLabel}
                      </span>
                      {col.user_role && (
                        <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-[10px] font-semibold text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300">
                          Corrected by you
                        </span>
                      )}
                      {!data.ai_generated && !col.user_role && (
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                          Automatic guess (AI not run yet)
                        </span>
                      )}
                      {col.is_uncertain && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">
                          <AlertTriangle className="h-3 w-3" />
                          Uncertain guess
                        </span>
                      )}
                      {col.samples_withheld && (
                        <span
                          className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                          title={col.samples_withheld_reason ?? 'Samples not sent to AI'}
                        >
                          <ShieldCheck className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
                          No samples sent
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                      <span>Type: {col.detected_type}</span>
                      <span>
                        Missing: {formatNumber(col.missing_count)} ({col.missing_percentage.toFixed(1)}%)
                      </span>
                      <span>Unique values: {formatNumber(col.unique_count)}</span>
                    </div>

                    {!isEditing && (
                      <div className="space-y-1 text-sm text-slate-700 dark:text-slate-300">
                        {col.user_description ? (
                          <p>{col.user_description}</p>
                        ) : col.ai_meaning ? (
                          <p>{col.ai_meaning}</p>
                        ) : (
                          <p className="text-xs italic text-slate-400 dark:text-slate-500">
                            No description yet. Run the Understanding agent or click Edit to add
                            your own.
                          </p>
                        )}
                        {col.is_uncertain && col.uncertainty_reason && (
                          <p className="text-xs text-amber-700 dark:text-amber-300">
                            Why uncertain: {col.uncertainty_reason}
                          </p>
                        )}
                      </div>
                    )}
                  </div>

                  {!isEditing && (
                    <button
                      type="button"
                      onClick={() => startEdit(col)}
                      className="inline-flex shrink-0 items-center gap-1.5 self-start rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                      Edit
                    </button>
                  )}
                </div>

                {isEditing && (
                  <div className="mt-3 space-y-3 rounded-xl border border-indigo-200 bg-indigo-50/40 p-4 dark:border-indigo-800/60 dark:bg-indigo-950/25">
                    <div className="grid gap-3 sm:grid-cols-3">
                      <label className="space-y-1 text-xs font-medium text-slate-700 dark:text-slate-300">
                        Column role
                        <select
                          value={draftRole}
                          onChange={(e) => setDraftRole(e.target.value as ColumnRole)}
                          className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                        >
                          {data.valid_roles.map((role) => (
                            <option key={role} value={role}>
                              {ROLE_LABELS[role] ?? role}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="space-y-1 text-xs font-medium text-slate-700 sm:col-span-2 dark:text-slate-300">
                        Plain-language meaning (optional)
                        <input
                          type="text"
                          value={draftDesc}
                          onChange={(e) => setDraftDesc(e.target.value)}
                          placeholder="Describe what this column represents"
                          className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                        />
                      </label>
                    </div>

                    {(col.is_name_flagged || draftRole === 'name') && (
                      <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50/70 p-3 dark:border-amber-800/60 dark:bg-amber-950/30">
                        <label className="flex cursor-pointer items-start gap-2.5 text-xs text-slate-800 dark:text-slate-100">
                          <input
                            type="checkbox"
                            checked={draftAllowLabels}
                            onChange={(e) => {
                              if (e.target.checked) {
                                setPendingAllowWarnCol(col.name);
                              } else {
                                setDraftAllowLabels(false);
                                setPendingAllowWarnCol(null);
                              }
                            }}
                            className="mt-0.5 h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                          />
                          <span>
                            <strong className="font-semibold">
                              Not personal — allow labels in Chat &amp; charts
                            </strong>
                            <span className="block text-[11px] text-slate-600 dark:text-slate-300">
                              Kept masked by default. Emails, phone numbers, and street addresses
                              remain masked even if enabled.
                            </span>
                          </span>
                        </label>

                        {pendingAllowWarnCol === col.name && !draftAllowLabels && (
                          <div className="space-y-2 rounded-lg border border-amber-300 bg-white p-3 text-xs text-amber-900 dark:border-amber-700 dark:bg-slate-900 dark:text-amber-200">
                            <p>
                              <strong>Warning:</strong> If you enable this, values from “{col.name}”
                              will be sent as labels to Gemini in Chat and Dashboard summaries. Only
                              enable this if the column contains non-personal labels (not people’s
                              names). Emails and phone numbers will still be masked.
                            </p>
                            <div className="flex items-center justify-end gap-2">
                              <button
                                type="button"
                                onClick={() => setPendingAllowWarnCol(null)}
                                className="rounded-lg border border-slate-300 px-2.5 py-1 font-medium text-slate-700 dark:border-slate-600 dark:text-slate-200"
                              >
                                Keep masked
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setDraftAllowLabels(true);
                                  setPendingAllowWarnCol(null);
                                }}
                                className="rounded-lg bg-amber-600 px-2.5 py-1 font-medium text-white hover:bg-amber-700"
                              >
                                Allow labels
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setEditingCol(null)}
                        disabled={isSavingEdit}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200"
                      >
                        <X className="h-3.5 w-3.5" />
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleSaveEdit(col.name)}
                        disabled={isSavingEdit}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
                      >
                        {isSavingEdit ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Check className="h-3.5 w-3.5" />
                        )}
                        Save correction
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
