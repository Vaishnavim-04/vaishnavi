import json
import sqlite3
from typing import Any, Optional

from app.config import DATABASE_PATH


def _connect() -> sqlite3.Connection:
    DATABASE_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(DATABASE_PATH), check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL;")
    conn.execute("PRAGMA foreign_keys=ON;")
    return conn


def init_db() -> None:
    with _connect() as conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS app_meta (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS datasets (
                id TEXT PRIMARY KEY,
                original_filename TEXT NOT NULL,
                stored_filename TEXT NOT NULL,
                file_type TEXT NOT NULL,
                file_size_bytes INTEGER NOT NULL,
                sheet_name TEXT,
                row_count INTEGER NOT NULL,
                column_count INTEGER NOT NULL,
                missing_cell_count INTEGER NOT NULL,
                duplicate_row_count INTEGER NOT NULL,
                empty_column_count INTEGER NOT NULL,
                mixed_column_count INTEGER NOT NULL,
                encoding_used TEXT,
                delimiter_used TEXT,
                columns_json TEXT NOT NULL,
                notes_json TEXT NOT NULL,
                title_rows_json TEXT NOT NULL DEFAULT '[]',
                header_rows_json TEXT,
                data_start_row INTEGER,
                header_override INTEGER NOT NULL DEFAULT 0,
                total_row_count INTEGER NOT NULL DEFAULT 0,
                uploaded_at TEXT NOT NULL
            )
            """
        )
        # Safe additive migrations for existing Phase 1-3 SQLite databases
        existing_cols = {
            row["name"] for row in conn.execute("PRAGMA table_info(datasets)").fetchall()
        }
        migrations = [
            ("title_rows_json", "TEXT NOT NULL DEFAULT '[]'"),
            ("header_rows_json", "TEXT"),
            ("data_start_row", "INTEGER"),
            ("header_override", "INTEGER NOT NULL DEFAULT 0"),
            ("total_row_count", "INTEGER NOT NULL DEFAULT 0"),
        ]
        for col_name, col_def in migrations:
            if col_name not in existing_cols:
                conn.execute(f"ALTER TABLE datasets ADD COLUMN {col_name} {col_def}")
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS dataset_understanding (
                dataset_id TEXT PRIMARY KEY,
                context_hash TEXT,
                summary TEXT,
                domain_guess TEXT,
                overall_confidence TEXT,
                columns_json TEXT NOT NULL,
                corrections_json TEXT NOT NULL,
                model_used TEXT,
                ai_generated INTEGER NOT NULL DEFAULT 0,
                updated_at TEXT NOT NULL,
                FOREIGN KEY (dataset_id) REFERENCES datasets(id) ON DELETE CASCADE
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS cleaning_versions (
                id TEXT PRIMARY KEY,
                dataset_id TEXT NOT NULL,
                version_number INTEGER NOT NULL,
                stored_filename TEXT,
                row_count INTEGER NOT NULL,
                column_count INTEGER NOT NULL,
                missing_cell_count INTEGER NOT NULL,
                duplicate_row_count INTEGER NOT NULL,
                created_at TEXT NOT NULL,
                UNIQUE(dataset_id, version_number),
                FOREIGN KEY (dataset_id) REFERENCES datasets(id) ON DELETE CASCADE
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS cleaning_logs (
                id TEXT PRIMARY KEY,
                dataset_id TEXT NOT NULL,
                from_version INTEGER NOT NULL,
                to_version INTEGER NOT NULL,
                action_id TEXT NOT NULL,
                action_type TEXT NOT NULL,
                column_name TEXT,
                reason TEXT NOT NULL,
                rows_affected INTEGER NOT NULL,
                params_json TEXT NOT NULL,
                before_summary_json TEXT NOT NULL,
                after_summary_json TEXT NOT NULL,
                applied_at TEXT NOT NULL,
                FOREIGN KEY (dataset_id) REFERENCES datasets(id) ON DELETE CASCADE
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS cleaning_ai_cache (
                dataset_id TEXT PRIMARY KEY,
                context_hash TEXT NOT NULL,
                model_used TEXT NOT NULL,
                explanations_json TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                FOREIGN KEY (dataset_id) REFERENCES datasets(id) ON DELETE CASCADE
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS chat_sessions (
                id TEXT PRIMARY KEY,
                dataset_id TEXT NOT NULL,
                version_number INTEGER NOT NULL DEFAULT 0,
                title TEXT NOT NULL,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                FOREIGN KEY (dataset_id) REFERENCES datasets(id) ON DELETE CASCADE
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS chat_messages (
                id TEXT PRIMARY KEY,
                session_id TEXT NOT NULL,
                role TEXT NOT NULL,
                content_json TEXT NOT NULL,
                created_at TEXT NOT NULL,
                FOREIGN KEY (session_id) REFERENCES chat_sessions(id) ON DELETE CASCADE
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS dashboards (
                id TEXT PRIMARY KEY,
                dataset_id TEXT NOT NULL,
                version_number INTEGER NOT NULL DEFAULT 0,
                title TEXT NOT NULL,
                prompt TEXT NOT NULL,
                spec_json TEXT NOT NULL,
                history_json TEXT NOT NULL DEFAULT '[]',
                excluded_total_rows INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                FOREIGN KEY (dataset_id) REFERENCES datasets(id) ON DELETE CASCADE
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS reports (
                id TEXT PRIMARY KEY,
                dataset_id TEXT NOT NULL,
                version_number INTEGER NOT NULL DEFAULT 0,
                dashboard_id TEXT,
                title TEXT NOT NULL,
                prompt TEXT NOT NULL,
                content_json TEXT NOT NULL,
                evidence_json TEXT NOT NULL,
                quality_report_json TEXT NOT NULL,
                excluded_total_rows INTEGER NOT NULL DEFAULT 0,
                verification_status TEXT NOT NULL DEFAULT 'needs_review',
                status_outdated INTEGER NOT NULL DEFAULT 0,
                quality_checked_at TEXT,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                FOREIGN KEY (dataset_id) REFERENCES datasets(id) ON DELETE CASCADE
            )
            """
        )
        conn.commit()


