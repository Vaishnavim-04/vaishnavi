import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Layout } from './components/Layout';
import {
  ApiError,
  fetchChatSessions,
  fetchHealth,
  fetchSavedDashboards,
  fetchSavedReports,
  fetchUploadHistory,
} from './lib/api';
import { ChatPage } from './pages/ChatPage';
import { HistoryPage } from './pages/HistoryPage';
import { HomeUploadPage } from './pages/HomeUploadPage';

const DashboardsPage = lazy(() =>
  import('./pages/DashboardsPage').then((m) => ({ default: m.DashboardsPage }))
);
const ReportsPage = lazy(() =>
  import('./pages/ReportsPage').then((m) => ({ default: m.ReportsPage }))
);
import type {
  ChatSessionSummary,
  DashboardSummary,
  DatasetDetail,
  DatasetSummary,
  NavSection,
  ReportSummary,
} from './types/dataset';

function getInitialDarkMode(): boolean {
  try {
    const saved = localStorage.getItem('theme');
    if (saved === 'dark') return true;
    if (saved === 'light') return false;
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  } catch {
    return false;
  }
}

export function App() {
  const [activeSection, setActiveSection] = useState<NavSection>('home');
  const [isDark, setIsDark] = useState<boolean>(getInitialDarkMode);
  const [maxUploadMb, setMaxUploadMb] = useState<number>(25);

  const [currentDataset, setCurrentDataset] = useState<DatasetDetail | null>(null);
  const [historyItems, setHistoryItems] = useState<DatasetSummary[]>([]);
  const [chatSessions, setChatSessions] = useState<ChatSessionSummary[]>([]);
  const [dashboards, setDashboards] = useState<DashboardSummary[]>([]);
  const [reports, setReports] = useState<ReportSummary[]>([]);
  const [historyLoading, setHistoryLoading] = useState<boolean>(true);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [reopenSessionId, setReopenSessionId] = useState<string | null>(null);
  const [reopenDashboardId, setReopenDashboardId] = useState<string | null>(null);
  const [reopenReportId, setReopenReportId] = useState<string | null>(null);

  useEffect(() => {
    const root = document.documentElement;
    if (isDark) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      localStorage.setItem('theme', isDark ? 'dark' : 'light');
    } catch {
      // Ignore storage write errors
    }
  }, [isDark]);

  const loadHistory = useCallback(async () => {
    setHistoryLoading(true);
    setHistoryError(null);
    try {
      const [uploads, chats, savedDash, savedReps] = await Promise.all([
        fetchUploadHistory(),
        fetchChatSessions(),
        fetchSavedDashboards(),
        fetchSavedReports(),
      ]);
      setHistoryItems(uploads);
      setChatSessions(chats);
      setDashboards(savedDash);
      setReports(savedReps);
    } catch (err) {
      setHistoryError(
        err instanceof ApiError
          ? err.message
          : 'Could not load your history right now.'
      );
    } finally {
      setHistoryLoading(false);
    }
  }, []);

  const refreshChats = useCallback(() => {
    fetchChatSessions()
      .then((chats) => setChatSessions(chats))
      .catch(() => {
        // Non-fatal background refresh
      });
  }, []);

  const refreshDashboards = useCallback(() => {
    fetchSavedDashboards()
      .then((list) => setDashboards(list))
      .catch(() => {
        // Non-fatal background refresh
      });
  }, []);

  const refreshReports = useCallback(() => {
    fetchSavedReports()
      .then((list) => setReports(list))
      .catch(() => {
        // Non-fatal background refresh
      });
  }, []);

  useEffect(() => {
    fetchHealth()
      .then((health) => {
        if (health.max_upload_mb > 0) setMaxUploadMb(health.max_upload_mb);
      })
      .catch(() => {
        // Default 25 MB applies until server responds
      });
    void loadHistory();
  }, [loadHistory]);

  const handleDatasetUploaded = (dataset: DatasetDetail) => {
    setCurrentDataset(dataset);
    const {
      columns: _c,
      preview_rows: _p,
      preview_row_count: _prc,
      duckdb_verified: _dv,
      ...summary
    } = dataset;
    setHistoryItems((prev) => [summary, ...prev.filter((item) => item.id !== summary.id)]);
  };

  const handleDeleted = (id: string) => {
    setHistoryItems((prev) => prev.filter((item) => item.id !== id));
    setChatSessions((prev) => prev.filter((chat) => chat.dataset_id !== id));
    setDashboards((prev) => prev.filter((dash) => dash.dataset_id !== id));
    setReports((prev) => prev.filter((rep) => rep.dataset_id !== id));
    if (currentDataset?.id === id) {
      setCurrentDataset(null);
    }
  };

  const handleChatDeleted = (sessionId: string) => {
    setChatSessions((prev) => prev.filter((chat) => chat.id !== sessionId));
  };

  const handleDashboardDeleted = (dashboardId: string) => {
    setDashboards((prev) => prev.filter((dash) => dash.id !== dashboardId));
  };

  const handleReportDeleted = (reportId: string) => {
    setReports((prev) => prev.filter((rep) => rep.id !== reportId));
  };

  const handleReopenChat = (sessionId: string) => {
    setReopenSessionId(sessionId);
    setActiveSection('chat');
  };

  const handleReopenDashboard = (dashboardId: string) => {
    setReopenDashboardId(dashboardId);
    setActiveSection('dashboards');
  };

  const handleReopenReport = (reportId: string) => {
    setReopenReportId(reportId);
    setActiveSection('reports');
  };

  return (
    <Layout
      activeSection={activeSection}
      onSelectSection={setActiveSection}
      isDark={isDark}
      onToggleTheme={() => setIsDark((prev) => !prev)}
      historyCount={historyItems.length + chatSessions.length + dashboards.length + reports.length}
    >
      {activeSection === 'home' && (
        <HomeUploadPage
          maxUploadMb={maxUploadMb}
          uploadedCount={historyItems.length}
          currentDataset={currentDataset}
          onDatasetUploaded={handleDatasetUploaded}
          onClearCurrent={() => setCurrentDataset(null)}
          onGoToChat={() => setActiveSection('chat')}
          onGoToDashboards={() => setActiveSection('dashboards')}
          onGoToReports={() => setActiveSection('reports')}
        />
      )}
      {activeSection === 'chat' && (
        <ChatPage
          reopenSessionId={reopenSessionId}
          onSessionLoaded={() => setReopenSessionId(null)}
          onGoToUpload={() => setActiveSection('home')}
          onChatsChanged={refreshChats}
        />
      )}
      {activeSection === 'dashboards' && (
        <Suspense
          fallback={
            <div className="flex items-center justify-center gap-2 py-20 text-sm text-slate-500">
              <Loader2 className="h-5 w-5 animate-spin text-indigo-500" />
              Loading Dashboards...
            </div>
          }
        >
          <DashboardsPage
            isDark={isDark}
            reopenDashboardId={reopenDashboardId}
            onDashboardLoaded={() => setReopenDashboardId(null)}
            onGoToUpload={() => setActiveSection('home')}
            onDashboardsChanged={refreshDashboards}
          />
        </Suspense>
      )}
      {activeSection === 'reports' && (
        <Suspense
          fallback={
            <div className="flex items-center justify-center gap-2 py-20 text-sm text-slate-500">
              <Loader2 className="h-5 w-5 animate-spin text-indigo-500" />
              Loading Reports...
            </div>
          }
        >
          <ReportsPage
            isDark={isDark}
            reopenReportId={reopenReportId}
            onReportLoaded={() => setReopenReportId(null)}
            onGoToUpload={() => setActiveSection('home')}
            onReportsChanged={refreshReports}
          />
        </Suspense>
      )}
      {activeSection === 'history' && (
        <HistoryPage
          items={historyItems}
          chatSessions={chatSessions}
          dashboards={dashboards}
          reports={reports}
          isLoading={historyLoading}
          errorMessage={historyError}
          onRefresh={() => void loadHistory()}
          onDeleted={handleDeleted}
          onChatDeleted={handleChatDeleted}
          onDashboardDeleted={handleDashboardDeleted}
          onReportDeleted={handleReportDeleted}
          onReopenChat={handleReopenChat}
          onReopenDashboard={handleReopenDashboard}
          onReopenReport={handleReopenReport}
          onGoToUpload={() => setActiveSection('home')}
        />
      )}
    </Layout>
  );
}

export default App;
