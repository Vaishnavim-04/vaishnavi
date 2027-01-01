import { useState } from 'react';
import { Columns3, Eye, Merge, ShieldCheck } from 'lucide-react';
import { CombineFilesPanel } from '../components/CombineFilesPanel';
import { DatasetWorkspace } from '../components/DatasetWorkspace';
import { PdfTableSelector } from '../components/PdfTableSelector';
import { SheetSelector } from '../components/SheetSelector';
import { UploadDropzone } from '../components/UploadDropzone';
import {
  ApiError,
  inspectExcelFile,
  inspectPdfFile,
  uploadDatasetFile,
} from '../lib/api';
import { getFileExtension } from '../lib/format';
import type {
  DatasetDetail,
  ExcelInspectResponse,
  PdfInspectResponse,
} from '../types/dataset';

interface HomeUploadPageProps {
  maxUploadMb: number;
  uploadedCount: number;
  currentDataset: DatasetDetail | null;
  onDatasetUploaded: (dataset: DatasetDetail) => void;
  onClearCurrent: () => void;
  onGoToChat: () => void;
  onGoToDashboards: () => void;
  onGoToReports: () => void;
}

export function HomeUploadPage({
  maxUploadMb,
  uploadedCount,
  currentDataset,
  onDatasetUploaded,
  onClearCurrent,
  onGoToChat,
  onGoToDashboards,
  onGoToReports,
}: HomeUploadPageProps) {
  const [isBusy, setIsBusy] = useState(false);
  const [busyLabel, setBusyLabel] = useState('Reading your file...');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [showCombine, setShowCombine] = useState(false);
  const [pendingExcel, setPendingExcel] = useState<{
    file: File;
    info: ExcelInspectResponse;
  } | null>(null);
  const [pendingPdf, setPendingPdf] = useState<{
    file: File;
    info: PdfInspectResponse;
  } | null>(null);

  const handleUploadFinal = async (file: File, sheetName?: string, tableId?: string) => {
    setIsBusy(true);
    setBusyLabel(
      tableId
        ? 'Importing selected PDF table...'
        : sheetName
          ? `Importing sheet "${sheetName}"...`
          : 'Reading and checking your file...'
    );
    setErrorMessage(null);
    try {
      const detail = await uploadDatasetFile(file, sheetName, tableId);
      setPendingExcel(null);
      setPendingPdf(null);
      onDatasetUploaded(detail);
    } catch (err) {
      setErrorMessage(
        err instanceof ApiError ? err.message : 'Could not upload that file. Please try again.'
      );
    } finally {
      setIsBusy(false);
    }
  };

  const handleFileAccepted = async (file: File) => {
    setErrorMessage(null);
    const ext = getFileExtension(file.name);

    if (ext === '.xlsx') {
      setIsBusy(true);
      setBusyLabel('Checking sheets in your workbook...');
      try {
        const info = await inspectExcelFile(file);
        const nonEmptySheets = info.sheets.filter((s) => !s.is_empty);
        if (info.sheets.length > 1) {
          setPendingExcel({ file, info });
          setIsBusy(false);
          return;
        }
        if (nonEmptySheets.length === 0) {
          setErrorMessage(
            'This Excel workbook appears to be empty. Please upload a file that contains data.'
          );
          setIsBusy(false);
          return;
        }
        await handleUploadFinal(file, nonEmptySheets[0].name);
      } catch (err) {
        setErrorMessage(
          err instanceof ApiError
            ? err.message
            : 'Could not read that Excel file. Please make sure it is a valid .xlsx workbook.'
        );
        setIsBusy(false);
      }
      return;
    }

    if (ext === '.pdf') {
      setIsBusy(true);
      setBusyLabel('Scanning your PDF for structured tables...');
      try {
        const info = await inspectPdfFile(file);
        setPendingPdf({ file, info });
        setIsBusy(false);
      } catch (err) {
        setErrorMessage(
          err instanceof ApiError
            ? err.message
            : 'Could not extract tables from that PDF. Please try a text-based PDF, CSV, or Excel file.'
        );
        setIsBusy(false);
      }
      return;
    }

    await handleUploadFinal(file);
  };

  if (showCombine) {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Home &amp; Upload
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Match two uploaded files into a new combined copy.
          </p>
        </div>
        <CombineFilesPanel
          initialLeftDatasetId={currentDataset?.id}
          onCombinedSaved={(detail) => {
            setShowCombine(false);
            onDatasetUploaded(detail);
          }}
          onCancel={() => setShowCombine(false)}
        />
      </div>
    );
  }

  if (currentDataset) {
    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
              Home &amp; Upload
            </h1>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              Your file has been saved to History and is ready to inspect, clean, or analyze.
            </p>
          </div>
          {uploadedCount >= 2 && (
            <button
              type="button"
              onClick={() => setShowCombine(true)}
              className="inline-flex items-center gap-2 rounded-xl border border-indigo-200 bg-indigo-50 px-3.5 py-2 text-xs font-medium text-indigo-700 hover:bg-indigo-100 dark:border-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-200 dark:hover:bg-indigo-500/25"
            >
              <Merge className="h-3.5 w-3.5" />
              Combine two files
            </button>
          )}
        </div>
        <DatasetWorkspace
          dataset={currentDataset}
          onUploadAnother={onClearCurrent}
          onDatasetUpdated={onDatasetUploaded}
          onGoToChat={onGoToChat}
          onGoToDashboards={onGoToDashboards}
          onGoToReports={onGoToReports}
        />
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-2">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl dark:text-white">
            Upload your data
          </h1>
          <p className="max-w-2xl text-sm leading-relaxed text-slate-500 dark:text-slate-400">
            Upload any table as a CSV, Excel workbook, or text-based PDF. We detect headers,
            encodings, separators, comma-formatted numbers, missing values, and totals automatically
            — without ever changing your original file.
          </p>
        </div>
        {uploadedCount >= 2 && (
          <button
            type="button"
            onClick={() => setShowCombine(true)}
            className="inline-flex shrink-0 items-center gap-2 rounded-xl border border-indigo-200 bg-indigo-50 px-4 py-2.5 text-sm font-medium text-indigo-700 hover:bg-indigo-100 dark:border-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-200 dark:hover:bg-indigo-500/25"
          >
            <Merge className="h-4 w-4" />
            Combine two files
          </button>
        )}
      </div>

      {pendingExcel ? (
        <SheetSelector
          filename={pendingExcel.info.filename}
          fileSizeBytes={pendingExcel.info.file_size_bytes}
          sheets={pendingExcel.info.sheets}
          isSubmitting={isBusy}
          onConfirm={(sheetName) => void handleUploadFinal(pendingExcel.file, sheetName)}
          onCancel={() => {
            setPendingExcel(null);
            setErrorMessage(null);
          }}
        />
      ) : pendingPdf ? (
        <PdfTableSelector
          info={pendingPdf.info}
          isSubmitting={isBusy}
          onConfirm={(tableId) => void handleUploadFinal(pendingPdf.file, undefined, tableId)}
          onCancel={() => {
            setPendingPdf(null);
            setErrorMessage(null);
          }}
        />
      ) : (
        <UploadDropzone
          maxUploadMb={maxUploadMb}
          isBusy={isBusy}
          busyLabel={busyLabel}
          errorMessage={errorMessage}
          onError={setErrorMessage}
          onFileAccepted={(file) => void handleFileAccepted(file)}
        />
      )}

      {(pendingExcel || pendingPdf) && errorMessage && (
        <div
          role="alert"
          className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/50 dark:text-rose-200"
        >
          {errorMessage}
        </div>
      )}

      {/* First-time guidance (domain-agnostic, zero static data) */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="text-xs font-semibold uppercase tracking-wide text-indigo-600 dark:text-indigo-400">
          How it works
        </div>
        <ol className="mt-3 grid gap-4 text-sm sm:grid-cols-3">
          <li className="space-y-1">
            <div className="font-semibold text-slate-900 dark:text-white">
              1. Upload &amp; check headers
            </div>
            <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
              Drop a `.csv`, `.xlsx`, or text-based `.pdf`. Pick your sheet or PDF table, verify
              headers, and review detected totals.
            </p>
          </li>
          <li className="space-y-1">
            <div className="font-semibold text-slate-900 dark:text-white">
              2. Understand &amp; clean safely
            </div>
            <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
              Confirm column roles, review detected issues, and approve only the fixes you want on a
              new copy.
            </p>
          </li>
          <li className="space-y-1">
            <div className="font-semibold text-slate-900 dark:text-white">
              3. Ask, chart &amp; report
            </div>
            <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
              Use Chat for verified answers, Dashboards for interactive Plotly charts, and Reports
              for quality-checked PDF &amp; Word exports.
            </p>
          </li>
        </ol>
      </div>

      {/* Key assurances */}
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-400">
            <ShieldCheck className="h-4.5 w-4.5" />
          </div>
          <h3 className="mt-3 text-sm font-semibold text-slate-900 dark:text-white">
            Safe by design
          </h3>
          <p className="mt-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
            Every uploaded file is kept untouched. Cleaning, queries, and charts always run on a
            read-only copy.
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-400">
            <Columns3 className="h-4.5 w-4.5" />
          </div>
          <h3 className="mt-3 text-sm font-semibold text-slate-900 dark:text-white">
            Ready for messy files
          </h3>
          <p className="mt-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
            Handles encodings, separators, multi-row/merged headers, Indian-format numbers, and
            multi-page PDF tables clearly.
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-400">
            <Eye className="h-4.5 w-4.5" />
          </div>
          <h3 className="mt-3 text-sm font-semibold text-slate-900 dark:text-white">
            Verified numbers only
          </h3>
          <p className="mt-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
            Every count, total, chart, and report finding is calculated directly from your uploaded
            file — never guessed by the AI.
          </p>
        </div>
      </div>
    </div>
  );
}
