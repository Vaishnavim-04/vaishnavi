from datetime import datetime, timezone
import json
import queue
import threading
from typing import Any, Optional
import uuid

from fastapi import APIRouter, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from app import db
from app.agents.chat_graph import run_chat_graph
from app.agents.investigator_graph import run_investigator
from app.agents.llm import GeminiUnavailableError
from app.services.dataset_state import get_effective_corrections
from app.services.sql_runner import load_dataset_version_dataframe

router = APIRouter(prefix="/api/chat", tags=["chat"])


class AskRequest(BaseModel):
    dataset_id: str
    version_number: int = 0
    question: str = Field(min_length=1, max_length=1000)
    session_id: Optional[str] = None


def _sse_event(event_type: str, data: dict[str, Any]) -> str:
    return f"event: {event_type}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"


@router.get("/datasets")
def list_chat_datasets() -> list[dict[str, Any]]:
    datasets = db.list_datasets()
    result = []
    for ds in datasets:
        versions = [
            {
                "version_number": 0,
                "label": "Original file",
                "row_count": ds["row_count"],
                "column_count": ds["column_count"],
            }
        ]
        for ver in db.list_cleaning_versions(ds["id"]):
            versions.append(
                {
                    "version_number": int(ver["version_number"]),
                    "label": f"Cleaned copy {ver['version_number']}",
                    "row_count": ver["row_count"],
                    "column_count": ver["column_count"],
                }
            )
        result.append(
            {
                "id": ds["id"],
                "original_filename": ds["original_filename"],
                "file_type": ds["file_type"],
                "sheet_name": ds["sheet_name"],
                "versions": versions,
            }
        )
    return result


@router.get("/sessions")
def list_sessions() -> list[dict[str, Any]]:
    return db.list_chat_sessions()


@router.get("/sessions/{session_id}")
def get_session(session_id: str) -> dict[str, Any]:
    session = db.get_chat_session(session_id)
    if session is None:
        raise HTTPException(status_code=404, detail="That chat session could not be found.")
    messages = db.list_chat_messages(session_id)
    return {"session": session, "messages": messages}


@router.delete("/sessions/{session_id}")
def delete_session(session_id: str) -> dict[str, str]:
    deleted = db.delete_chat_session(session_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="That chat session could not be found.")
    return {"status": "deleted", "id": session_id}


