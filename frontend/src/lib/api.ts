import type {
  AgentProgressStep,
  ChartType,
  ChatDatasetOption,
  ChatMessage,
  ChatSessionDetail,
  ChatSessionSummary,
  CleaningPreviewResponse,
  CleaningStateResponse,
  ColumnRole,
  CombineMode,
  CombinePreviewResponse,
  CombineSuggestResponse,
  DashboardDetail,
  DashboardSummary,
  DatasetDetail,
  DatasetSummary,
  ExcelInspectResponse,
  HealthResponse,
  InvestigationCheck,
  PdfInspectResponse,
  RawTopRowsResponse,
  ReportDetail,
  ReportKeyFinding,
  ReportSummary,
  SelectedCleaningAction,
  UnderstandingResponse,
} from '../types/dataset';

export class ApiError extends Error {
  status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

async function parseErrorMessage(response: Response): Promise<string> {
  try {
    const data = (await response.json()) as { detail?: string };
    if (data && typeof data.detail === 'string' && data.detail.trim()) {
      return data.detail;
    }
  } catch {
    // Non-JSON error body
  }
  if (response.status >= 500) {
    return 'The server ran into an issue while processing your request. Please try again.';
  }
  return 'Something went wrong with that request. Please try again.';
}

async function safeFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(input, init);
  } catch {
    throw new ApiError(
      'Unable to reach the server right now. Please make sure the backend is running and try again.'
    );
  }
}

export async function fetchHealth(): Promise<HealthResponse> {
  const res = await safeFetch('/api/health');
  if (!res.ok) {
    throw new ApiError(await parseErrorMessage(res), res.status);
  }
  return (await res.json()) as HealthResponse;
}

export async function inspectExcelFile(file: File): Promise<ExcelInspectResponse> {
  const formData = new FormData();
  formData.append('file', file);
  const res = await safeFetch('/api/uploads/inspect-excel', {
    method: 'POST',
    body: formData,
  });
  if (!res.ok) {
    throw new ApiError(await parseErrorMessage(res), res.status);
  }
  return (await res.json()) as ExcelInspectResponse;
}

export async function inspectPdfFile(file: File): Promise<PdfInspectResponse> {
  const formData = new FormData();
  formData.append('file', file);
  const res = await safeFetch('/api/uploads/inspect-pdf', {
    method: 'POST',
    body: formData,
  });
  if (!res.ok) {
    throw new ApiError(await parseErrorMessage(res), res.status);
  }
  return (await res.json()) as PdfInspectResponse;
}

export async function uploadDatasetFile(
  file: File,
  sheetName?: string,
  tableId?: string
): Promise<DatasetDetail> {
  const formData = new FormData();
  formData.append('file', file);
  if (sheetName) {
    formData.append('sheet_name', sheetName);
  }
  if (tableId) {
    formData.append('table_id', tableId);
  }
  const res = await safeFetch('/api/uploads', {
    method: 'POST',
    body: formData,
  });
  if (!res.ok) {
    throw new ApiError(await parseErrorMessage(res), res.status);
  }
  return (await res.json()) as DatasetDetail;
}

export async function fetchSuggestedQuestions(datasetId: string): Promise<string[]> {
  const res = await safeFetch(`/api/datasets/${encodeURIComponent(datasetId)}/suggested-questions`);
  if (!res.ok) {
    return [];
  }
  const data = (await res.json()) as { questions?: string[] };
  return data.questions ?? [];
}

export async function fetchUploadHistory(): Promise<DatasetSummary[]> {
  const res = await safeFetch('/api/uploads');
  if (!res.ok) {
    throw new ApiError(await parseErrorMessage(res), res.status);
  }
  return (await res.json()) as DatasetSummary[];
}

export async function fetchUploadDetail(datasetId: string): Promise<DatasetDetail> {
  const res = await safeFetch(`/api/uploads/${encodeURIComponent(datasetId)}`);
  if (!res.ok) {
    throw new ApiError(await parseErrorMessage(res), res.status);
  }
  return (await res.json()) as DatasetDetail;
}

