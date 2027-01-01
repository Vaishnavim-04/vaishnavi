import { AlertCircle, CheckCircle2, Loader2 } from 'lucide-react';
import type { AgentProgressStep } from '../types/dataset';

interface AgentProgressProps {
  steps: AgentProgressStep[];
}

export function AgentProgress({ steps }: AgentProgressProps) {
  if (steps.length === 0) return null;

  return (
    <div className="rounded-2xl border border-indigo-200 bg-indigo-50/60 p-4 dark:border-indigo-800/60 dark:bg-indigo-950/30">
      <div className="text-xs font-semibold uppercase tracking-wide text-indigo-700 dark:text-indigo-300">
        Agent progress
      </div>
      <ul className="mt-2.5 space-y-2">
        {steps.map((step) => (
          <li key={step.step} className="flex items-center gap-2.5 text-sm">
            {step.status === 'running' ? (
              <Loader2 className="h-4 w-4 shrink-0 animate-spin text-indigo-600 dark:text-indigo-400" />
            ) : step.status === 'error' ? (
              <AlertCircle className="h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
            ) : (
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
            )}
            <span
              className={
                step.status === 'running'
                  ? 'font-medium text-slate-900 dark:text-white'
                  : 'text-slate-600 dark:text-slate-300'
              }
            >
              {step.label}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
