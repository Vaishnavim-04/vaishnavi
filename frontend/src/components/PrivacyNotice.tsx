import { useState } from 'react';
import { ChevronDown, ChevronRight, ShieldCheck } from 'lucide-react';

export type PrivacyNoticeMode =
  | 'understand'
  | 'clean'
  | 'chat'
  | 'dashboards'
  | 'reports'
  | 'analysis';

interface PrivacyNoticeProps {
  withheldCount?: number;
  mode?: PrivacyNoticeMode;
}

const COPY_BY_MODE: Record<
  PrivacyNoticeMode,
  { short: string; detail: string }
> = {
  understand: {
    short: 'Only column names, summary stats, and safe sample values are shared with the AI.',
    detail:
      'Up to 5 sample values from non-sensitive columns may be shared to explain what each column means. No samples or top values are sent from personal, contact, address, ID, or free-text columns. Automated masking also runs across column names, summary numbers, and your corrections.',
  },
  clean: {
    short: 'Issue detection runs locally; AI notes only receive masked summary details.',
    detail:
      'All issue counts, duplicate checks, spelling comparisons, and edits run directly on a safe copy of your file inside this app. If you ask for optional AI explanations, only column names, counts, and safe summary details are shared — never raw rows or sensitive samples.',
  },
  chat: {
    short: 'Raw rows are never sent to the AI — only your question and short summary results.',
    detail:
      'Your answers are calculated locally from your file. Only column names, summary statistics, your question (with recent chat context), and up to 25 summary rows are sent to explain results. Even if a question asks for individual rows, those rows stay strictly inside this app.',
  },
  dashboards: {
    short: 'Charts are calculated locally; only column names and summary stats are shared to plan them.',
    detail:
      'No raw rows are sent to the AI when creating or updating dashboards. The AI only sees masked column names, summary statistics, and your request, while every number shown in cards and charts is computed locally from a copy of your file.',
  },
  reports: {
    short: 'Reports use local summary tables only — raw rows are never shared with the AI.',
    detail:
      'Every number and chart in your report is computed locally from your file. Only masked column names, your request, and short summary tables are sent to draft the text and run the extra claim review.',
  },
  analysis: {
    short: 'Only column names, summary stats, and safe sample values are shared with the AI.',
    detail:
      'No samples or top values are sent from free-text, name, contact, address, or ID columns. Automated masking runs across the entire request before anything leaves this app.',
  },
};

export function PrivacyNotice({ withheldCount = 0, mode = 'understand' }: PrivacyNoticeProps) {
  const [expanded, setExpanded] = useState(false);
  const copy = COPY_BY_MODE[mode] ?? COPY_BY_MODE.understand;

  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50/80 px-3.5 py-2 text-xs text-slate-600 dark:border-slate-700/80 dark:bg-slate-800/50 dark:text-slate-300">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-indigo-600 dark:text-indigo-400" />
          <span className="truncate sm:whitespace-normal">{copy.short}</span>
        </div>
        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          className="inline-flex shrink-0 items-center gap-0.5 font-medium text-indigo-600 hover:underline dark:text-indigo-400"
        >
          {expanded ? (
            <>
              Hide
              <ChevronDown className="h-3 w-3" />
            </>
          ) : (
            <>
              Learn more
              <ChevronRight className="h-3 w-3" />
            </>
          )}
        </button>
      </div>
      {expanded && (
        <div className="mt-2 space-y-1 border-t border-slate-200 pt-2 leading-relaxed dark:border-slate-700">
          <p>
            {copy.detail}
            {withheldCount > 0 && (mode === 'understand' || mode === 'clean' || mode === 'analysis')
              ? ` (${withheldCount} sensitive ${withheldCount === 1 ? 'column currently withheld' : 'columns currently withheld'} on this file.)`
              : ''}
          </p>
          <p className="font-medium text-amber-800 dark:text-amber-300">
            Automated masking reduces risk, but it is not perfect — please avoid uploading
            sensitive personal data.
          </p>
        </div>
      )}
    </div>
  );
}