export async function deleteUploadById(datasetId: string): Promise<void> {
  const res = await safeFetch(`/api/uploads/${encodeURIComponent(datasetId)}`, {
    method: 'DELETE',
  });
  if (!res.ok) {
    throw new ApiError(await parseErrorMessage(res), res.status);
  }
}

export async function fetchRawTopRows(datasetId: string): Promise<RawTopRowsResponse> {
  const res = await safeFetch(`/api/uploads/${encodeURIComponent(datasetId)}/raw-top-rows`);
  if (!res.ok) {
    throw new ApiError(await parseErrorMessage(res), res.status);
  }
  return (await res.json()) as RawTopRowsResponse;
}

export async function updateDatasetHeaders(
  datasetId: string,
  headerRows: number[],
  dataStartRow: number
): Promise<DatasetDetail> {
  const res = await safeFetch(`/api/uploads/${encodeURIComponent(datasetId)}/headers`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ header_rows: headerRows, data_start_row: dataStartRow }),
  });
  if (!res.ok) {
    throw new ApiError(await parseErrorMessage(res), res.status);
  }
  return (await res.json()) as DatasetDetail;
}

// --- Phase 2: Understanding & Cleaning APIs ---

async function streamAgentSse<T>(
  url: string,
  onProgress: (event: AgentProgressStep) => void
): Promise<T> {
  const res = await safeFetch(url, { method: 'POST' });
  if (!res.ok) {
    throw new ApiError(await parseErrorMessage(res), res.status);
  }
  if (!res.body) {
    throw new ApiError('The server did not return a progress stream.');
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let finalResult: T | null = null;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let sepIndex = buffer.indexOf('\n\n');
    while (sepIndex !== -1) {
      const rawBlock = buffer.slice(0, sepIndex).trim();
      buffer = buffer.slice(sepIndex + 2);
      sepIndex = buffer.indexOf('\n\n');

      if (!rawBlock) continue;
      let eventName = 'message';
      const dataLines: string[] = [];
      for (const line of rawBlock.split('\n')) {
        if (line.startsWith('event:')) {
          eventName = line.slice(6).trim();
        } else if (line.startsWith('data:')) {
          dataLines.push(line.slice(5).trim());
        }
      }
      if (dataLines.length === 0) continue;
      const parsed = JSON.parse(dataLines.join('\n')) as Record<string, unknown>;
      if (eventName === 'progress') {
        onProgress(parsed as unknown as AgentProgressStep);
      } else if (eventName === 'error') {
        const msg =
          typeof parsed.detail === 'string'
            ? parsed.detail
            : 'The AI agent could not finish this request.';
        throw new ApiError(msg);
      } else if (eventName === 'result') {
        finalResult = parsed as unknown as T;
      }
    }
  }

  if (finalResult === null) {
    throw new ApiError('The AI agent stream ended before returning a result. Please try again.');
  }
  return finalResult;
}

export async function fetchUnderstanding(datasetId: string): Promise<UnderstandingResponse> {
  const res = await safeFetch(`/api/datasets/${encodeURIComponent(datasetId)}/understanding`);
  if (!res.ok) {
    throw new ApiError(await parseErrorMessage(res), res.status);
  }
  return (await res.json()) as UnderstandingResponse;
}

export async function runUnderstandingAgent(
  datasetId: string,
  force: boolean,
  onProgress: (step: AgentProgressStep) => void
): Promise<UnderstandingResponse> {
  const url = `/api/datasets/${encodeURIComponent(datasetId)}/understanding/run?force=${force ? 'true' : 'false'}`;
  return streamAgentSse<UnderstandingResponse>(url, onProgress);
}