@router.post("/ask")
def ask_chat_sse(body: AskRequest) -> StreamingResponse:
    question = body.question.strip()
    if not question:
        raise HTTPException(status_code=400, detail="Please type a question first.")

    try:
        raw_df, record, resolved_version = load_dataset_version_dataframe(
            body.dataset_id, body.version_number
        )
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc

    # Resolve or create chat session
    now_iso = datetime.now(timezone.utc).isoformat()
    if body.session_id:
        session = db.get_chat_session(body.session_id)
        if session is None:
            raise HTTPException(status_code=404, detail="That chat session could not be found.")
        session_id = session["id"]
    else:
        title = question[:70] + ("..." if len(question) > 70 else "")
        session = db.create_chat_session(
            session_id=uuid.uuid4().hex,
            dataset_id=body.dataset_id,
            version_number=resolved_version,
            title=title,
            now_iso=now_iso,
        )
        session_id = session["id"]

    # Build bounded, text-only follow-up history (NO raw table rows sent back!)
    prior_messages = db.list_chat_messages(session_id)
    history_turns: list[dict[str, str]] = []
    for msg in prior_messages[-6:]:
        content = msg.get("content") or {}
        if msg["role"] == "user":
            history_turns.append({"role": "user", "text": str(content.get("text", ""))[:300]})
        else:
            summary_txt = content.get("what_data_shows") or content.get("explanation_error") or ""
            if summary_txt:
                history_turns.append({"role": "assistant", "text": str(summary_txt)[:300]})

    # Persist the user question immediately
    user_msg = db.insert_chat_message(
        message_id=uuid.uuid4().hex,
        session_id=session_id,
        role="user",
        content={"text": question},
        now_iso=now_iso,
    )

    corrections = get_effective_corrections(body.dataset_id)
    saved_understanding = db.get_understanding(body.dataset_id)
    understanding_summary = (
        saved_understanding.get("summary")
        if (saved_understanding and saved_understanding.get("ai_generated"))
        else None
    )

    def stream():
        yield _sse_event("session", {"session": session, "user_message": user_msg})

        q: queue.Queue[tuple[str, Any]] = queue.Queue()

        def worker() -> None:
            try:
                def emit_live(step: str, label: str, status: str) -> None:
                    q.put(("progress", {"step": step, "label": label, "status": status}))

                answer = run_chat_graph(
                    question=question,
                    history_turns=history_turns,
                    filename=record["original_filename"],
                    version_number=resolved_version,
                    raw_df=raw_df,
                    corrections=corrections,
                    understanding_summary=understanding_summary,
                    title_rows=record.get("title_rows") or [],
                    total_row_count=int(record.get("total_row_count") or 0),
                    on_progress=emit_live,
                )
                assistant_msg = db.insert_chat_message(
                    message_id=uuid.uuid4().hex,
                    session_id=session_id,
                    role="assistant",
                    content=answer,
                    now_iso=datetime.now(timezone.utc).isoformat(),
                )
                q.put(("done", {"session_id": session_id, "assistant_message": assistant_msg}))
            except GeminiUnavailableError as exc:
                err_payload = {
                    "route": "error",
                    "what_data_shows": str(exc),
                    "is_why_question": False,
                    "possible_causes": [],
                    "limitations": None,
                    "explanation_error": None,
                    "incomplete_period_warnings": [],
                    "raw_rows_withheld_from_ai": False,
                    "numbers_verified": True,
                    "unmatched_numbers": [],
                    "table": None,
                    "calculation": None,
                    "models_used": [],
                }
                assistant_msg = db.insert_chat_message(
                    message_id=uuid.uuid4().hex,
                    session_id=session_id,
                    role="assistant",
                    content=err_payload,
                    now_iso=datetime.now(timezone.utc).isoformat(),
                )
                q.put(("done", {"session_id": session_id, "assistant_message": assistant_msg}))
            except Exception:
                q.put(
                    (
                        "error",
                        {
                            "detail": "Something unexpected went wrong while answering your question. Please try again."
                        },
                    )
                )

        thread = threading.Thread(target=worker, daemon=True)
        thread.start()

        while True:
            kind, data = q.get()
            if kind == "progress":
                yield _sse_event("progress", data)
            elif kind == "done":
                yield _sse_event("result", data)
                break
            elif kind == "error":
                yield _sse_event("error", data)
                break

    return StreamingResponse(
        stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@router.post("/investigate")
def investigate_chat_sse(body: AskRequest) -> StreamingResponse:
    question = body.question.strip()
    if not question:
        raise HTTPException(status_code=400, detail="Please enter a question to investigate.")

    try:
        raw_df, record, resolved_version = load_dataset_version_dataframe(
            body.dataset_id, body.version_number
        )
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc

    now_iso = datetime.now(timezone.utc).isoformat()
    if body.session_id:
        session = db.get_chat_session(body.session_id)
        if session is None:
            raise HTTPException(status_code=404, detail="That chat session could not be found.")
        session_id = session["id"]
    else:
        title = f"Investigation: {question[:55]}" + ("..." if len(question) > 55 else "")
        session = db.create_chat_session(
            session_id=uuid.uuid4().hex,
            dataset_id=body.dataset_id,
            version_number=resolved_version,
            title=title,
            now_iso=now_iso,
        )
        session_id = session["id"]

    user_msg = db.insert_chat_message(
        message_id=uuid.uuid4().hex,
        session_id=session_id,
        role="user",
        content={"text": f"[Investigate] {question}"},
        now_iso=now_iso,
    )

    corrections = get_effective_corrections(body.dataset_id)
    saved_understanding = db.get_understanding(body.dataset_id)
    understanding_summary = (
        saved_understanding.get("summary")
        if (saved_understanding and saved_understanding.get("ai_generated"))
        else None
    )

    def stream():
        yield _sse_event("session", {"session": session, "user_message": user_msg})
        q: queue.Queue[tuple[str, Any]] = queue.Queue()

        def worker() -> None:
            try:
                def emit_live(step: str, label: str, status: str) -> None:
                    q.put(("progress", {"step": step, "label": label, "status": status}))

                def emit_check(check: dict[str, Any]) -> None:
                    q.put(("check", check))

                answer = run_investigator(
                    question=question,
                    filename=record["original_filename"],
                    version_number=resolved_version,
                    raw_df=raw_df,
                    corrections=corrections,
                    title_rows=record.get("title_rows") or [],
                    understanding_summary=understanding_summary,
                    on_progress=emit_live,
                    on_check=emit_check,
                )
                assistant_msg = db.insert_chat_message(
                    message_id=uuid.uuid4().hex,
                    session_id=session_id,
                    role="assistant",
                    content=answer,
                    now_iso=datetime.now(timezone.utc).isoformat(),
                )
                q.put(("done", {"session_id": session_id, "assistant_message": assistant_msg}))
            except Exception:
                q.put(
                    (
                        "error",
                        {
                            "detail": "Something unexpected went wrong during the investigation. Please try again."
                        },
                    )
                )

        thread = threading.Thread(target=worker, daemon=True)
        thread.start()

        while True:
            kind, data = q.get()
            if kind == "progress":
                yield _sse_event("progress", data)
            elif kind == "check":
                yield _sse_event("check", data)
            elif kind == "done":
                yield _sse_event("result", data)
                break
            elif kind == "error":
                yield _sse_event("error", data)
                break

    return StreamingResponse(
        stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )
