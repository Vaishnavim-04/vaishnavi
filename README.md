# AI-Powered Data Analyst

A plain-language, multi-agent data analysis workspace where non-technical users upload **CSV**, **Excel (`.xlsx`)**, or **text-based PDF** files with tables, inspect and clean copies safely, ask questions in Chat, build interactive Plotly dashboards, and generate quality-checked PDF and Word reports — without knowing SQL or Python.

> **Status: All 6 Phases Complete.**
> **No static, mock, or seeded data** is included anywhere in this repository — every figure, chart, chat answer, and report comes strictly from files you upload.

---

## Architecture & Agent Roles

```text
React + TypeScript + Tailwind + Lazy Plotly (frontend/)
        │  (/api proxy)
FastAPI Backend (backend/app/)
 ├── Upload & Parsers   ── CSV (encodings/delimiters), Excel (merged/multi-row headers), PDF (pdfplumber)
 ├── Privacy Layer      ── Whole-payload PII masking, sensitive-sample withholding, *_name override
 ├── SQL Sandbox        ── Read-only DuckDB SELECT (REPLACE() allowed, writes/external blocked, 5s timeout)
 ├── Safe Exporter      ── Formula-safe CSV/XLSX (keeps real numbers like -50) + HarfBuzz PDF / Word + PNG charts
 ├── SQLite Storage     ── Metadata, understanding, versions, logs, chats, dashboards, reports
 └── Immutable Storage  ── Original uploads in backend/storage/originals/ (never modified)
                           Cleaned snapshot copies in backend/storage/cleaned/
```