export async function saveUnderstandingCorrections(
  datasetId: string,
  corrections: Array<{
    column_name: string;
    role?: ColumnRole | '';
    description?: string;
    allow_labels?: boolean;
  }>
): Promise<UnderstandingResponse> {
  const res = await safeFetch(
    `/api/datasets/${encodeURIComponent(datasetId)}/understanding/corrections`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ corrections }),
    }
  );
  if (!res.ok) {
    throw new ApiError(await parseErrorMessage(res), res.status);
  }
  return (await res.json()) as UnderstandingResponse;
}

export async function fetchCleaningState(datasetId: string): Promise<CleaningStateResponse> {
  const res = await safeFetch(`/api/datasets/${encodeURIComponent(datasetId)}/cleaning`);
  if (!res.ok) {
    throw new ApiError(await parseErrorMessage(res), res.status);
  }
  return (await res.json()) as CleaningStateResponse;
}

export async function runCleaningAgent(
  datasetId: string,
  force: boolean,
  onProgress: (step: AgentProgressStep) => void
): Promise<CleaningStateResponse> {
  const url = `/api/datasets/${encodeURIComponent(datasetId)}/cleaning/run?force=${force ? 'true' : 'false'}`;
  return streamAgentSse<CleaningStateResponse>(url, onProgress);
}

export async function previewCleaningActions(
  datasetId: string,
  actions: SelectedCleaningAction[]
): Promise<CleaningPreviewResponse> {
  const res = await safeFetch(`/api/datasets/${encodeURIComponent(datasetId)}/cleaning/preview`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ actions }),
  });
  if (!res.ok) {
    throw new ApiError(await parseErrorMessage(res), res.status);
  }
  return (await res.json()) as CleaningPreviewResponse;
}

export async function applyCleaningActions(
  datasetId: string,
  actions: SelectedCleaningAction[]
): Promise<CleaningStateResponse> {
  const res = await safeFetch(`/api/datasets/${encodeURIComponent(datasetId)}/cleaning/apply`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ actions }),
  });
  if (!res.ok) {
    throw new ApiError(await parseErrorMessage(res), res.status);
  }
  return (await res.json()) as CleaningStateResponse;
}

export async function undoCleaningStep(datasetId: string): Promise<CleaningStateResponse> {
  const res = await safeFetch(`/api/datasets/${encodeURIComponent(datasetId)}/cleaning/undo`, {
    method: 'POST',
  });
  if (!res.ok) {
    throw new ApiError(await parseErrorMessage(res), res.status);
  }
  return (await res.json()) as CleaningStateResponse;
}

export function getCleaningDownloadUrl(datasetId: string, format: 'csv' | 'xlsx'): string {
  return `/api/datasets/${encodeURIComponent(datasetId)}/cleaning/download?format=${format}`;
}

// --- Phase 3: Chat APIs ---

export async function fetchChatDatasets(): Promise<ChatDatasetOption[]> {
  const res = await safeFetch('/api/chat/datasets');
  if (!res.ok) {
    throw new ApiError(await parseErrorMessage(res), res.status);
  }
  return (await res.json()) as ChatDatasetOption[];
}

export async function fetchChatSessions(): Promise<ChatSessionSummary[]> {
  const res = await safeFetch('/api/chat/sessions');
  if (!res.ok) {
    throw new ApiError(await parseErrorMessage(res), res.status);
  }
  return (await res.json()) as ChatSessionSummary[];
}

export async function fetchChatSessionDetail(sessionId: string): Promise<ChatSessionDetail> {
  const res = await safeFetch(`/api/chat/sessions/${encodeURIComponent(sessionId)}`);
  if (!res.ok) {
    throw new ApiError(await parseErrorMessage(res), res.status);
  }
  return (await res.json()) as ChatSessionDetail;
}

export async function deleteChatSession(sessionId: string): Promise<void> {
  const res = await safeFetch(`/api/chat/sessions/${encodeURIComponent(sessionId)}`, {
    method: 'DELETE',
  });
  if (!res.ok) {
    throw new ApiError(await parseErrorMessage(res), res.status);
  }
}

