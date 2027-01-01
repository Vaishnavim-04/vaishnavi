import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Check,
  Download,
  Eye,
  History,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Undo2,
} from 'lucide-react';
import { AgentProgress } from './AgentProgress';
import { PrivacyNotice } from './PrivacyNotice';
import {
  ApiError,
  applyCleaningActions,
  fetchCleaningState,
  getCleaningDownloadUrl,
  previewCleaningActions,
  runCleaningAgent,
  undoCleaningStep,
} from '../lib/api';
import { formatDateTime, formatNumber } from '../lib/format';
import type {
  AgentProgressStep,
  CellValue,
  CleaningIssue,
  CleaningPreviewResponse,
  CleaningStateResponse,
  SelectedCleaningAction,
} from '../types/dataset';

function formatCellValue(val: CellValue): string {
  if (val === null || val === undefined) return 'Empty';
  if (typeof val === 'boolean') return val ? 'Yes' : 'No';
  return String(val);
}

const ISSUE_TYPE_LABEL: Record<CleaningIssue['issue_type'], string> = {
  duplicate_rows: 'Duplicate rows',
  missing_values: 'Missing values',
  inconsistent_text: 'Spelling & casing',
  wrong_type: 'Wrong data type',
  invalid_dates: 'Invalid dates',
  possible_outliers: 'Unusually high values',
};

const PAIR_KIND_LABEL = {
  whitespace: 'Extra spaces',
  case: 'Capitalization',
  spelling: 'Similar spelling',
};

interface CleanPanelProps {
  datasetId: string;
  refreshTrigger?: number;
}

