import { useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  HelpCircle,
  Info,
  Loader2,
  Search,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { formatNumber } from '../lib/format';
import type {
  CellValue,
  ChatAssistantContent,
  InvestigationCheck,
  InvestigationVerdict,
} from '../types/dataset';

function renderCell(val: CellValue): string {
  if (val === null || val === undefined) return 'Empty';
  if (typeof val === 'boolean') return val ? 'Yes' : 'No';
  return String(val);
}

function VerdictBadge({ verdict }: { verdict: InvestigationVerdict | null }) {
  if (verdict === 'supported') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
        <CheckCircle2 className="h-3 w-3" />
        Data supports this
      </span>
    );
  }
  if (verdict === 'not_supported') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2.5 py-0.5 text-[11px] font-semibold text-rose-700 dark:bg-rose-500/15 dark:text-rose-300">
        <XCircle className="h-3 w-3" />
        Data does not support this
      </span>
    );
  }
  if (verdict === 'inconclusive') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">
        <HelpCircle className="h-3 w-3" />
        Not enough data to tell
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
      <Loader2 className="h-3 w-3 animate-spin" />
      Checking verdict...
    </span>
  );
}

function CheckStepCard({ check }: { check: InvestigationCheck }) {
  const [showSql, setShowSql] = useState(false);

  return (
    <div className="relative pl-8">
      {/* Timeline dot */}
      <div className="absolute left-0 top-3 flex h-6 w-6 items-center justify-center rounded-full border-2 border-indigo-500 bg-white text-[11px] font-bold text-indigo-700 dark:bg-slate-900 dark:text-indigo-300">
        {check.step_number}
      </div>

      <div className="min-w-0 space-y-2.5 rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-800/40">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Idea tested · Check {check.step_number}
            </div>
            <p className="mt-0.5 text-sm font-medium text-slate-900 dark:text-white">
              {check.hypothesis}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <VerdictBadge verdict={check.verdict} />
            {check.raw_rows_withheld && (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
                <ShieldCheck className="h-3 w-3" />
                Raw rows kept private
              </span>
            )}
          </div>
        </div>

        {/* Finding */}
        {check.finding && (
          <p className="text-xs leading-relaxed text-slate-700 dark:text-slate-200">
            {check.finding}
          </p>
        )}

        {/* Code verification note (e.g. downgraded to inconclusive or no-date wording caution) */}
        {check.verdict_note && (
          <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50/80 px-3 py-2 text-[11px] text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/35 dark:text-amber-200">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>{check.verdict_note}</span>
          </div>
        )}

        {/* Step-level incomplete period warnings */}
        {check.incomplete_period_warnings && check.incomplete_period_warnings.length > 0 && (
          <div className="space-y-1 rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2 text-[11px] text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
            {check.incomplete_period_warnings.map((w, i) => (
              <div key={i} className="flex items-start gap-1.5">
                <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                <span>{w}</span>
              </div>
            ))}
          </div>
        )}

        {/* Result table */}
        {check.table && check.table.columns && check.table.columns.length > 0 && (
          <div className="space-y-1">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
              <span>
                {formatNumber(check.table.returned_row_count)}{' '}
                {check.table.returned_row_count === 1 ? 'result' : 'results'}
                {check.table.truncated ? ' (showing first 200)' : ''}
                {check.duration_ms > 0 ? ` · ${check.duration_ms} ms` : ''}
              </span>
              {!check.table.is_aggregated && (
                <span className="text-emerald-700 dark:text-emerald-300">
                  Displayed locally only
                </span>
              )}
            </div>
            {check.table.rows.length > 0 ? (
              <div className="data-scroll max-h-56 overflow-auto rounded-lg border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900">
                <table className="w-full border-collapse text-left text-[11px]">
                  <thead className="sticky top-0 bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                    <tr>
                      {check.table.columns.map((col) => (
                        <th
                          key={col}
                          className="whitespace-nowrap border-b border-slate-200 px-2.5 py-1.5 font-semibold dark:border-slate-700"
                        >
                          {col}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {check.table.rows.slice(0, 50).map((row, rIdx) => (
                      <tr key={rIdx} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                        {check.table.columns.map((col, cIdx) => (
                          <td
                            key={`${rIdx}-${col}`}
                            className="max-w-[220px] truncate whitespace-nowrap px-2.5 py-1.5 tabular-nums text-slate-700 dark:text-slate-200"
                          >
                            {row[cIdx] === null || row[cIdx] === undefined ? (
                              <span className="text-amber-600 dark:text-amber-400">Empty</span>
                            ) : (
                              renderCell(row[cIdx])
                            )}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="rounded-lg border border-slate-200 bg-white px-3 py-3 text-center text-[11px] text-slate-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400">
                No matching results found.
              </div>
            )}
          </div>
        )}

        {/* Expandable SQL query */}
        {check.sql_query && (
          <div>
            <button
              type="button"
              onClick={() => setShowSql((prev) => !prev)}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 transition-colors hover:text-indigo-600 dark:text-slate-400 dark:hover:text-indigo-400"
            >
              {showSql ? (
                <ChevronDown className="h-3 w-3" />
              ) : (
                <ChevronRight className="h-3 w-3" />
              )}
              {showSql ? 'Hide calculation details' : 'How this was calculated'}
            </button>
            {showSql && (
              <pre className="data-scroll mt-1.5 max-h-48 max-w-full overflow-auto whitespace-pre rounded-lg bg-slate-900 p-2.5 text-[11px] text-emerald-200">
                {check.sql_query}
              </pre>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

interface InvestigationCardProps {
  content: Partial<ChatAssistantContent>;
  isLive?: boolean;
}

export function InvestigationCard({ content, isLive = false }: InvestigationCardProps) {
  const checks = content.checks ?? [];
  const checksRun = content.checks_run ?? checks.length;
  const maxChecks = content.max_checks ?? 5;
  const llmCalls = content.llm_calls_used;
  const maxLlmCalls = content.max_llm_calls ?? 6;
  const status = content.investigation_status ?? (isLive ? undefined : 'complete');

  return (
    <div className="w-full min-w-0 max-w-4xl space-y-4 overflow-hidden rounded-2xl border border-indigo-200/80 bg-white p-5 shadow-sm dark:border-indigo-900/60 dark:bg-slate-900">
      {/* Header badges */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-50 px-2.5 py-0.5 text-[11px] font-semibold text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300">
            {isLive ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <Search className="h-3 w-3" />
            )}
            {isLive ? 'Investigating your data...' : 'Investigation timeline'}
          </span>

          {content.has_dates === false && (
            <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-300">
              <Info className="h-3 w-3" />
              Category/column comparison (no date column)
            </span>
          )}

          {status === 'cannot_investigate' && (
            <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-700 dark:bg-slate-800 dark:text-slate-300">
              Not enough suitable columns
            </span>
          )}

          {status === 'partial' && (
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">
              <AlertTriangle className="h-3 w-3" />
              Partial results kept
            </span>
          )}

          {content.raw_rows_withheld_from_ai && (
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-medium text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
              <ShieldCheck className="h-3 w-3" />
              Raw rows kept private
            </span>
          )}
        </div>

        {/* Budget pill */}
        <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
          Checks: {checksRun}/{maxChecks}
          {llmCalls !== undefined ? ` · AI calls: ${llmCalls}/${maxLlmCalls}` : ''}
        </div>
      </div>

      {/* Incomplete period warnings */}
      {content.incomplete_period_warnings && content.incomplete_period_warnings.length > 0 && (
        <div className="space-y-1 rounded-xl border border-amber-200 bg-amber-50/80 px-3.5 py-2.5 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
          {content.incomplete_period_warnings.map((w, idx) => (
            <div key={idx} className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{w}</span>
            </div>
          ))}
        </div>
      )}

      {/* Excluded total rows note */}
      {(content.excluded_total_rows ?? 0) > 0 && (
        <div className="text-[11px] text-slate-500 dark:text-slate-400">
          Excluded <strong className="text-slate-700 dark:text-slate-200">{content.excluded_total_rows}</strong>{' '}
          detected total/subtotal {content.excluded_total_rows === 1 ? 'row' : 'rows'} so nothing
          is counted twice.
        </div>
      )}

      {/* Early-stop / timeout banner (checks still shown!) */}
      {content.explanation_error && (
        <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{content.explanation_error}</span>
        </div>
      )}

      {/* Live / saved timeline */}
      {checks.length > 0 && (
        <div className="relative space-y-4">
          {/* Vertical connecting line */}
          <div className="absolute bottom-4 left-[11px] top-4 w-0.5 bg-indigo-100 dark:bg-indigo-900/70" />
          {checks.map((ch) => (
            <CheckStepCard key={ch.step_number} check={ch} />
          ))}
        </div>
      )}

      {/* Final conclusion */}
      {!isLive && content.what_data_shows && (
        <div className="rounded-xl border border-indigo-100 bg-indigo-50/50 p-4 dark:border-indigo-900/50 dark:bg-indigo-950/25">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-indigo-700 dark:text-indigo-300">
            {status === 'cannot_investigate' ? 'Why we could not investigate' : 'Conclusion — what the data shows'}
          </div>
          <p className="mt-1.5 whitespace-pre-line text-sm leading-relaxed text-slate-800 dark:text-slate-100">
            {content.what_data_shows}
          </p>
        </div>
      )}

      {/* Numeric grounding warning */}
      {!isLive &&
        content.numbers_verified === false &&
        content.unmatched_numbers &&
        content.unmatched_numbers.length > 0 && (
          <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50/70 px-3 py-2 text-xs text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>
              Double-check: some figures in the conclusion ({content.unmatched_numbers.join(', ')})
              did not appear verbatim in the check tables above — always rely on the tables.
            </span>
          </div>
        )}

      {/* Unproven possible causes */}
      {!isLive && content.possible_causes && content.possible_causes.length > 0 && (
        <div className="rounded-xl border border-dashed border-amber-300 bg-amber-50/50 p-3.5 dark:border-amber-700/70 dark:bg-amber-950/20">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-amber-800 dark:text-amber-300">
            Possible causes (guesses — not proven by your data)
          </div>
          <ul className="mt-2 space-y-1.5 text-sm text-amber-900 dark:text-amber-100">
            {content.possible_causes.map((cause, idx) => (
              <li key={idx} className="flex items-start gap-2">
                <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" />
                <span>{cause}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Limitations */}
      {!isLive && content.limitations && (
        <p className="text-xs text-slate-500 dark:text-slate-400">
          <strong className="font-semibold text-slate-600 dark:text-slate-300">Note:</strong>{' '}
          {content.limitations}
        </p>
      )}
    </div>
  );
}