export interface ChatAskStreamCallbacks {
  onSession: (session: ChatSessionSummary, userMessage: ChatMessage) => void;
  onProgress: (step: AgentProgressStep) => void;
}

export async function askChatStream(
  payload: {
    dataset_id: string;
    version_number: number;
    question: string;
    session_id?: string | null;
  },
  callbacks: ChatAskStreamCallbacks
): Promise<{ session_id: string; assistant_message: ChatMessage }> {
  const res = await safeFetch('/api/chat/ask', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    throw new ApiError(await parseErrorMessage(res), res.status);
  }
  if (!res.body) {
    throw new ApiError('The server did not return a response stream.');
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let finalResult: { session_id: string; assistant_message: ChatMessage } | null = null;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let sepIndex = buffer.indexOf('\n\n');
    while (sepIndex !== -1) {
      const rawBlock = buffer.slice(0, sepIndex).trim();
      buffer = buffer.slice(sepIndex + 2);
      sepIndex = buffer.indexOf('\n\n');

      if (!rawBlock) continue;
      let eventName = 'message';
      const dataLines: string[] = [];
      for (const line of rawBlock.split('\n')) {
        if (line.startsWith('event:')) {
          eventName = line.slice(6).trim();
        } else if (line.startsWith('data:')) {
          dataLines.push(line.slice(5).trim());
        }
      }
      if (dataLines.length === 0) continue;
      const parsed = JSON.parse(dataLines.join('\n')) as Record<string, unknown>;
      if (eventName === 'session') {
        callbacks.onSession(
          parsed.session as ChatSessionSummary,
          parsed.user_message as ChatMessage
        );
      } else if (eventName === 'progress') {
        callbacks.onProgress(parsed as unknown as AgentProgressStep);
      } else if (eventName === 'error') {
        const msg =
          typeof parsed.detail === 'string'
            ? parsed.detail
            : 'Something went wrong while answering your question.';
        throw new ApiError(msg);
      } else if (eventName === 'result') {
        finalResult = parsed as unknown as { session_id: string; assistant_message: ChatMessage };
      }
    }
  }

  if (!finalResult) {
    throw new ApiError('The response stream ended early. Please try again.');
  }
  return finalResult;
}

export interface ChatInvestigateStreamCallbacks {
  onSession: (session: ChatSessionSummary, userMessage: ChatMessage) => void;
  onProgress: (step: AgentProgressStep) => void;
  onCheck: (check: InvestigationCheck) => void;
}

export async function investigateChatStream(
  payload: {
    dataset_id: string;
    version_number: number;
    question: string;
    session_id?: string | null;
  },
  callbacks: ChatInvestigateStreamCallbacks
): Promise<{ session_id: string; assistant_message: ChatMessage }> {
  const res = await safeFetch('/api/chat/investigate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    throw new ApiError(await parseErrorMessage(res), res.status);
  }
  if (!res.body) {
    throw new ApiError('The server did not return a response stream.');
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let finalResult: { session_id: string; assistant_message: ChatMessage } | null = null;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let sepIndex = buffer.indexOf('\n\n');
    while (sepIndex !== -1) {
      const rawBlock = buffer.slice(0, sepIndex).trim();
      buffer = buffer.slice(sepIndex + 2);
      sepIndex = buffer.indexOf('\n\n');

      if (!rawBlock) continue;
      let eventName = 'message';
      const dataLines: string[] = [];
      for (const line of rawBlock.split('\n')) {
        if (line.startsWith('event:')) {
          eventName = line.slice(6).trim();
        } else if (line.startsWith('data:')) {
          dataLines.push(line.slice(5).trim());
        }
      }
      if (dataLines.length === 0) continue;
      const parsed = JSON.parse(dataLines.join('\n')) as Record<string, unknown>;
      if (eventName === 'session') {
        callbacks.onSession(
          parsed.session as ChatSessionSummary,
          parsed.user_message as ChatMessage
        );
      } else if (eventName === 'progress') {
        callbacks.onProgress(parsed as unknown as AgentProgressStep);
      } else if (eventName === 'check') {
        callbacks.onCheck(parsed as unknown as InvestigationCheck);
      } else if (eventName === 'error') {
        const msg =
          typeof parsed.detail === 'string'
            ? parsed.detail
            : 'Something went wrong during the investigation.';
        throw new ApiError(msg);
      } else if (eventName === 'result') {
        finalResult = parsed as unknown as { session_id: string; assistant_message: ChatMessage };
      }
    }
  }

  if (!finalResult) {
    throw new ApiError('The investigation stream ended early. Please try again.');
  }
  return finalResult;
}