export function CleanPanel({ datasetId, refreshTrigger = 0 }: CleanPanelProps) {
  const [state, setState] = useState<CleaningStateResponse | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isRunningAi, setIsRunningAi] = useState(false);
  const [progressSteps, setProgressSteps] = useState<AgentProgressStep[]>([]);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  // NOTHING is selected by default!
  // issue_id -> selected action_type (empty string / missing = leave unchanged)
  const [selectedOptions, setSelectedOptions] = useState<Record<string, string>>({});
  // issue_id -> set of approved pair_ids (all unchecked by default!)
  const [approvedPairs, setApprovedPairs] = useState<Record<string, string[]>>({});

  const [preview, setPreview] = useState<CleaningPreviewResponse | null>(null);
  const [isPreviewing, setIsPreviewing] = useState(false);
  const [isApplying, setIsApplying] = useState(false);
  const [isUndoing, setIsUndoing] = useState(false);

  const loadState = useCallback(async () => {
    setIsLoading(true);
    setErrorMessage(null);
    try {
      const res = await fetchCleaningState(datasetId);
      setState(res);
      // Always reset selections to empty (never auto-select anything!)
      setSelectedOptions({});
      setApprovedPairs({});
      setPreview(null);
    } catch (err) {
      setErrorMessage(
        err instanceof ApiError ? err.message : 'Could not scan this file for issues.'
      );
    } finally {
      setIsLoading(false);
    }
  }, [datasetId]);

  useEffect(() => {
    void loadState();
  }, [loadState, refreshTrigger]);

  const upsertProgress = (incoming: AgentProgressStep) => {
    setProgressSteps((prev) => {
      const idx = prev.findIndex((s) => s.step === incoming.step);
      if (idx === -1) return [...prev, incoming];
      const next = [...prev];
      next[idx] = incoming;
      return next;
    });
  };

  const handleRunAi = async (force: boolean) => {
    setIsRunningAi(true);
    setErrorMessage(null);
    setStatusMessage(null);
    setProgressSteps([]);
    try {
      const res = await runCleaningAgent(datasetId, force, upsertProgress);
      setState(res);
    } catch (err) {
      setErrorMessage(
        err instanceof ApiError
          ? err.message
          : 'Could not get AI explanations right now. Automatic checks and manual cleaning still work normally.'
      );
      setProgressSteps((prev) =>
        prev.map((s) => (s.status === 'running' ? { ...s, status: 'error' } : s))
      );
    } finally {
      setIsRunningAi(false);
    }
  };

  const togglePair = (issueId: string, pairId: string) => {
    setPreview(null);
    setApprovedPairs((prev) => {
      const current = new Set(prev[issueId] ?? []);
      if (current.has(pairId)) {
        current.delete(pairId);
      } else {
        current.add(pairId);
      }
      return { ...prev, [issueId]: Array.from(current) };
    });
  };

  const selectIssueOption = (issueId: string, actionType: string) => {
    setPreview(null);
    setSelectedOptions((prev) => {
      if (!actionType) {
        const next = { ...prev };
        delete next[issueId];
        return next;
      }
      return { ...prev, [issueId]: actionType };
    });
  };

  const selectedActions = useMemo<SelectedCleaningAction[]>(() => {
    if (!state) return [];
    const actions: SelectedCleaningAction[] = [];
    for (const issue of state.issues) {
      if (issue.issue_type === 'inconsistent_text') {
        const pairs = approvedPairs[issue.issue_id] ?? [];
        if (pairs.length > 0) {
          actions.push({
            issue_id: issue.issue_id,
            action_type: 'apply_spelling_pairs',
            approved_pair_ids: pairs,
          });
        }
      } else {
        const chosen = selectedOptions[issue.issue_id];
        if (chosen) {
          actions.push({
            issue_id: issue.issue_id,
            action_type: chosen,
          });
        }
      }
    }
    return actions;
  }, [state, selectedOptions, approvedPairs]);

  const handlePreview = async () => {
    if (selectedActions.length === 0) return;
    setIsPreviewing(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const res = await previewCleaningActions(datasetId, selectedActions);
      setPreview(res);
    } catch (err) {
      setErrorMessage(
        err instanceof ApiError ? err.message : 'Could not build the before/after preview.'
      );
    } finally {
      setIsPreviewing(false);
    }
  };

  const handleApply = async () => {
    if (selectedActions.length === 0) return;
    setIsApplying(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const res = await applyCleaningActions(datasetId, selectedActions);
      setState(res);
      setSelectedOptions({});
      setApprovedPairs({});
      setPreview(null);
      setStatusMessage(
        `Saved approved changes to a new copy (version ${res.version_number}). Your original file is untouched.`
      );
    } catch (err) {
      setErrorMessage(
        err instanceof ApiError ? err.message : 'Could not apply the selected fixes.'
      );
    } finally {
      setIsApplying(false);
    }
  };

  const handleUndo = async () => {
    setIsUndoing(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const res = await undoCleaningStep(datasetId);
      setState(res);
      setSelectedOptions({});
      setApprovedPairs({});
      setPreview(null);
      setStatusMessage(
        res.version_number === 0
          ? 'Undid the last change and returned to the untouched original file.'
          : `Undid the last change. Now viewing cleaned copy ${res.version_number}.`
      );
    } catch (err) {
      setErrorMessage(
        err instanceof ApiError ? err.message : 'Could not undo the last change.'
      );
    } finally {
      setIsUndoing(false);
    }
  };

  if (isLoading) {
    return (
      <div className="flex flex-col items-center justify-center rounded-2xl border border-slate-200 bg-white py-14 text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
        <Loader2 className="h-6 w-6 animate-spin text-indigo-500" />
        <p className="mt-3 text-sm">Scanning your file for issues...</p>
      </div>
    );
  }

  if (!state) {
    return (
      <div className="rounded-2xl border border-rose-200 bg-rose-50 p-5 text-sm text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200">
        {errorMessage ?? 'Could not load cleaning tools.'}
      </div>
    );
  }

  const activeCorrectionEntries = Object.entries(state.active_role_corrections);

  return (
    <div className="space-y-5">
      {/* Top version, Undo & Download bar */}
      <div className="flex flex-col gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm lg:flex-row lg:items-center lg:justify-between dark:border-slate-800 dark:bg-slate-900">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-base font-semibold text-slate-900 dark:text-white">
              Data Cleaning Agent
            </h3>
            <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-300">
              {state.version_number === 0
                ? 'Original file'
                : `Cleaned copy ${state.version_number}`}
            </span>
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
              <ShieldCheck className="h-3 w-3" />
              Original untouched
            </span>
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
            <span>{formatNumber(state.metrics.row_count)} rows</span>
            <span>{formatNumber(state.metrics.column_count)} columns</span>
            <span>{formatNumber(state.metrics.missing_cell_count)} missing cells</span>
            <span>{formatNumber(state.metrics.duplicate_row_count)} duplicate rows</span>
          </div>
          <p className="text-[11px] text-slate-400 dark:text-slate-500">
            Downloads protect text cells from running as spreadsheet formulas while keeping real
            numbers (like -50) unchanged.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={!state.can_undo || isUndoing}
            onClick={() => void handleUndo()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            {isUndoing ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Undo2 className="h-3.5 w-3.5" />
            )}
            Undo last step
          </button>
          <a
            href={getCleaningDownloadUrl(datasetId, 'csv')}
            download
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            <Download className="h-3.5 w-3.5" />
            CSV
          </a>
          <a
            href={getCleaningDownloadUrl(datasetId, 'xlsx')}
            download
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            <Download className="h-3.5 w-3.5" />
            Excel
          </a>
        </div>
      </div>

      {activeCorrectionEntries.length > 0 && (
        <div className="rounded-xl border border-indigo-200 bg-indigo-50/50 px-4 py-2.5 text-xs text-indigo-800 dark:border-indigo-800/60 dark:bg-indigo-950/30 dark:text-indigo-200">
          Using your column role corrections:{' '}
          {activeCorrectionEntries.map(([col, role]) => `"${col}" → ${role.replace('_', ' ')}`).join(', ')}.
        </div>
      )}

      {/* Optional AI explanation trigger + Privacy disclosure */}
      <PrivacyNotice mode="clean" />

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-5 py-3.5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="text-xs text-slate-600 dark:text-slate-300">
          {state.ai_explanations?.overview ? (
            <span>
              <strong className="font-semibold text-slate-900 dark:text-white">AI note:</strong>{' '}
              {state.ai_explanations.overview}{' '}
              {state.ai_explanations.from_cache && (
                <span className="ml-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
                  Saved result reused
                </span>
              )}
            </span>
          ) : (
            <span>
              All issue counts below are calculated directly from your file. Optionally add
              plain-language AI notes for review.
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          {state.ai_explanations && (
            <button
              type="button"
              disabled={isRunningAi}
              onClick={() => void handleRunAi(true)}
              className="inline-flex items-center gap-1 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <RefreshCw className={`h-3 w-3 ${isRunningAi ? 'animate-spin' : ''}`} />
              Re-run AI
            </button>
          )}
          <button
            type="button"
            disabled={isRunningAi || state.issues.length === 0}
            onClick={() => void handleRunAi(false)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
          >
            {isRunningAi ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Sparkles className="h-3.5 w-3.5" />
            )}
            {state.ai_explanations ? 'Refresh notes' : 'Get AI explanations'}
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

      {statusMessage && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-200">
          <Check className="h-4 w-4 shrink-0" />
          <span>{statusMessage}</span>
        </div>
      )}

      {/* Detected issues — NOTHING selected by default! */}
      {state.issues.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white px-6 py-12 text-center dark:border-slate-800 dark:bg-slate-900">
          <Check className="mx-auto h-8 w-8 text-emerald-500" />
          <h4 className="mt-3 text-base font-semibold text-slate-900 dark:text-white">
            No issues detected in this version
          </h4>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            No missing values, duplicates, spelling mismatches, wrong types, invalid dates, or
            unusually high values were found based on the current column roles.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
            <span>
              {state.issues.length} {state.issues.length === 1 ? 'item' : 'items'} to review —
              nothing is selected or changed until you choose and approve.
            </span>
          </div>

          {state.issues.map((issue) => {
            const aiNote = state.ai_explanations?.by_issue_id[issue.issue_id];
            const chosenAction = selectedOptions[issue.issue_id] ?? '';
            const chosenPairs = new Set(approvedPairs[issue.issue_id] ?? []);

            return (
              <div
                key={issue.issue_id}
                className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                        {ISSUE_TYPE_LABEL[issue.issue_type]}
                      </span>
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                          issue.severity === 'optional'
                            ? 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                            : 'bg-amber-50 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300'
                        }`}
                      >
                        {issue.severity === 'optional'
                          ? 'Optional — review carefully'
                          : 'Review before changing'}
                      </span>
                      {issue.role_source === 'user' && (
                        <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-[10px] font-semibold text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300">
                          Based on your role correction
                        </span>
                      )}
                    </div>
                    <h4 className="text-base font-semibold text-slate-900 dark:text-white">
                      {issue.title}
                    </h4>
                  </div>
                  <div className="rounded-xl bg-slate-50 px-3 py-1.5 text-xs font-semibold tabular-nums text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                    {formatNumber(issue.rows_affected)}{' '}
                    {issue.rows_affected === 1 ? 'row' : 'rows'} affected
                  </div>
                </div>

                <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
                  {aiNote?.plain_reason ?? issue.reason}
                </p>

                <div className="mt-3 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 text-xs text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <div className="space-y-0.5">
                    <div>{issue.warning}</div>
                    {aiNote?.review_guidance && (
                      <div className="text-amber-800/90 dark:text-amber-200/80">
                        {aiNote.review_guidance}
                      </div>
                    )}
                  </div>
                </div>

                {/* Spelling / case: approve or reject EVERY old -> new pair individually! */}
                {issue.issue_type === 'inconsistent_text' ? (
                  <div className="mt-4 space-y-2">
                    <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Approve or reject each pair individually (all start unchecked):
                    </div>
                    <div className="space-y-1.5">
                      {issue.spelling_pairs.map((pair) => {
                        const checked = chosenPairs.has(pair.pair_id);
                        return (
                          <label
                            key={pair.pair_id}
                            className={`flex cursor-pointer flex-wrap items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-sm transition-colors ${
                              checked
                                ? 'border-indigo-400 bg-indigo-50/60 dark:border-indigo-500 dark:bg-indigo-500/10'
                                : 'border-slate-200 bg-slate-50/60 hover:border-slate-300 dark:border-slate-700 dark:bg-slate-800/40'
                            }`}
                          >
                            <span className="flex items-center gap-2.5">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => togglePair(issue.issue_id, pair.pair_id)}
                                className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                              />
                              <code className="rounded bg-white px-1.5 py-0.5 text-xs text-rose-700 dark:bg-slate-900 dark:text-rose-300">
                                {JSON.stringify(pair.old_value)}
                              </code>
                              <ArrowRight className="h-3.5 w-3.5 text-slate-400" />
                              <code className="rounded bg-white px-1.5 py-0.5 text-xs text-emerald-700 dark:bg-slate-900 dark:text-emerald-300">
                                {JSON.stringify(pair.new_value)}
                              </code>
                            </span>
                            <span className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                              <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-medium dark:bg-slate-900">
                                {PAIR_KIND_LABEL[pair.kind]}
                              </span>
                              <span>
                                {formatNumber(pair.affected_rows)}{' '}
                                {pair.affected_rows === 1 ? 'row' : 'rows'}
                              </span>
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                ) : (
                  /* Radio choices starting at "Leave unchanged" (nothing selected by default!) */
                  <div className="mt-4 space-y-2">
                    <label className="flex cursor-pointer items-center gap-2.5 rounded-xl border border-slate-200 px-3.5 py-2 text-sm text-slate-700 dark:border-slate-700 dark:text-slate-300">
                      <input
                        type="radio"
                        name={`issue-${issue.issue_id}`}
                        checked={chosenAction === ''}
                        onChange={() => selectIssueOption(issue.issue_id, '')}
                        className="h-4 w-4 text-indigo-600 focus:ring-indigo-500"
                      />
                      <span>Leave unchanged</span>
                    </label>
                    {issue.options.map((opt) => (
                      <label
                        key={opt.action_type}
                        className={`flex cursor-pointer items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-sm transition-colors ${
                          chosenAction === opt.action_type
                            ? 'border-indigo-400 bg-indigo-50/60 dark:border-indigo-500 dark:bg-indigo-500/10'
                            : 'border-slate-200 hover:border-slate-300 dark:border-slate-700'
                        }`}
                      >
                        <input
                          type="radio"
                          name={`issue-${issue.issue_id}`}
                          checked={chosenAction === opt.action_type}
                          onChange={() => selectIssueOption(issue.issue_id, opt.action_type)}
                          className="mt-0.5 h-4 w-4 text-indigo-600 focus:ring-indigo-500"
                        />
                        <span className="space-y-0.5">
                          <span className="block font-medium text-slate-900 dark:text-white">
                            {opt.label}
                          </span>
                          <span className="block text-xs text-slate-500 dark:text-slate-400">
                            {opt.caution}
                          </span>
                        </span>
                      </label>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Selection action bar */}
      {selectedActions.length > 0 && (
        <div className="sticky bottom-4 z-20 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-indigo-300 bg-white/95 px-5 py-3.5 shadow-lg backdrop-blur dark:border-indigo-700 dark:bg-slate-900/95">
          <div className="text-sm font-medium text-slate-900 dark:text-white">
            {selectedActions.length}{' '}
            {selectedActions.length === 1 ? 'fix selected' : 'fixes selected'} — nothing has been
            changed yet.
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={isPreviewing || isApplying}
              onClick={() => void handlePreview()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              {isPreviewing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Eye className="h-3.5 w-3.5" />
              )}
              Preview before &amp; after
            </button>
            <button
              type="button"
              disabled={isApplying || !preview}
              onClick={() => void handleApply()}
              title={!preview ? 'Preview your changes before applying' : undefined}
              className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-medium text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isApplying ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Check className="h-3.5 w-3.5" />
              )}
              Apply approved fixes
            </button>
          </div>
        </div>
      )}

      {/* Before & After Preview card */}
      {preview && (
        <section className="space-y-4 rounded-2xl border border-indigo-200 bg-white p-5 shadow-sm dark:border-indigo-800/70 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-base font-semibold text-slate-900 dark:text-white">
              Before &amp; After Preview
            </h4>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              Preview only — click “Apply approved fixes” to save a new copy
            </span>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {[
              ['Rows', preview.before_metrics.row_count, preview.after_metrics.row_count],
              [
                'Missing cells',
                preview.before_metrics.missing_cell_count,
                preview.after_metrics.missing_cell_count,
              ],
              [
                'Duplicate rows',
                preview.before_metrics.duplicate_row_count,
                preview.after_metrics.duplicate_row_count,
              ],
            ].map(([label, before, after]) => (
              <div
                key={String(label)}
                className="rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-800/50"
              >
                <div className="text-xs text-slate-500 dark:text-slate-400">{label}</div>
                <div className="mt-1 flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                  <span>{formatNumber(Number(before))}</span>
                  <ArrowRight className="h-3.5 w-3.5 text-slate-400" />
                  <span className="text-indigo-700 dark:text-indigo-300">
                    {formatNumber(Number(after))}
                  </span>
                </div>
              </div>
            ))}
          </div>

          {preview.sample_diffs.length > 0 && (
            <div className="data-scroll overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-500 dark:bg-slate-800/60 dark:text-slate-400">
                  <tr>
                    <th className="px-3.5 py-2 font-semibold">Row</th>
                    <th className="px-3.5 py-2 font-semibold">Column / Metric</th>
                    <th className="px-3.5 py-2 font-semibold">Before</th>
                    <th className="px-3.5 py-2 font-semibold">After</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {preview.sample_diffs.flatMap((diff, dIdx) =>
                    diff.changes.map((chg, cIdx) => (
                      <tr key={`${dIdx}-${cIdx}`}>
                        <td className="px-3.5 py-2 text-slate-500">
                          {diff.row_number ?? 'Table'}
                        </td>
                        <td className="px-3.5 py-2 font-medium text-slate-800 dark:text-slate-200">
                          {chg.column}
                        </td>
                        <td className="px-3.5 py-2 text-rose-700 dark:text-rose-300">
                          {formatCellValue(chg.before)}
                        </td>
                        <td className="px-3.5 py-2 text-emerald-700 dark:text-emerald-300">
                          {formatCellValue(chg.after)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* Change log */}
      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-2 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <History className="h-4 w-4 text-slate-500" />
          <h4 className="text-base font-semibold text-slate-900 dark:text-white">Change log</h4>
        </div>
        {state.logs.length === 0 ? (
          <div className="px-5 py-8 text-center text-sm text-slate-500 dark:text-slate-400">
            No changes applied yet. You are viewing the untouched original file.
          </div>
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {state.logs.map((entry) => (
              <li key={entry.id} className="flex flex-wrap items-start justify-between gap-2 px-5 py-3.5 text-sm">
                <div className="space-y-0.5">
                  <div className="font-medium text-slate-900 dark:text-white">
                    {entry.reason}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    v{entry.from_version} → v{entry.to_version} ·{' '}
                    {formatNumber(entry.rows_affected)}{' '}
                    {entry.rows_affected === 1 ? 'row' : 'rows'} affected ·{' '}
                    {formatDateTime(entry.applied_at)}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
