import { ArrowLeft, Sparkles } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

interface ComingSoonProps {
  title: string;
  phaseLabel: string;
  description: string;
  highlights: string[];
  icon: LucideIcon;
  onGoHome: () => void;
}

export function ComingSoon({
  title,
  phaseLabel,
  description,
  highlights,
  icon: Icon,
  onGoHome,
}: ComingSoonProps) {
  return (
    <div className="mx-auto max-w-2xl py-10 sm:py-16">
      <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm sm:p-10 dark:border-slate-800 dark:bg-slate-900">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-indigo-50 text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-400">
          <Icon className="h-7 w-7" />
        </div>

        <div className="mt-5 inline-flex items-center gap-1.5 rounded-full bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300">
          <Sparkles className="h-3.5 w-3.5" />
          Coming soon · {phaseLabel}
        </div>

        <h1 className="mt-4 text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
          {title}
        </h1>
        <p className="mx-auto mt-2.5 max-w-md text-sm leading-relaxed text-slate-500 dark:text-slate-400">
          {description}
        </p>

        <div className="mx-auto mt-6 max-w-sm rounded-xl border border-slate-200 bg-slate-50 p-4 text-left dark:border-slate-800 dark:bg-slate-800/50">
          <div className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
            Planned capabilities
          </div>
          <ul className="mt-2.5 space-y-2 text-sm text-slate-700 dark:text-slate-200">
            {highlights.map((item) => (
              <li key={item} className="flex items-start gap-2">
                <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-indigo-500" />
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </div>

        <button
          type="button"
          onClick={onGoHome}
          className="mt-7 inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-indigo-700"
        >
          <ArrowLeft className="h-4 w-4" />
          Go to Home &amp; Upload
        </button>
      </div>
    </div>
  );
}
