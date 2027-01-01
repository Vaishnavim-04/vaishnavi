import { useState } from 'react';
import {
  BarChart3,
  Eye,
  FileText,
  MessageSquare,
  Sparkles,
  Wrench,
} from 'lucide-react';
import { CleanPanel } from './CleanPanel';
import { DatasetPreview } from './DatasetPreview';
import { UnderstandPanel } from './UnderstandPanel';
import type { DatasetDetail } from '../types/dataset';

type WorkspaceTab = 'preview' | 'understand' | 'clean';

interface DatasetWorkspaceProps {
  dataset: DatasetDetail;
  onBack?: () => void;
  backLabel?: string;
  onUploadAnother?: () => void;
  onDatasetUpdated?: (updated: DatasetDetail) => void;
  onGoToChat?: () => void;
  onGoToDashboards?: () => void;
  onGoToReports?: () => void;
}

export function DatasetWorkspace({
  dataset,
  onBack,
  backLabel,
  onUploadAnother,
  onDatasetUpdated,
  onGoToChat,
  onGoToDashboards,
  onGoToReports,
}: DatasetWorkspaceProps) {
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('preview');
  const [cleanRefreshKey, setCleanRefreshKey] = useState(0);

  const tabs: Array<{ id: WorkspaceTab; label: string; icon: typeof Eye }> = [
    { id: 'preview', label: 'Preview', icon: Eye },
    { id: 'understand', label: 'Understand', icon: Sparkles },
    { id: 'clean', label: 'Clean', icon: Wrench },
  ];

  return (
    <div className="space-y-5">
      {/* Simple next-step bar */}
      <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-indigo-100 bg-indigo-50/60 px-4 py-3 dark:border-indigo-900/50 dark:bg-indigo-950/25">
        <span className="mr-1 text-xs font-semibold text-indigo-900 dark:text-indigo-200">
          Next steps:
        </span>
        <button
          type="button"
          onClick={() => setActiveTab('understand')}
          className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium transition-colors ${
            activeTab === 'understand'
              ? 'bg-indigo-600 text-white shadow-xs'
              : 'bg-white text-slate-700 hover:bg-indigo-100/70 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
          }`}
        >
          <Sparkles className="h-3.5 w-3.5" />
          Understand
        </button>
        {onGoToChat && (
          <button
            type="button"
            onClick={onGoToChat}
            className="inline-flex items-center gap-1.5 rounded-xl bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-indigo-100/70 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            <MessageSquare className="h-3.5 w-3.5" />
            Ask
          </button>
        )}
        {onGoToDashboards && (
          <button
            type="button"
            onClick={onGoToDashboards}
            className="inline-flex items-center gap-1.5 rounded-xl bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-indigo-100/70 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            <BarChart3 className="h-3.5 w-3.5" />
            Dashboard
          </button>
        )}
        {onGoToReports && (
          <button
            type="button"
            onClick={onGoToReports}
            className="inline-flex items-center gap-1.5 rounded-xl bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-indigo-100/70 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            <FileText className="h-3.5 w-3.5" />
            Report
          </button>
        )}
      </div>

      {/* View tabs */}
      <div className="inline-flex rounded-2xl border border-slate-200 bg-white p-1 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-medium transition-colors ${
                active
                  ? 'bg-indigo-600 text-white shadow-xs'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white'
              }`}
            >
              <Icon className="h-4 w-4" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {activeTab === 'preview' && (
        <DatasetPreview
          dataset={dataset}
          onBack={onBack}
          backLabel={backLabel}
          onUploadAnother={onUploadAnother}
          onDatasetUpdated={onDatasetUpdated}
        />
      )}
      {activeTab === 'understand' && (
        <UnderstandPanel
          datasetId={dataset.id}
          onCorrectionsChanged={() => setCleanRefreshKey((k) => k + 1)}
        />
      )}
      {activeTab === 'clean' && (
        <CleanPanel datasetId={dataset.id} refreshTrigger={cleanRefreshKey} />
      )}
    </div>
  );
}