// --- Phase 4: Dashboards APIs ---

export async function fetchSavedDashboards(): Promise<DashboardSummary[]> {
  const res = await safeFetch('/api/dashboards');
  if (!res.ok) {
    throw new ApiError(await parseErrorMessage(res), res.status);
  }
  return (await res.json()) as DashboardSummary[];
}

export async function createDashboard(payload: {
  dataset_id: string;
  version_number: number;
  prompt?: string;
  auto?: boolean;
}): Promise<DashboardDetail> {
  const res = await safeFetch('/api/dashboards', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    throw new ApiError(await parseErrorMessage(res), res.status);
  }
  return (await res.json()) as DashboardDetail;
}

export async function fetchDashboardDetail(dashboardId: string): Promise<DashboardDetail> {
  const res = await safeFetch(`/api/dashboards/${encodeURIComponent(dashboardId)}`);
  if (!res.ok) {
    throw new ApiError(await parseErrorMessage(res), res.status);
  }
  return (await res.json()) as DashboardDetail;
}

export async function sendDashboardFollowup(
  dashboardId: string,
  prompt: string
): Promise<DashboardDetail> {
  const res = await safeFetch(`/api/dashboards/${encodeURIComponent(dashboardId)}/followup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt }),
  });
  if (!res.ok) {
    throw new ApiError(await parseErrorMessage(res), res.status);
  }
  return (await res.json()) as DashboardDetail;
}

export async function patchDashboardChart(
  dashboardId: string,
  chartId: string,
  patch: { chart_type?: ChartType; size?: 'half' | 'full'; top_n?: number; title?: string }
): Promise<DashboardDetail> {
  const res = await safeFetch(
    `/api/dashboards/${encodeURIComponent(dashboardId)}/charts/${encodeURIComponent(chartId)}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    }
  );
  if (!res.ok) {
    throw new ApiError(await parseErrorMessage(res), res.status);
  }
  return (await res.json()) as DashboardDetail;
}

export async function deleteDashboardChart(
  dashboardId: string,
  chartId: string
): Promise<DashboardDetail> {
  const res = await safeFetch(
    `/api/dashboards/${encodeURIComponent(dashboardId)}/charts/${encodeURIComponent(chartId)}`,
    { method: 'DELETE' }
  );
  if (!res.ok) {
    throw new ApiError(await parseErrorMessage(res), res.status);
  }
  return (await res.json()) as DashboardDetail;
}

export async function undoDashboardLastChange(dashboardId: string): Promise<DashboardDetail> {
  const res = await safeFetch(`/api/dashboards/${encodeURIComponent(dashboardId)}/undo`, {
    method: 'POST',
  });
  if (!res.ok) {
    throw new ApiError(await parseErrorMessage(res), res.status);
  }
  return (await res.json()) as DashboardDetail;
}

export async function deleteSavedDashboard(dashboardId: string): Promise<void> {
  const res = await safeFetch(`/api/dashboards/${encodeURIComponent(dashboardId)}`, {
    method: 'DELETE',
  });
  if (!res.ok) {
    throw new ApiError(await parseErrorMessage(res), res.status);
  }
}