def _row_to_dict(row: sqlite3.Row) -> dict[str, Any]:
    keys = row.keys()
    raw_hr = row["header_rows_json"] if "header_rows_json" in keys else None
    raw_titles = row["title_rows_json"] if "title_rows_json" in keys else "[]"
    return {
        "id": row["id"],
        "original_filename": row["original_filename"],
        "stored_filename": row["stored_filename"],
        "file_type": row["file_type"],
        "file_size_bytes": row["file_size_bytes"],
        "sheet_name": row["sheet_name"],
        "row_count": row["row_count"],
        "column_count": row["column_count"],
        "missing_cell_count": row["missing_cell_count"],
        "duplicate_row_count": row["duplicate_row_count"],
        "empty_column_count": row["empty_column_count"],
        "mixed_column_count": row["mixed_column_count"],
        "encoding_used": row["encoding_used"],
        "delimiter_used": row["delimiter_used"],
        "columns": json.loads(row["columns_json"]),
        "notes": json.loads(row["notes_json"]),
        "title_rows": json.loads(raw_titles or "[]"),
        "header_rows": json.loads(raw_hr) if raw_hr else [],
        "data_start_row": row["data_start_row"] if ("data_start_row" in keys and row["data_start_row"]) else 2,
        "header_override": bool(row["header_override"]) if "header_override" in keys else False,
        "total_row_count": int(row["total_row_count"]) if ("total_row_count" in keys and row["total_row_count"] is not None) else 0,
        "uploaded_at": row["uploaded_at"],
    }


