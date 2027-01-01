import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  HelpCircle,
  Info,
  Loader2,
  MessageSquare,
  Plus,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Upload,
} from 'lucide-react';
import { AgentProgress } from '../components/AgentProgress';
import { InvestigationCard } from '../components/InvestigationCard';
import { PrivacyNotice } from '../components/PrivacyNotice';
import {
  ApiError,
  askChatStream,
  fetchChatDatasets,
  fetchChatSessionDetail,
  fetchSuggestedQuestions,
  investigateChatStream,
} from '../lib/api';
import { formatNumber } from '../lib/format';
import type {
  AgentProgressStep,
  CellValue,
  ChatDatasetOption,
  ChatMessage,
  ChatSessionSummary,
  InvestigationCheck,
} from '../types/dataset';

function renderTableCell(val: CellValue): string {
  if (val === null || val === undefined) return 'Empty';
  if (typeof val === 'boolean') return val ? 'Yes' : 'No';
  return String(val);
}

function AssistantMessageCard({ message }: { message: ChatMessage }) {
  const [showCalc, setShowCalc] = useState(false);
  const c = message.content;
  const route = c.route ?? 'analyst';

  if (route === 'investigation') {
    return <InvestigationCard content={c} />;
  }

  if (route === 'error') {
    return (
      <div className="w-full min-w-0 max-w-3xl overflow-hidden rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3.5 text-sm text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200">
        <div className="flex items-start gap-2.5">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
          <div className="min-w-0 flex-1 space-y-1">
            <div className="break-words">{c.what_data_shows ?? 'Could not complete that request.'}</div>
            {c.calculation?.sql && (
              <button
                type="button"
                onClick={() => setShowCalc((prev) => !prev)}
                className="inline-flex items-center gap-1 pt-1 text-xs font-medium underline hover:no-underline"
              >
                {showCalc ? 'Hide details' : 'Show attempted query'}
              </button>
            )}
            {showCalc && c.calculation?.sql && (
              <pre className="data-scroll mt-2 max-h-60 max-w-full overflow-auto whitespace-pre rounded-lg bg-slate-900 p-3 text-xs text-slate-100">
                {c.calculation.sql}
              </pre>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full min-w-0 max-w-4xl space-y-3 overflow-hidden rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
      {/* Route badge */}
      <div className="flex flex-wrap items-center gap-2">
        {route === 'dataset_info' && (
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
            <Info className="h-3 w-3" />
            About this dataset
          </span>
        )}
        {route === 'clarify' && (
          <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">
            <HelpCircle className="h-3 w-3" />
            Clarifying question
          </span>
        )}
        {route === 'cannot_answer' && (
          <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-700 dark:bg-slate-800 dark:text-slate-300">
            <Info className="h-3 w-3" />
            Not enough data to answer
          </span>
        )}
        {route === 'workspace_hint' && (
          <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2.5 py-0.5 text-[11px] font-semibold text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300">
            <Sparkles className="h-3 w-3" />
            Tip
          </span>
        )}
        {route === 'analyst' && (
          <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2.5 py-0.5 text-[11px] font-semibold text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300">
            <Sparkles className="h-3 w-3" />
            Computed from your data
          </span>
        )}
        {c.raw_rows_withheld_from_ai && (
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-medium text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
            <ShieldCheck className="h-3 w-3" />
            Raw rows kept private (not sent to AI)
          </span>
        )}
      </div>

      {/* Incomplete period warnings */}
      {c.incomplete_period_warnings && c.incomplete_period_warnings.length > 0 && (
        <div className="space-y-1 rounded-xl border border-amber-200 bg-amber-50/80 px-3.5 py-2.5 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
          {c.incomplete_period_warnings.map((w, idx) => (
            <div key={idx} className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{w}</span>
            </div>
          ))}
        </div>
      )}

      {/* Explanation timeout banner (table STILL shown below!) */}
      {c.explanation_error && (
        <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{c.explanation_error}</span>
        </div>
      )}

      {/* What the data shows */}
      {c.what_data_shows && (
        <div className="space-y-1">
          {route === 'analyst' && c.is_why_question && (
            <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
              What the data shows
            </div>
          )}
          <p className="whitespace-pre-line text-sm leading-relaxed text-slate-800 dark:text-slate-100">
            {c.what_data_shows}
          </p>
        </div>
      )}

      {/* Unmatched number caution if deterministic grounding check flagged anything */}
      {route === 'analyst' && c.numbers_verified === false && c.unmatched_numbers && c.unmatched_numbers.length > 0 && (
        <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50/70 px-3 py-2 text-xs text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>
            Double-check: some figures in the text ({c.unmatched_numbers.join(', ')}) did not
            appear verbatim in the result table below — always rely on the table.
          </span>
        </div>
      )}

      {/* Possible causes (clearly labeled as unverified guesses!) */}
      {c.is_why_question && c.possible_causes && c.possible_causes.length > 0 && (
        <div className="rounded-xl border border-dashed border-amber-300 bg-amber-50/50 p-3.5 dark:border-amber-700/70 dark:bg-amber-950/20">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-amber-800 dark:text-amber-300">
            Possible causes (guesses — not proven by your data)
          </div>
          <ul className="mt-2 space-y-1.5 text-sm text-amber-900 dark:text-amber-100">
            {c.possible_causes.map((cause, idx) => (
              <li key={idx} className="flex items-start gap-2">
                <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" />
                <span>{cause}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Limitations */}
      {c.limitations && (
        <p className="text-xs text-slate-500 dark:text-slate-400">
          <strong className="font-semibold text-slate-600 dark:text-slate-300">Note:</strong>{' '}
          {c.limitations}
        </p>
      )}

      {/* Real DuckDB result table */}
      {c.table && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>
              {formatNumber(c.table.returned_row_count)}{' '}
              {c.table.returned_row_count === 1 ? 'result' : 'results'}
              {c.table.truncated ? ' (showing first 200)' : ''}
            </span>
            {!c.table.is_aggregated && (
              <span className="text-[11px] text-emerald-700 dark:text-emerald-300">
                Displayed locally only
              </span>
            )}
          </div>
          {c.table.rows.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-6 text-center text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-800/40 dark:text-slate-400">
              No matching rows.
            </div>
          ) : (
            <div className="data-scroll max-h-80 overflow-auto rounded-xl border border-slate-200 dark:border-slate-800">
              <table className="w-full border-collapse text-left text-xs">
                <thead className="sticky top-0 bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                  <tr>
                    {c.table.columns.map((col) => (
                      <th
                        key={col}
                        className="whitespace-nowrap border-b border-slate-200 px-3 py-2 font-semibold dark:border-slate-700"
                      >
                        {col}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {c.table.rows.map((row, rIdx) => (
                    <tr key={rIdx} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                      {c.table!.columns.map((col, cIdx) => (
                        <td
                          key={`${rIdx}-${col}`}
                          className="max-w-[260px] truncate whitespace-nowrap px-3 py-2 tabular-nums text-slate-700 dark:text-slate-200"
                        >
                          {row[cIdx] === null || row[cIdx] === undefined ? (
                            <span className="text-amber-600 dark:text-amber-400">Empty</span>
                          ) : (
                            renderTableCell(row[cIdx])
                          )}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Expandable "How this was calculated" */}
      {c.calculation && (
        <div className="border-t border-slate-100 pt-2.5 dark:border-slate-800">
          <button
            type="button"
            onClick={() => setShowCalc((prev) => !prev)}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 transition-colors hover:text-indigo-600 dark:text-slate-400 dark:hover:text-indigo-400"
          >
            {showCalc ? (
              <ChevronDown className="h-3.5 w-3.5" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5" />
            )}
            How this was calculated
          </button>
          {showCalc && (
            <div className="mt-2.5 space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs dark:border-slate-800 dark:bg-slate-800/50">
              {c.calculation.summary && (
                <p className="text-slate-700 dark:text-slate-200">{c.calculation.summary}</p>
              )}
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400">
                <span>
                  File: {c.calculation.dataset_filename} (
                  {c.calculation.version_number === 0
                    ? 'Original file'
                    : `Cleaned copy ${c.calculation.version_number}`}
                  )
                </span>
                {c.calculation.total_table_rows !== undefined && (
                  <span>Scanned {formatNumber(c.calculation.total_table_rows)} rows</span>
                )}
                {c.calculation.duration_ms !== undefined && (
                  <span>{c.calculation.duration_ms} ms</span>
                )}
                {(c.calculation.retries_used ?? 0) > 0 && (
                  <span>Auto-corrected query ({c.calculation.retries_used} retry)</span>
                )}
              </div>
              {c.calculation.sql && (
                <pre className="data-scroll max-h-60 max-w-full overflow-auto whitespace-pre rounded-lg bg-slate-900 p-3 text-[11px] text-emerald-200">
                  {c.calculation.sql}
                </pre>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

interface ChatPageProps {
  reopenSessionId: string | null;
  onSessionLoaded: () => void;
  onGoToUpload: () => void;
  onChatsChanged?: () => void;
}

export function ChatPage({
  reopenSessionId,
  onSessionLoaded,
  onGoToUpload,
  onChatsChanged,
}: ChatPageProps) {
  const [datasets, setDatasets] = useState<ChatDatasetOption[]>([]);
  const [loadingDatasets, setLoadingDatasets] = useState(true);
  const [selectedDatasetId, setSelectedDatasetId] = useState<string>('');
  const [selectedVersion, setSelectedVersion] = useState<number>(0);

  const [session, setSession] = useState<ChatSessionSummary | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [suggestedQuestions, setSuggestedQuestions] = useState<string[]>([]);
  const [question, setQuestion] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [isInvestigating, setIsInvestigating] = useState(false);
  const [liveChecks, setLiveChecks] = useState<InvestigationCheck[]>([]);
  const [progressSteps, setProgressSteps] = useState<AgentProgressStep[]>([]);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const bottomRef = useRef<HTMLDivElement>(null);

  const loadDatasets = useCallback(async () => {
    setLoadingDatasets(true);
    setErrorMessage(null);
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
    if (!selectedDatasetId) {
      setSuggestedQuestions([]);
      return;
    }
    fetchSuggestedQuestions(selectedDatasetId)
      .then((qs) => setSuggestedQuestions(qs))
      .catch(() => setSuggestedQuestions([]));
  }, [selectedDatasetId]);

  useEffect(() => {
    if (!reopenSessionId) return;
    setErrorMessage(null);
    fetchChatSessionDetail(reopenSessionId)
      .then((detail) => {
        setSession(detail.session);
        setMessages(detail.messages);
        setSelectedDatasetId(detail.session.dataset_id);
        setSelectedVersion(detail.session.version_number);
        onSessionLoaded();
      })
      .catch((err) => {
        setErrorMessage(
          err instanceof ApiError ? err.message : 'Could not reopen that chat session.'
        );
        onSessionLoaded();
      });
  }, [reopenSessionId, onSessionLoaded]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, progressSteps, liveChecks]);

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

  const handleNewChat = () => {
    setSession(null);
    setMessages([]);
    setLiveChecks([]);
    setProgressSteps([]);
    setErrorMessage(null);
    setQuestion('');
  };

  const upsertProgress = (incoming: AgentProgressStep) => {
    setProgressSteps((prev) => {
      const idx = prev.findIndex((s) => s.step === incoming.step);
      if (idx === -1) return [...prev, incoming];
      const next = [...prev];
      next[idx] = incoming;
      return next;
    });
  };

  const handleSend = async (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = question.trim();
    if (!trimmed || !selectedDatasetId || isSending) return;

    setIsSending(true);
    setIsInvestigating(false);
    setLiveChecks([]);
    setErrorMessage(null);
    setProgressSteps([]);
    setQuestion('');

    try {
      const res = await askChatStream(
        {
          dataset_id: selectedDatasetId,
          version_number: selectedVersion,
          question: trimmed,
          session_id: session?.id ?? null,
        },
        {
          onSession: (createdSession, userMessage) => {
            setSession(createdSession);
            setMessages((prev) =>
              prev.some((m) => m.id === userMessage.id) ? prev : [...prev, userMessage]
            );
          },
          onProgress: upsertProgress,
        }
      );
      setMessages((prev) => [...prev, res.assistant_message]);
      setProgressSteps([]);
      onChatsChanged?.();
    } catch (err) {
      setErrorMessage(
        err instanceof ApiError ? err.message : 'Could not send that question right now.'
      );
      setProgressSteps((prev) =>
        prev.map((s) => (s.status === 'running' ? { ...s, status: 'error' } : s))
      );
    } finally {
      setIsSending(false);
    }
  };

  const handleInvestigate = async () => {
    const trimmed = question.trim();
    if (!trimmed || !selectedDatasetId || isSending) return;

    setIsSending(true);
    setIsInvestigating(true);
    setLiveChecks([]);
    setErrorMessage(null);
    setProgressSteps([]);
    setQuestion('');

    try {
      const res = await investigateChatStream(
        {
          dataset_id: selectedDatasetId,
          version_number: selectedVersion,
          question: trimmed,
          session_id: session?.id ?? null,
        },
        {
          onSession: (createdSession, userMessage) => {
            setSession(createdSession);
            setMessages((prev) =>
              prev.some((m) => m.id === userMessage.id) ? prev : [...prev, userMessage]
            );
          },
          onProgress: upsertProgress,
          onCheck: (incoming) => {
            setLiveChecks((prev) => {
              const idx = prev.findIndex((c) => c.step_number === incoming.step_number);
              if (idx === -1) return [...prev, incoming].sort((a, b) => a.step_number - b.step_number);
              const next = [...prev];
              next[idx] = incoming;
              return next;
            });
          },
        }
      );
      setMessages((prev) => [...prev, res.assistant_message]);
      setLiveChecks([]);
      setProgressSteps([]);
      onChatsChanged?.();
    } catch (err) {
      setErrorMessage(
        err instanceof ApiError ? err.message : 'Could not run the investigation right now.'
      );
      setProgressSteps((prev) =>
        prev.map((s) => (s.status === 'running' ? { ...s, status: 'error' } : s))
      );
    } finally {
      setIsSending(false);
      setIsInvestigating(false);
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
            <MessageSquare className="h-7 w-7" />
          </div>
          <h1 className="mt-4 text-xl font-bold text-slate-900 dark:text-white">
            Upload a file to start chatting
          </h1>
          <p className="mx-auto mt-2 max-w-md text-sm text-slate-500 dark:text-slate-400">
            Once you upload a CSV or Excel file, you can ask plain-language questions about it
            here and get verified answers computed from your data.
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
    <div className="flex min-h-[calc(100vh-7rem)] w-full min-w-0 flex-col gap-5">
      {/* Header & Dataset/Version picker */}
      <div className="flex flex-col gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm lg:flex-row lg:items-end lg:justify-between dark:border-slate-800 dark:bg-slate-900">
        <div className="space-y-1">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Chat
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Ask totals, comparisons, rankings, trends, or “why” questions in plain language.
            Every number is calculated directly from the file version you choose.
          </p>
        </div>

        <div className="flex flex-wrap items-end gap-2.5">
          <label className="text-xs font-medium text-slate-600 dark:text-slate-300">
            File
            <select
              value={selectedDatasetId}
              disabled={Boolean(session) || isSending}
              onChange={(e) => handleDatasetChange(e.target.value)}
              className="mt-1 block max-w-[240px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none disabled:opacity-60 dark:border-slate-600 dark:bg-slate-800 dark:text-white"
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
              disabled={Boolean(session) || isSending}
              onChange={(e) => setSelectedVersion(Number(e.target.value))}
              className="mt-1 block rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none disabled:opacity-60 dark:border-slate-600 dark:bg-slate-800 dark:text-white"
            >
              {(activeDataset?.versions ?? []).map((v) => (
                <option key={v.version_number} value={v.version_number}>
                  {v.label} · {formatNumber(v.row_count)} rows
                </option>
              ))}
            </select>
          </label>

          {session && (
            <button
              type="button"
              onClick={handleNewChat}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <Plus className="h-3.5 w-3.5" />
              New chat
            </button>
          )}
        </div>
      </div>

      <PrivacyNotice mode="chat" />

      {/* Messages area */}
      <div className="min-w-0 flex-1 space-y-4">
        {messages.length === 0 && !isSending ? (
          <div className="rounded-2xl border border-dashed border-slate-200 bg-white px-6 py-12 text-center dark:border-slate-800 dark:bg-slate-900">
            <MessageSquare className="mx-auto h-7 w-7 text-indigo-400" />
            <h2 className="mt-3 text-base font-semibold text-slate-900 dark:text-white">
              Ready to explore your selected file
            </h2>
            <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-slate-500 dark:text-slate-400">
              Ask a question below about{' '}
              <strong className="text-slate-700 dark:text-slate-200">
                {activeDataset?.original_filename}
              </strong>{' '}
              (
              {selectedVersion === 0
                ? 'Original file'
                : `Cleaned copy ${selectedVersion}`}
              ). You can follow up in the same conversation.
            </p>
            {suggestedQuestions.length > 0 && (
              <div className="mx-auto mt-5 flex max-w-2xl flex-wrap items-center justify-center gap-2">
                {suggestedQuestions.map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => setQuestion(q)}
                    className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-indigo-500 dark:hover:bg-indigo-500/15"
                  >
                    {q}
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : (
          messages.map((msg) =>
            msg.role === 'user' ? (
              <div key={msg.id} className="flex justify-end">
                <div className="max-w-2xl rounded-2xl rounded-br-sm bg-indigo-600 px-4 py-3 text-sm text-white shadow-sm">
                  {msg.content.text}
                </div>
              </div>
            ) : (
              <AssistantMessageCard key={msg.id} message={msg} />
            )
          )
        )}

        {isInvestigating && liveChecks.length > 0 && (
          <InvestigationCard
            isLive
            content={{
              route: 'investigation',
              checks: liveChecks,
              checks_run: liveChecks.length,
              max_checks: 5,
              max_llm_calls: 6,
            }}
          />
        )}

        {progressSteps.length > 0 && <AgentProgress steps={progressSteps} />}

        {errorMessage && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{errorMessage}</span>
          </div>
        )}

        <div ref={bottomRef} />
      </div>

      {/* Composer */}
      <form
        onSubmit={(e) => void handleSend(e)}
        className="sticky bottom-3 flex flex-wrap items-end gap-2 rounded-2xl border border-slate-200 bg-white/95 p-3 shadow-lg backdrop-blur dark:border-slate-700 dark:bg-slate-900/95"
      >
        <textarea
          rows={1}
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              void handleSend(e);
            }
          }}
          disabled={isSending}
          placeholder="Ask a question or ask why a number changed, then click Ask or Investigate..."
          className="max-h-32 min-w-[200px] flex-1 resize-none bg-transparent px-2 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none dark:text-white dark:placeholder:text-slate-500"
        />
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            disabled={!question.trim() || isSending}
            onClick={() => void handleInvestigate()}
            title="Test up to 5 hypotheses with safe checks and show a live evidence timeline"
            className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl border border-indigo-300 bg-indigo-50 px-3.5 text-sm font-medium text-indigo-700 transition-colors hover:bg-indigo-100 disabled:cursor-not-allowed disabled:opacity-50 dark:border-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-200 dark:hover:bg-indigo-500/25"
          >
            {isSending && isInvestigating ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Search className="h-4 w-4" />
            )}
            Investigate
          </button>
          <button
            type="submit"
            disabled={!question.trim() || isSending}
            className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl bg-indigo-600 px-4 text-sm font-medium text-white transition-colors hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isSending && !isInvestigating ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Send className="h-4 w-4" />
            )}
            Ask
          </button>
        </div>
      </form>
    </div>
  );
}