// --- Phase 5: Reports APIs ---

export async function fetchSavedReports(): Promise<ReportSummary[]> {
  const res = await safeFetch('/api/reports');
  if (!res.ok) {
    throw new ApiError(await parseErrorMessage(res), res.status);
  }
  return (await res.json()) as ReportSummary[];
}

export async function generateReport(payload: {
  dataset_id: string;
  version_number: number;
  dashboard_id?: string | null;
  prompt: string;
}): Promise<ReportDetail> {
  const res = await safeFetch('/api/reports/generate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    throw new ApiError(await parseErrorMessage(res), res.status);
  }
  return (await res.json()) as ReportDetail;
}

export async function fetchReportDetail(reportId: string): Promise<ReportDetail> {
  const res = await safeFetch(`/api/reports/${encodeURIComponent(reportId)}`);
  if (!res.ok) {
    throw new ApiError(await parseErrorMessage(res), res.status);
  }
  return (await res.json()) as ReportDetail;
}

export async function updateReport(
  reportId: string,
  payload: {
    title?: string;
    summary?: string;
    key_findings?: ReportKeyFinding[];
    suggested_actions?: string[];
    possible_causes?: string[];
    limitations?: string;
    recheck: boolean;
  }
): Promise<ReportDetail> {
  const res = await safeFetch(`/api/reports/${encodeURIComponent(reportId)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    throw new ApiError(await parseErrorMessage(res), res.status);
  }
  return (await res.json()) as ReportDetail;
}

export async function recheckReport(reportId: string): Promise<ReportDetail> {
  const res = await safeFetch(`/api/reports/${encodeURIComponent(reportId)}/recheck`, {
    method: 'POST',
  });
  if (!res.ok) {
    throw new ApiError(await parseErrorMessage(res), res.status);
  }
  return (await res.json()) as ReportDetail;
}

export async function deleteSavedReport(reportId: string): Promise<void> {
  const res = await safeFetch(`/api/reports/${encodeURIComponent(reportId)}`, {
    method: 'DELETE',
  });
  if (!res.ok) {
    throw new ApiError(await parseErrorMessage(res), res.status);
  }
}

export function getReportDownloadUrl(reportId: string, format: 'pdf' | 'docx'): string {
  return `/api/reports/${encodeURIComponent(reportId)}/download?format=${format}`;
}

// --- Combine two uploaded files ---

export async function suggestCombineColumns(payload: {
  left_dataset_id: string;
  left_version_number: number;
  right_dataset_id: string;
  right_version_number: number;
}): Promise<CombineSuggestResponse> {
  const res = await safeFetch('/api/combine/suggest', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    throw new ApiError(await parseErrorMessage(res), res.status);
  }
  return (await res.json()) as CombineSuggestResponse;
}

export async function previewCombineFiles(payload: {
  left_dataset_id: string;
  left_version_number: number;
  right_dataset_id: string;
  right_version_number: number;
  left_key: string;
  right_key: string;
  mode: CombineMode;
  dedupe_exact_file2: boolean;
}): Promise<CombinePreviewResponse> {
  const res = await safeFetch('/api/combine/preview', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    throw new ApiError(await parseErrorMessage(res), res.status);
  }
  return (await res.json()) as CombinePreviewResponse;
}

export async function saveCombinedFile(payload: {
  left_dataset_id: string;
  left_version_number: number;
  right_dataset_id: string;
  right_version_number: number;
  left_key: string;
  right_key: string;
  mode: CombineMode;
  dedupe_exact_file2: boolean;
  confirmed: boolean;
  allow_multiply_totals: boolean;
  output_name?: string;
}): Promise<DatasetDetail> {
  const res = await safeFetch('/api/combine/save', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    throw new ApiError(await parseErrorMessage(res), res.status);
  }
  return (await res.json()) as DatasetDetail;
}