def insert_dataset(record: dict[str, Any]) -> None:
    with _connect() as conn:
        conn.execute(
            """
            INSERT INTO datasets (
                id, original_filename, stored_filename, file_type,
                file_size_bytes, sheet_name, row_count, column_count,
                missing_cell_count, duplicate_row_count, empty_column_count,
                mixed_column_count, encoding_used, delimiter_used,
                columns_json, notes_json, title_rows_json, header_rows_json,
                data_start_row, header_override, total_row_count, uploaded_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                record["id"],
                record["original_filename"],
                record["stored_filename"],
                record["file_type"],
                record["file_size_bytes"],
                record["sheet_name"],
                record["row_count"],
                record["column_count"],
                record["missing_cell_count"],
                record["duplicate_row_count"],
                record["empty_column_count"],
                record["mixed_column_count"],
                record["encoding_used"],
                record["delimiter_used"],
                json.dumps(record["columns"]),
                json.dumps(record["notes"]),
                json.dumps(record.get("title_rows", [])),
                json.dumps(record.get("header_rows", [])) if record.get("header_rows") else None,
                record.get("data_start_row"),
                1 if record.get("header_override") else 0,
                record.get("total_row_count", 0),
                record["uploaded_at"],
            ),
        )
        conn.commit()


def update_dataset_metadata(dataset_id: str, updates: dict[str, Any]) -> None:
    with _connect() as conn:
        conn.execute(
            """
            UPDATE datasets SET
                row_count = ?,
                column_count = ?,
                missing_cell_count = ?,
                duplicate_row_count = ?,
                empty_column_count = ?,
                mixed_column_count = ?,
                encoding_used = ?,
                delimiter_used = ?,
                columns_json = ?,
                notes_json = ?,
                title_rows_json = ?,
                header_rows_json = ?,
                data_start_row = ?,
                header_override = ?,
                total_row_count = ?
            WHERE id = ?
            """,
            (
                updates["row_count"],
                updates["column_count"],
                updates["missing_cell_count"],
                updates["duplicate_row_count"],
                updates["empty_column_count"],
                updates["mixed_column_count"],
                updates["encoding_used"],
                updates["delimiter_used"],
                json.dumps(updates["columns"]),
                json.dumps(updates["notes"]),
                json.dumps(updates.get("title_rows", [])),
                json.dumps(updates.get("header_rows", [])),
                updates.get("data_start_row"),
                1 if updates.get("header_override") else 0,
                updates.get("total_row_count", 0),
                dataset_id,
            ),
        )
        conn.commit()


def clear_dataset_ai_caches(dataset_id: str) -> None:
    """Clear outdated AI understanding and cleaning caches when headers or structure change."""
    with _connect() as conn:
        conn.execute(
            """
            UPDATE dataset_understanding
            SET ai_generated = 0,
                context_hash = NULL,
                summary = NULL,
                domain_guess = NULL,
                overall_confidence = NULL,
                model_used = NULL
            WHERE dataset_id = ?
            """,
            (dataset_id,),
        )
        conn.execute("DELETE FROM cleaning_ai_cache WHERE dataset_id = ?", (dataset_id,))
        conn.commit()


def get_meta(key: str) -> Optional[str]:
    with _connect() as conn:
        row = conn.execute("SELECT value FROM app_meta WHERE key = ?", (key,)).fetchone()
    return str(row["value"]) if row else None


def set_meta(key: str, value: str) -> None:
    with _connect() as conn:
        conn.execute(
            "INSERT INTO app_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            (key, value),
        )
        conn.commit()


def invalidate_all_ai_caches_preserving_corrections() -> int:
    """
    Mark cached AI understanding/cleaning results as outdated so they refresh with
    updated role rules, while STRICTLY preserving every user's role corrections,
    descriptions, and 'not personal' (allow_labels) choices. Never touches saved
    uploads, versions, chats, dashboards, or reports.
    """
    with _connect() as conn:
        cur = conn.execute(
            """
            UPDATE dataset_understanding
            SET ai_generated = 0,
                context_hash = NULL,
                summary = NULL,
                domain_guess = NULL,
                overall_confidence = NULL,
                model_used = NULL
            WHERE ai_generated = 1
            """
        )
        conn.execute("DELETE FROM cleaning_ai_cache")
        conn.commit()
        return int(cur.rowcount or 0)


def list_datasets() -> list[dict[str, Any]]:
    with _connect() as conn:
        rows = conn.execute(
            "SELECT * FROM datasets ORDER BY uploaded_at DESC"
        ).fetchall()
    return [_row_to_dict(row) for row in rows]


def get_dataset(dataset_id: str) -> Optional[dict[str, Any]]:
    with _connect() as conn:
        row = conn.execute(
            "SELECT * FROM datasets WHERE id = ?",
            (dataset_id,),
        ).fetchone()
    if row is None:
        return None
    return _row_to_dict(row)


def delete_dataset(dataset_id: str) -> Optional[dict[str, Any]]:
    with _connect() as conn:
        row = conn.execute(
            "SELECT * FROM datasets WHERE id = ?",
            (dataset_id,),
        ).fetchone()
        if row is None:
            return None
        record = _row_to_dict(row)
        conn.execute("DELETE FROM datasets WHERE id = ?", (dataset_id,))
        conn.commit()
    return record


# --- Phase 2: Understanding ---

def get_understanding(dataset_id: str) -> Optional[dict[str, Any]]:
    with _connect() as conn:
        row = conn.execute(
            "SELECT * FROM dataset_understanding WHERE dataset_id = ?",
            (dataset_id,),
        ).fetchone()
    if row is None:
        return None
    return {
        "dataset_id": row["dataset_id"],
        "context_hash": row["context_hash"],
        "summary": row["summary"],
        "domain_guess": row["domain_guess"],
        "overall_confidence": row["overall_confidence"],
        "columns": json.loads(row["columns_json"]),
        "corrections": json.loads(row["corrections_json"]),
        "model_used": row["model_used"],
        "ai_generated": bool(row["ai_generated"]),
        "updated_at": row["updated_at"],
    }


def upsert_understanding(record: dict[str, Any]) -> None:
    with _connect() as conn:
        conn.execute(
            """
            INSERT INTO dataset_understanding (
                dataset_id, context_hash, summary, domain_guess,
                overall_confidence, columns_json, corrections_json,
                model_used, ai_generated, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(dataset_id) DO UPDATE SET
                context_hash = excluded.context_hash,
                summary = excluded.summary,
                domain_guess = excluded.domain_guess,
                overall_confidence = excluded.overall_confidence,
                columns_json = excluded.columns_json,
                corrections_json = excluded.corrections_json,
                model_used = excluded.model_used,
                ai_generated = excluded.ai_generated,
                updated_at = excluded.updated_at
            """,
            (
                record["dataset_id"],
                record.get("context_hash"),
                record.get("summary"),
                record.get("domain_guess"),
                record.get("overall_confidence"),
                json.dumps(record["columns"]),
                json.dumps(record.get("corrections", {})),
                record.get("model_used"),
                1 if record.get("ai_generated") else 0,
                record["updated_at"],
            ),
        )
        conn.commit()


# --- Phase 2: Cleaning Versions, Logs & AI Cache ---

def list_cleaning_versions(dataset_id: str) -> list[dict[str, Any]]:
    with _connect() as conn:
        rows = conn.execute(
            "SELECT * FROM cleaning_versions WHERE dataset_id = ? ORDER BY version_number ASC",
            (dataset_id,),
        ).fetchall()
    return [dict(row) for row in rows]


def get_latest_cleaning_version(dataset_id: str) -> Optional[dict[str, Any]]:
    with _connect() as conn:
        row = conn.execute(
            "SELECT * FROM cleaning_versions WHERE dataset_id = ? ORDER BY version_number DESC LIMIT 1",
            (dataset_id,),
        ).fetchone()
    return dict(row) if row else None


def insert_cleaning_version(record: dict[str, Any]) -> None:
    with _connect() as conn:
        conn.execute(
            """
            INSERT INTO cleaning_versions (
                id, dataset_id, version_number, stored_filename,
                row_count, column_count, missing_cell_count,
                duplicate_row_count, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                record["id"],
                record["dataset_id"],
                record["version_number"],
                record.get("stored_filename"),
                record["row_count"],
                record["column_count"],
                record["missing_cell_count"],
                record["duplicate_row_count"],
                record["created_at"],
            ),
        )
        conn.commit()


def delete_cleaning_version_and_logs(dataset_id: str, version_number: int) -> Optional[dict[str, Any]]:
    with _connect() as conn:
        row = conn.execute(
            "SELECT * FROM cleaning_versions WHERE dataset_id = ? AND version_number = ?",
            (dataset_id, version_number),
        ).fetchone()
        if row is None:
            return None
        removed = dict(row)
        conn.execute(
            "DELETE FROM cleaning_logs WHERE dataset_id = ? AND to_version = ?",
            (dataset_id, version_number),
        )
        conn.execute(
            "DELETE FROM cleaning_versions WHERE dataset_id = ? AND version_number = ?",
            (dataset_id, version_number),
        )
        conn.commit()
    return removed


def insert_cleaning_logs(records: list[dict[str, Any]]) -> None:
    if not records:
        return
    with _connect() as conn:
        conn.executemany(
            """
            INSERT INTO cleaning_logs (
                id, dataset_id, from_version, to_version, action_id,
                action_type, column_name, reason, rows_affected,
                params_json, before_summary_json, after_summary_json, applied_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            [
                (
                    r["id"],
                    r["dataset_id"],
                    r["from_version"],
                    r["to_version"],
                    r["action_id"],
                    r["action_type"],
                    r.get("column_name"),
                    r["reason"],
                    r["rows_affected"],
                    json.dumps(r.get("params", {})),
                    json.dumps(r.get("before_summary", {})),
                    json.dumps(r.get("after_summary", {})),
                    r["applied_at"],
                )
                for r in records
            ],
        )
        conn.commit()


def list_cleaning_logs(dataset_id: str) -> list[dict[str, Any]]:
    with _connect() as conn:
        rows = conn.execute(
            "SELECT * FROM cleaning_logs WHERE dataset_id = ? ORDER BY to_version DESC, applied_at DESC",
            (dataset_id,),
        ).fetchall()
    result = []
    for row in rows:
        item = dict(row)
        item["params"] = json.loads(item.pop("params_json"))
        item["before_summary"] = json.loads(item.pop("before_summary_json"))
        item["after_summary"] = json.loads(item.pop("after_summary_json"))
        result.append(item)
    return result


def get_cleaning_ai_cache(dataset_id: str) -> Optional[dict[str, Any]]:
    with _connect() as conn:
        row = conn.execute(
            "SELECT * FROM cleaning_ai_cache WHERE dataset_id = ?",
            (dataset_id,),
        ).fetchone()
    if row is None:
        return None
    return {
        "dataset_id": row["dataset_id"],
        "context_hash": row["context_hash"],
        "model_used": row["model_used"],
        "explanations": json.loads(row["explanations_json"]),
        "updated_at": row["updated_at"],
    }


def upsert_cleaning_ai_cache(
    dataset_id: str,
    context_hash: str,
    model_used: str,
    explanations: dict[str, Any],
    updated_at: str,
) -> None:
    with _connect() as conn:
        conn.execute(
            """
            INSERT INTO cleaning_ai_cache (
                dataset_id, context_hash, model_used, explanations_json, updated_at
            ) VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(dataset_id) DO UPDATE SET
                context_hash = excluded.context_hash,
                model_used = excluded.model_used,
                explanations_json = excluded.explanations_json,
                updated_at = excluded.updated_at
            """,
            (dataset_id, context_hash, model_used, json.dumps(explanations), updated_at),
        )
        conn.commit()


def clear_cleaning_ai_cache(dataset_id: str) -> None:
    with _connect() as conn:
        conn.execute("DELETE FROM cleaning_ai_cache WHERE dataset_id = ?", (dataset_id,))
        conn.commit()


# --- Phase 3: Chat Sessions & Messages ---

def create_chat_session(
    session_id: str,
    dataset_id: str,
    version_number: int,
    title: str,
    now_iso: str,
) -> dict[str, Any]:
    with _connect() as conn:
        conn.execute(
            """
            INSERT INTO chat_sessions (id, dataset_id, version_number, title, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (session_id, dataset_id, version_number, title, now_iso, now_iso),
        )
        conn.commit()
    return {
        "id": session_id,
        "dataset_id": dataset_id,
        "version_number": version_number,
        "title": title,
        "created_at": now_iso,
        "updated_at": now_iso,
    }


def touch_chat_session(session_id: str, now_iso: str) -> None:
    with _connect() as conn:
        conn.execute(
            "UPDATE chat_sessions SET updated_at = ? WHERE id = ?",
            (now_iso, session_id),
        )
        conn.commit()


def get_chat_session(session_id: str) -> Optional[dict[str, Any]]:
    with _connect() as conn:
        row = conn.execute(
            """
            SELECT s.*, d.original_filename, d.file_type, d.sheet_name
            FROM chat_sessions s
            JOIN datasets d ON d.id = s.dataset_id
            WHERE s.id = ?
            """,
            (session_id,),
        ).fetchone()
    return dict(row) if row else None


def list_chat_sessions() -> list[dict[str, Any]]:
    with _connect() as conn:
        rows = conn.execute(
            """
            SELECT s.*, d.original_filename, d.file_type, d.sheet_name,
                   (SELECT COUNT(*) FROM chat_messages m WHERE m.session_id = s.id) AS message_count
            FROM chat_sessions s
            JOIN datasets d ON d.id = s.dataset_id
            ORDER BY s.updated_at DESC
            """
        ).fetchall()
    return [dict(row) for row in rows]


def delete_chat_session(session_id: str) -> bool:
    with _connect() as conn:
        cur = conn.execute("DELETE FROM chat_sessions WHERE id = ?", (session_id,))
        conn.commit()
    return cur.rowcount > 0


def insert_chat_message(
    message_id: str,
    session_id: str,
    role: str,
    content: dict[str, Any],
    now_iso: str,
) -> dict[str, Any]:
    with _connect() as conn:
        conn.execute(
            """
            INSERT INTO chat_messages (id, session_id, role, content_json, created_at)
            VALUES (?, ?, ?, ?, ?)
            """,
            (message_id, session_id, role, json.dumps(content, ensure_ascii=False), now_iso),
        )
        conn.execute(
            "UPDATE chat_sessions SET updated_at = ? WHERE id = ?",
            (now_iso, session_id),
        )
        conn.commit()
    return {
        "id": message_id,
        "session_id": session_id,
        "role": role,
        "content": content,
        "created_at": now_iso,
    }


def list_chat_messages(session_id: str) -> list[dict[str, Any]]:
    with _connect() as conn:
        rows = conn.execute(
            "SELECT * FROM chat_messages WHERE session_id = ? ORDER BY created_at ASC, rowid ASC",
            (session_id,),
        ).fetchall()
    result = []
    for row in rows:
        item = dict(row)
        item["content"] = json.loads(item.pop("content_json"))
        result.append(item)
    return result


# --- Phase 4: Dashboards ---

def _dashboard_row_to_dict(row: sqlite3.Row) -> dict[str, Any]:
    item = dict(row)
    item["spec"] = json.loads(item.pop("spec_json"))
    item["history"] = json.loads(item.pop("history_json") or "[]")
    return item


def insert_dashboard(record: dict[str, Any]) -> dict[str, Any]:
    with _connect() as conn:
        conn.execute(
            """
            INSERT INTO dashboards (
                id, dataset_id, version_number, title, prompt,
                spec_json, history_json, excluded_total_rows,
                created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                record["id"],
                record["dataset_id"],
                record["version_number"],
                record["title"],
                record["prompt"],
                json.dumps(record["spec"], ensure_ascii=False),
                json.dumps(record.get("history", []), ensure_ascii=False),
                int(record.get("excluded_total_rows", 0)),
                record["created_at"],
                record["updated_at"],
            ),
        )
        conn.commit()
    return record


def update_dashboard_spec(
    dashboard_id: str,
    title: str,
    spec: dict[str, Any],
    history: list[dict[str, Any]],
    excluded_total_rows: int,
    updated_at: str,
) -> Optional[dict[str, Any]]:
    capped_history = history[-15:]
    with _connect() as conn:
        cur = conn.execute(
            """
            UPDATE dashboards SET
                title = ?,
                spec_json = ?,
                history_json = ?,
                excluded_total_rows = ?,
                updated_at = ?
            WHERE id = ?
            """,
            (
                title,
                json.dumps(spec, ensure_ascii=False),
                json.dumps(capped_history, ensure_ascii=False),
                int(excluded_total_rows),
                updated_at,
                dashboard_id,
            ),
        )
        conn.commit()
        if cur.rowcount == 0:
            return None
    return get_dashboard(dashboard_id)


def get_dashboard(dashboard_id: str) -> Optional[dict[str, Any]]:
    with _connect() as conn:
        row = conn.execute(
            """
            SELECT b.*, d.original_filename, d.file_type, d.sheet_name
            FROM dashboards b
            JOIN datasets d ON d.id = b.dataset_id
            WHERE b.id = ?
            """,
            (dashboard_id,),
        ).fetchone()
    return _dashboard_row_to_dict(row) if row else None


def list_dashboards() -> list[dict[str, Any]]:
    with _connect() as conn:
        rows = conn.execute(
            """
            SELECT b.id, b.dataset_id, b.version_number, b.title, b.prompt,
                   b.spec_json, b.excluded_total_rows, b.created_at, b.updated_at,
                   d.original_filename, d.file_type, d.sheet_name
            FROM dashboards b
            JOIN datasets d ON d.id = b.dataset_id
            ORDER BY b.updated_at DESC
            """
        ).fetchall()
    result = []
    for row in rows:
        item = dict(row)
        spec = json.loads(item.pop("spec_json"))
        item["kpi_count"] = len(spec.get("kpis", []))
        item["chart_count"] = len(spec.get("charts", []))
        result.append(item)
    return result


def delete_dashboard(dashboard_id: str) -> bool:
    with _connect() as conn:
        cur = conn.execute("DELETE FROM dashboards WHERE id = ?", (dashboard_id,))
        conn.commit()
    return cur.rowcount > 0


# --- Phase 5: Reports ---

def _report_row_to_dict(row: sqlite3.Row) -> dict[str, Any]:
    item = dict(row)
    item["content"] = json.loads(item.pop("content_json"))
    item["evidence"] = json.loads(item.pop("evidence_json"))
    item["quality_report"] = json.loads(item.pop("quality_report_json"))
    item["status_outdated"] = bool(item.get("status_outdated"))
    return item


def insert_report(record: dict[str, Any]) -> dict[str, Any]:
    with _connect() as conn:
        conn.execute(
            """
            INSERT INTO reports (
                id, dataset_id, version_number, dashboard_id, title, prompt,
                content_json, evidence_json, quality_report_json,
                excluded_total_rows, verification_status, status_outdated,
                quality_checked_at, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                record["id"],
                record["dataset_id"],
                int(record["version_number"]),
                record.get("dashboard_id"),
                record["title"],
                record["prompt"],
                json.dumps(record["content"], ensure_ascii=False),
                json.dumps(record["evidence"], ensure_ascii=False),
                json.dumps(record["quality_report"], ensure_ascii=False),
                int(record.get("excluded_total_rows", 0)),
                record.get("verification_status", "needs_review"),
                1 if record.get("status_outdated") else 0,
                record.get("quality_checked_at"),
                record["created_at"],
                record["updated_at"],
            ),
        )
        conn.commit()
    return record


def update_report(
    report_id: str,
    title: str,
    content: dict[str, Any],
    quality_report: dict[str, Any],
    verification_status: str,
    status_outdated: bool,
    quality_checked_at: Optional[str],
    updated_at: str,
) -> Optional[dict[str, Any]]:
    with _connect() as conn:
        cur = conn.execute(
            """
            UPDATE reports SET
                title = ?,
                content_json = ?,
                quality_report_json = ?,
                verification_status = ?,
                status_outdated = ?,
                quality_checked_at = ?,
                updated_at = ?
            WHERE id = ?
            """,
            (
                title,
                json.dumps(content, ensure_ascii=False),
                json.dumps(quality_report, ensure_ascii=False),
                verification_status,
                1 if status_outdated else 0,
                quality_checked_at,
                updated_at,
                report_id,
            ),
        )
        conn.commit()
        if cur.rowcount == 0:
            return None
    return get_report(report_id)


def get_report(report_id: str) -> Optional[dict[str, Any]]:
    with _connect() as conn:
        row = conn.execute(
            """
            SELECT r.*, d.original_filename, d.file_type, d.sheet_name
            FROM reports r
            JOIN datasets d ON d.id = r.dataset_id
            WHERE r.id = ?
            """,
            (report_id,),
        ).fetchone()
    return _report_row_to_dict(row) if row else None


def list_reports() -> list[dict[str, Any]]:
    with _connect() as conn:
        rows = conn.execute(
            """
            SELECT r.id, r.dataset_id, r.version_number, r.dashboard_id,
                   r.title, r.prompt, r.verification_status, r.status_outdated,
                   r.quality_checked_at, r.excluded_total_rows,
                   r.created_at, r.updated_at,
                   d.original_filename, d.file_type, d.sheet_name
            FROM reports r
            JOIN datasets d ON d.id = r.dataset_id
            ORDER BY r.updated_at DESC
            """
        ).fetchall()
    result = []
    for row in rows:
        item = dict(row)
        item["status_outdated"] = bool(item.get("status_outdated"))
        result.append(item)
    return result


def delete_report(report_id: str) -> bool:
    with _connect() as conn:
        cur = conn.execute("DELETE FROM reports WHERE id = ?", (report_id,))
        conn.commit()
    return cur.rowcount > 0
