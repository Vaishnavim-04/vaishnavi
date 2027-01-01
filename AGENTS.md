# AGENTS.md — AI-Powered Data Analyst

This file defines the shared goal, architecture, rules, and roadmap for all phases of **AI-Powered Data Analyst**. Follow every rule in all future prompts and phases.

## Goal
Non-technical users upload tabular data, chat with an AI assistant, and get insights, dashboards, and business reports without knowing SQL or Python.

## Final Features (Roadmap Context)
- Upload `.csv` and `.xlsx` files; later, tables extracted from PDFs
- Multi-agent system (built incrementally starting Phase 2):
  - Orchestrator
  - Data Understanding
  - Data Cleaning
  - Data Analyst
  - Visualization (dashboards from user questions)
  - Report Generator
  - Quality Checker
- Sections: Home & Upload, Chat, Dashboards, Reports, History

## Tech Stack
- **Frontend:** React + TypeScript + Vite + Tailwind CSS + Plotly (charts added in Phase 4)
- **Backend:** Python, FastAPI, Pandas, DuckDB (for SQL)
- **Storage:** SQLite (metadata, history, logs) + immutable original files on disk
- **Agents (from Phase 2):** LangGraph (`langgraph`) + `langchain-google-genai`
- **LLM (from Phase 2):** Google Gemini API via unified `google-genai` SDK; API key and model name configured exclusively in `.env` (verify current model names and library versions against official docs when upgrading)

## Core Rules (Mandatory Across All Phases)
1. **Grounded numbers only:** All numbers, statistics, counts, and table results must come from **Pandas / DuckDB**, never from LLM guesses or estimations.
2. **Never modify the original file:** Store every uploaded file untouched under `backend/storage/originals/`. Data cleaning and transformations must always work on a copy and log each change.
3. **Restricted code & SQL execution:** Any AI-generated code or SQL (from Phase 2 onward) must run inside strict restrictions (read-only/allowlisted operations, no filesystem/network escape, timeouts, resource limits).
4. **Never hardcode API keys or secrets:** Keep `GEMINI_API_KEY`, `GEMINI_MODEL`, limits, and paths in `.env` (with `.env.example` committed and `.env` gitignored).
5. **NO static, mock, or seeded data anywhere in the project:**
   - Do not create sample datasets (`sample_data/`, `sales.csv`, etc.), `/api/sample` endpoints, sample download links, or "Try sample data" buttons.
   - Do not include mock, placeholder, seeded, or hardcoded data, statistics, charts, AI responses, or history records.
   - Everything displayed in the app must come from files the user actually uploads.
   - Always show friendly, plain-language empty states when no data exists yet.
6. **Domain-agnostic / any tabular dataset:**
   - The app must work with **any** tabular dataset, not only sales data.
   - Never hardcode column names or assume a specific business domain in parsing logic, queries, prompts, or UI copy.
7. **Handle messy real-world files gracefully:**
   - Support varied text encodings (e.g., UTF-8, UTF-8 with BOM, UTF-16, Windows-1252, Latin-1) and delimiters (comma, semicolon, tab, pipe).
   - Handle empty columns, completely empty rows, duplicate headers, missing/blank headers, and mixed data types without crashing.
   - Always keep the original file unchanged and surface clear, plain-language notes about any parsing adjustments or detected quirks (e.g., renamed duplicate/blank headers, empty columns, mixed-type cells).
8. **Temporary test files stay outside the project:**
   - When generating files for automated or manual testing, create them in a temporary directory outside the repository and delete them (plus any test records uploaded into local storage) after testing.
9. **Plain, friendly language:**
   - Write UI text for non-technical users with zero jargon (avoid raw dtype names like `object`, `int64`, `float64`, `datetime64[ns]`, or raw stack traces).
10. **Stop at the requested phase:**
    - Unfinished sections must be clearly marked **"Coming soon"** with no faked functionality.

## Phases
1. Foundation, UI, upload and preview
2. Data Understanding and Cleaning agents
3. Orchestrator, Analyst agent and chatbot
4. Visualization agent and dashboards
5. Quality Checker and Report Generator
6. **History, PDF support, polish and testing** *(current)*