| Agent (LangGraph) | Role | Grounding & Safety |
| --- | --- | --- |
| **Data Understanding** | Explains what a dataset appears to be, column meanings, and semantic roles (`date`, `category`, `measure`, `id`, `name`, `contact`, `address`, `free_text`, etc.). | Flags uncertain guesses; user corrections persist and guide Cleaning, Chat, and Dashboards. |
| **Data Cleaning** | Scans for missing values, duplicates, spelling/case/whitespace mismatches, wrong types, invalid dates, and possible outliers. | Pandas does all detection/counting/cleaning; nothing auto-selected; individual `old → new` pair approval; applies to a copy with Change Log, Undo, and formula-safe download. |
| **Orchestrator** | Routes chat requests (`dataset_info`, `analyst`, `clarify`, `cannot_answer`, `workspace_hint`). | Asks a clarifying question when ambiguous; answers *"what is this data about?"* without running SQL. |
| **Data Analyst** | Answers totals, comparisons, rankings, trends, contribution-to-change, and *"why"* questions with follow-ups. | Gemini proposes read-only SQL; DuckDB computes every number. Never sends raw rows to Gemini; labels *"why"* causes as unverified guesses; warns on incomplete periods. |
| **Investigator** | Triggered via **Investigate** in Chat: tests up to 5 hypotheses adaptively inside the safe SQL sandbox and builds a live evidence timeline. | Max 5 SQL checks & 6 Gemini calls (call #6 reserved for the conclusion). Code verifies every verdict (forces `inconclusive` on mismatch/raw rows/empty results). Compares partial months like-for-like by day range; in no-date files, compares categories/columns without claiming change over time. Keeps completed checks if Gemini times out. |
| **Visualization** | Builds KPI cards and interactive Plotly dashboards (or applies surgical follow-ups). | Excludes detected total/subtotal rows; handles wide category columns via `UNION ALL`; pie/donut restricted to 2–8 non-negative parts; Undo last change; PNG export. |
| **Report Generator** | Drafts executive summary, data overview, quality notes, linked key findings, charts, suggested actions, possible causes, and limitations. | Every finding links to a real DuckDB result table; supports inline editing, PDF & Word export with embedded charts. |
| **Quality Checker** | Code-first verification of numbers, percentages, rankings, direction (*increased/decreased*), double counting, and incomplete periods, plus AI claim audit. | Unmatched items are always **`not_verified`** (never passed). Max 1 auto-correction followed by a mandatory re-check. Never marks `fully_verified` if any check failed or did not run. |

---

## Prerequisites
- **Python 3.12+** (recommended) and optionally [`uv`](https://docs.astral.sh/uv/)
- **Node.js 20+** and `npm`

---

## 1. Environment Setup (`.env`)
Copy `.env.example` to `.env` in the project root:

**Windows PowerShell:**
```powershell
Copy-Item .env.example .env
```

Set your Gemini API key and model name (never hardcode keys in source code):
```env
GEMINI_API_KEY=your_key_here
GEMINI_MODEL=gemini-3.5-flash-lite
MAX_UPLOAD_MB=25
DATABASE_PATH=backend/storage/app.db
UPLOAD_DIR=backend/storage/originals
CORS_ORIGINS=http://localhost:5173,http://127.0.0.1:5173
```

---

## 2. Backend Setup & Run (FastAPI)

```powershell
cd backend
uv venv .venv --python 3.12
uv pip install --python .venv\Scripts\python.exe -r requirements.txt
.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

API health check: `http://127.0.0.1:8000/api/health`

---

## 3. Frontend Setup & Run (React + Vite)

In a **second terminal**:
```powershell
cd frontend
npm install
npm run dev
```

Open `http://127.0.0.1:5173`. Production build check: `npm run build`.

---

## 5-Minute Demo Script (Using Your Own File)
1. **Upload (1 min):** Drop a `.csv`, `.xlsx`, or text-based `.pdf` on **Home & Upload**. For Excel pick a sheet; for PDF inspect detected tables (toggle **Keep pages separate** if merged across pages). Check the **Preview** tab (row/column counts, Indian comma numbers converted, flagged `Total?` rows, **Change header rows** editor).
2. **Understand & Clean (1 min):** Open **Understand** → click **Understand my data** → review uncertain guesses, optionally edit a role or allow a non-personal `*_name` column. Switch to **Clean** → review Pandas-detected issues (nothing selected by default), preview a single spelling pair or duplicate removal, apply to a new copy, inspect Change Log, and try **Undo**.
3. **Chat & Investigate (1 min):** Open **Chat** → pick your file & version (`Original v0` or `Cleaned vN`) → click a suggested question or ask *"What is this dataset about?"*, then a ranking/comparison follow-up. Expand **How this was calculated** to verify the read-only SQL. Next, type a *"why"* question and click **Investigate** to watch the live step-by-step timeline test hypotheses, verify verdicts, and write an evidence-backed conclusion.
4. **Dashboards (1 min):** Open **Dashboards** → click **Auto dashboard** → inspect KPIs & Plotly charts → send a follow-up (e.g., *"add a chart comparing ..."* or *"show only the top 10"*) → switch chart type / download PNG → try **Undo last change**.
5. **Reports & History (1 min):** Open **Reports** → optionally link your saved dashboard → click **Generate report** → inspect the **Quality Check scorecard** and linked evidence drawers → edit text to see the **`OUTDATED`** status badge → click **Re-check** → download **PDF** and **Word**. Open **History** to reopen or delete files, chats, dashboards, and reports.

---

## Known Limitations
- **Scanned / image-only PDFs:** Only text-based PDFs with selectable text are extracted; no OCR or guessing is performed. PDF limits default to 50 pages and 25 seconds.
- **Automated PII masking:** Reduces risk across headers, stats, top values, user corrections, and chat prompts — and always masks emails, phone numbers, and street addresses — but is **not perfect**. Avoid uploading highly sensitive personal data.
- **Devanagari PDF shaping:** PDF body text, titles, and tables use `fpdf2` + `uharfbuzz` (`script="deva"` automatically selected for Devanagari text) with `Nirmala.ttf` on Windows, shaping Hindi & Marathi conjuncts cleanly alongside English, `₹`, and `€`. Embedded `matplotlib` chart PNG labels may still show unshaped Indic ligatures (Word `.docx` delegates shaping to Word/LibreOffice).
- **Gemini model latency:** Model availability and response speed depend on your Google AI Studio quota and region (during testing, `gemini-3.5-flash-lite` responded reliably while `gemini-4-hydrogen` and `gemini-3.5-flash` experienced `504 DEADLINE_EXCEEDED`).
- **Browser UI automation:** Chrome remote debugging was unavailable in this environment, so visual interactive browser verification should be performed manually in your browser.
