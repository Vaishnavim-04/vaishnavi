from io import BytesIO
from pathlib import Path
import textwrap
from typing import Any, Optional

from docx import Document
from docx.shared import Inches, Pt, RGBColor
from fpdf import FPDF
import matplotlib
matplotlib.use("Agg")
from matplotlib import font_manager
import matplotlib.pyplot as plt

# Priority order of Unicode TTF fonts supporting English, ₹, €, accented Latin & Devanagari
_FONT_CANDIDATES = [
    ("NirmalaUI", "C:/Windows/Fonts/Nirmala.ttf", "C:/Windows/Fonts/NirmalaB.ttf"),
    ("SegoeUI", "C:/Windows/Fonts/segoeui.ttf", "C:/Windows/Fonts/segoeuib.ttf"),
    ("ArialUnicode", "C:/Windows/Fonts/arial.ttf", "C:/Windows/Fonts/arialbd.ttf"),
    (
        "DejaVuSans",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    ),
]

_FONT_INFO: Optional[tuple[str, Optional[str], Optional[str]]] = None


def _get_unicode_font_paths() -> tuple[str, Optional[str], Optional[str]]:
    global _FONT_INFO
    if _FONT_INFO is not None:
        return _FONT_INFO

    for name, reg_path, bold_path in _FONT_CANDIDATES:
        if Path(reg_path).is_file():
            try:
                font_manager.fontManager.addfont(reg_path)
            except Exception:
                pass
            bold_ok = bold_path if Path(bold_path).is_file() else reg_path
            _FONT_INFO = (name, reg_path, bold_ok)
            return _FONT_INFO

    _FONT_INFO = ("Helvetica", None, None)
    return _FONT_INFO


def _format_status_banner(report: dict[str, Any]) -> tuple[str, str]:
    status = report.get("verification_status", "needs_review")
    outdated = bool(report.get("status_outdated"))
    checked_at = report.get("quality_checked_at") or "Not checked"
    if outdated:
        return (
            "OUTDATED — Text edited since last quality check (re-check required)",
            f"Last checked: {checked_at}",
        )
    if status == "fully_verified":
        return ("FULLY VERIFIED — All code and AI checks passed", f"Checked on: {checked_at}")
    return ("NEEDS REVIEW — Some checks failed or could not be verified", f"Checked on: {checked_at}")


def _render_chart_png(evidence: dict[str, Any]) -> Optional[bytes]:
    """Render crisp PNG chart from grounded DuckDB result rows."""
    rows = evidence.get("rows") or []
    cols = evidence.get("columns") or []
    chart_type = evidence.get("effective_chart_type") or "bar"
    if not rows or not cols or chart_type == "table":
        return None

    _, reg_path, _ = _get_unicode_font_paths()
    font_prop = font_manager.FontProperties(fname=reg_path) if reg_path else None

    x_col = evidence.get("x_col") or cols[0]
    y_col = evidence.get("y_col") or (cols[1] if len(cols) > 1 else cols[0])
    x_idx = cols.index(x_col) if x_col in cols else 0
    y_idx = cols.index(y_col) if y_col in cols else min(1, len(cols) - 1)

    labels = [
        textwrap.fill(str(r[x_idx] if r[x_idx] is not None else "Empty"), width=24)
        for r in rows[:15]
    ]
    values = [
        float(r[y_idx]) if isinstance(r[y_idx], (int, float)) else 0.0
        for r in rows[:15]
    ]

    fig, ax = plt.subplots(figsize=(6.8, 3.3), dpi=150)
    fig.patch.set_facecolor("white")
    title = textwrap.fill(str(evidence.get("title") or "Chart"), width=62)
    unit = evidence.get("unit")
    y_label = f"{evidence.get('y_label') or y_col} ({unit})" if unit else str(evidence.get("y_label") or y_col)
    palette = ["#4f46e5", "#0d9488", "#f59e0b", "#e11d48", "#2563eb", "#7c3aed", "#16a34a", "#ea580c"]

    if chart_type in ("pie", "donut") and 2 <= len(values) <= 8 and all(v >= 0 for v in values) and sum(values) > 0:
        _wedges, _texts, autotexts = ax.pie(
            values,
            labels=[lbl.replace("\n", " ")[:22] for lbl in labels],
            autopct="%1.1f%%",
            colors=palette[: len(values)],
            wedgeprops={"width": 0.55} if chart_type == "donut" else None,
            textprops={"fontsize": 8, "fontproperties": font_prop},
        )
        for at in autotexts:
            at.set_fontsize(7.5)
    elif chart_type == "horizontal_bar":
        y_pos = list(range(len(labels)))[::-1]
        ax.barh(y_pos, values, color="#4f46e5", alpha=0.9)
        ax.set_yticks(y_pos)
        ax.set_yticklabels(labels, fontproperties=font_prop, fontsize=8)
        ax.set_xlabel(y_label, fontproperties=font_prop, fontsize=8.5)
        ax.grid(axis="x", alpha=0.25)
    elif chart_type in ("line", "area"):
        ax.plot(labels, values, marker="o", color="#4f46e5", linewidth=2)
        if chart_type == "area":
            ax.fill_between(range(len(labels)), values, alpha=0.18, color="#4f46e5")
        ax.set_ylabel(y_label, fontproperties=font_prop, fontsize=8.5)
        ax.tick_params(axis="x", labelrotation=28, labelsize=7.5)
        for lbl in ax.get_xticklabels():
            if font_prop:
                lbl.set_fontproperties(font_prop)
        ax.grid(axis="y", alpha=0.25)
    else:
        ax.bar(labels, values, color="#4f46e5", alpha=0.9)
        ax.set_ylabel(y_label, fontproperties=font_prop, fontsize=8.5)
        ax.tick_params(axis="x", labelrotation=28, labelsize=7.5)
        for lbl in ax.get_xticklabels():
            if font_prop:
                lbl.set_fontproperties(font_prop)
        ax.grid(axis="y", alpha=0.25)

    ax.set_title(title, fontproperties=font_prop, fontsize=10, fontweight="bold", pad=10)
    if chart_type not in ("pie", "donut"):
        ax.spines["top"].set_visible(False)
        ax.spines["right"].set_visible(False)

    buf = BytesIO()
    fig.savefig(buf, format="png", bbox_inches="tight", dpi=150, facecolor="white")
    plt.close(fig)
    return buf.getvalue()


def _soft_break_long_tokens(text: str, width: int = 20) -> str:
    """Insert spaces inside super-long underscore tokens so narrow table cells wrap cleanly."""
    out_words = []
    for word in str(text).split():
        if len(word) > width and "_" in word:
            parts = word.split("_")
            cur = ""
            for p in parts:
                cand = f"{cur}_{p}" if cur else p
                if len(cand) > width and cur:
                    out_words.append(cur + "_")
                    cur = p
                else:
                    cur = cand
            if cur:
                out_words.append(cur)
        elif len(word) > width + 8:
            out_words.extend(textwrap.wrap(word, width=width))
        else:
            out_words.append(word)
    return " ".join(out_words)


def _has_devanagari(text: str) -> bool:
    return any("\u0900" <= ch <= "\u097f" for ch in str(text))


def _set_shaping_for_text(pdf: FPDF, text: str, shaping_enabled: bool) -> None:
    if not shaping_enabled:
        return
    try:
        if _has_devanagari(text):
            pdf.set_text_shaping(True, script="deva")
        else:
            pdf.set_text_shaping(True)
    except Exception:
        pass


def export_report_to_pdf_bytes(report: dict[str, Any]) -> bytes:
    """
    Export report to PDF using fpdf2 + uharfbuzz HarfBuzz text shaping so
    Hindi/Marathi Devanagari conjuncts & matras shape properly alongside crisp
    English, ₹, €, and accented European text.
    """
    font_name, reg_path, bold_path = _get_unicode_font_paths()
    pdf = FPDF(format="A4", unit="mm")
    pdf.set_margins(12, 12, 12)
    pdf.set_auto_page_break(auto=True, margin=12)

    shaping_enabled = False
    if reg_path:
        pdf.add_font(font_name, fname=reg_path)
        pdf.add_font(font_name, style="B", fname=bold_path or reg_path)
        try:
            pdf.set_text_shaping(True)
            shaping_enabled = True
        except Exception:
            shaping_enabled = False
    else:
        font_name = "Helvetica"

    pdf.add_page()
    usable_w = pdf.w - pdf.l_margin - pdf.r_margin

    def ensure_space(needed_mm: float) -> None:
        if pdf.get_y() + needed_mm > pdf.h - pdf.b_margin:
            pdf.add_page()

    def write_h2(text: str) -> None:
        ensure_space(18)
        pdf.ln(3)
        pdf.set_font(font_name, "B", 11.5)
        pdf.set_text_color(30, 41, 59)
        _set_shaping_for_text(pdf, text, shaping_enabled)
        pdf.multi_cell(usable_w, 6, text=str(text), new_x="LMARGIN", new_y="NEXT")
        pdf.ln(1)

    def write_body(text: str, size: float = 9.0, color=(51, 65, 85)) -> None:
        pdf.set_font(font_name, "", size)
        pdf.set_text_color(*color)
        _set_shaping_for_text(pdf, text, shaping_enabled)
        pdf.multi_cell(usable_w, 4.8, text=str(text), new_x="LMARGIN", new_y="NEXT")
        pdf.ln(0.8)

    # Title
    title_str = str(report.get("title") or "Report")
    pdf.set_font(font_name, "B", 15.5)
    pdf.set_text_color(15, 23, 42)
    _set_shaping_for_text(pdf, title_str, shaping_enabled)
    pdf.multi_cell(usable_w, 8, text=title_str, new_x="LMARGIN", new_y="NEXT")
    pdf.ln(2)

    # Quality Check status banner
    status_text, date_text = _format_status_banner(report)
    qr = report.get("quality_report") or {}
    is_warn = report.get("status_outdated") or report.get("verification_status") != "fully_verified"
    if is_warn:
        pdf.set_fill_color(254, 243, 199)
        pdf.set_draw_color(217, 119, 6)
    else:
        pdf.set_fill_color(209, 250, 229)
        pdf.set_draw_color(5, 150, 105)
    pdf.set_font(font_name, "", 8.0)
    pdf.set_text_color(30, 41, 59)
    counts_line = (
        f"{date_text}  |  Passed: {len(qr.get('passed', []))}  "
        f"Corrected: {len(qr.get('corrected', []))}  "
        f"Not verified: {len(qr.get('not_verified', []))}  "
        f"Failed: {len(qr.get('failed', []))}"
    )
    pdf.multi_cell(
        usable_w,
        5.0,
        text=f"{status_text}\n{counts_line}",
        border=1,
        fill=True,
        padding=2.5,
        new_x="LMARGIN",
        new_y="NEXT",
    )
    pdf.ln(3)

    content = report.get("content") or {}
    write_h2("Executive Summary")
    write_body(content.get("summary") or "")

    write_h2("Data Overview")
    write_body(content.get("data_overview") or "")

    write_h2("Data Quality Notes")
    for note in content.get("data_quality_notes") or []:
        write_body(f"• {note}")

    write_h2("Key Findings")
    for idx, f_item in enumerate(content.get("key_findings") or [], start=1):
        src = f_item.get("source_id") or ""
        write_body(f"{idx}. {f_item.get('statement', '')}  [Source: {src}]")

    # Charts & chunked wide evidence tables (repeating column 0!)
    evidence_list = report.get("evidence") or []
    if evidence_list:
        write_h2("Charts & Supporting Tables")

    for ev in evidence_list:
        ensure_space(25)
        pdf.set_font(font_name, "B", 9.0)
        pdf.set_text_color(51, 65, 85)
        pdf.multi_cell(
            usable_w,
            5,
            text=f"{ev.get('title', 'Evidence')} ({ev.get('id', '')})",
            new_x="LMARGIN",
            new_y="NEXT",
        )
        png_bytes = _render_chart_png(ev)
        if png_bytes:
            ensure_space(78)
            pdf.image(BytesIO(png_bytes), x=pdf.l_margin + 4, w=usable_w - 8)
            pdf.ln(2)

        cols = [str(c) for c in (ev.get("columns") or [])]
        rows = (ev.get("rows") or [])[:25]
        if cols and rows:
            chunk_size = 7
            col_indices_list = list(range(len(cols)))
            chunks = [col_indices_list[:chunk_size]]
            if len(cols) > chunk_size:
                rest = col_indices_list[chunk_size:]
                for start in range(0, len(rest), chunk_size - 1):
                    chunks.append([0] + rest[start : start + chunk_size - 1])

            for c_positions in chunks:
                ensure_space(22)
                col_w = usable_w / len(c_positions)
                pdf.set_font(font_name, "", 7.2)
                with pdf.table(
                    col_widths=[col_w] * len(c_positions),
                    line_height=3.8,
                    padding=1.4,
                    borders_layout="ALL",
                ) as table:
                    hdr = table.row()
                    pdf.set_font(font_name, "B", 7.2)
                    for c_i in c_positions:
                        hdr_txt = _soft_break_long_tokens(cols[c_i], 16)
                        _set_shaping_for_text(pdf, hdr_txt, shaping_enabled)
                        hdr.cell(hdr_txt)
                    pdf.set_font(font_name, "", 7.2)
                    for row in rows:
                        tr = table.row()
                        for c_i in c_positions:
                            val = "" if row[c_i] is None else str(row[c_i])
                            val_txt = _soft_break_long_tokens(val, 18)
                            _set_shaping_for_text(pdf, val_txt, shaping_enabled)
                            tr.cell(val_txt)
                pdf.ln(2.5)

    if content.get("suggested_actions"):
        write_h2("Suggested Actions (Review before acting)")
        for act in content["suggested_actions"]:
            write_body(f"• {act}")

    if content.get("possible_causes"):
        write_h2("Possible Causes (Unverified guesses — not proven by data)")
        for cause in content["possible_causes"]:
            write_body(f"• {cause}")

    write_h2("Limitations")
    write_body(content.get("limitations") or "None noted.")

    write_h2("Quality Check Summary")
    for heading, key in [
        ("Not verified", "not_verified"),
        ("Failed", "failed"),
        ("Corrected automatically", "corrected"),
        ("Passed", "passed"),
    ]:
        items = qr.get(key) or []
        if items:
            pdf.set_font(font_name, "B", 8.2)
            pdf.set_text_color(30, 41, 59)
            pdf.multi_cell(usable_w, 4.5, text=f"{heading} ({len(items)}):", new_x="LMARGIN", new_y="NEXT")
            for item in items[:15]:
                write_body(f"• [{item.get('target', '')}] {item.get('detail', '')}", size=7.8, color=(71, 85, 105))

    return bytes(pdf.output())


def export_report_to_docx_bytes(report: dict[str, Any]) -> bytes:
    doc = Document()
    font_name = "Nirmala UI" if Path("C:/Windows/Fonts/Nirmala.ttf").is_file() else "Calibri"

    normal_style = doc.styles["Normal"]
    normal_style.font.name = font_name
    normal_style.font.size = Pt(10)

    heading = doc.add_heading(report.get("title") or "Report", level=0)
    for run in heading.runs:
        run.font.name = font_name

    status_text, date_text = _format_status_banner(report)
    qr = report.get("quality_report") or {}
    p_status = doc.add_paragraph()
    r_status = p_status.add_run(f"Quality Check Status: {status_text}\n")
    r_status.bold = True
    r_status.font.name = font_name
    r_status.font.color.rgb = (
        RGBColor(0x92, 0x40, 0x0E)
        if report.get("status_outdated") or report.get("verification_status") != "fully_verified"
        else RGBColor(0x06, 0x5F, 0x46)
    )
    r_date = p_status.add_run(
        f"{date_text}  |  Passed: {len(qr.get('passed', []))}  "
        f"Corrected: {len(qr.get('corrected', []))}  "
        f"Not verified: {len(qr.get('not_verified', []))}  "
        f"Failed: {len(qr.get('failed', []))}"
    )
    r_date.font.name = font_name
    r_date.font.size = Pt(9)

    content = report.get("content") or {}
    doc.add_heading("Executive Summary", level=1)
    doc.add_paragraph(content.get("summary") or "")

    doc.add_heading("Data Overview", level=1)
    doc.add_paragraph(content.get("data_overview") or "")

    doc.add_heading("Data Quality Notes", level=1)
    for note in content.get("data_quality_notes") or []:
        doc.add_paragraph(note, style="List Bullet")

    doc.add_heading("Key Findings", level=1)
    for f_item in content.get("key_findings") or []:
        doc.add_paragraph(
            f"{f_item.get('statement', '')} [Source: {f_item.get('source_id', '')}]",
            style="List Number",
        )

    evidence_list = report.get("evidence") or []
    if evidence_list:
        doc.add_heading("Charts & Supporting Tables", level=1)
    for ev in evidence_list:
        doc.add_heading(f"{ev.get('title', 'Evidence')} ({ev.get('id', '')})", level=2)
        png_bytes = _render_chart_png(ev)
        if png_bytes:
            doc.add_picture(BytesIO(png_bytes), width=Inches(6.0))
        cols = [str(c) for c in (ev.get("columns") or [])]
        rows = (ev.get("rows") or [])[:25]
        if cols and rows:
            chunk_size = 8
            col_indices_list = list(range(len(cols)))
            chunks = [col_indices_list[:chunk_size]]
            if len(cols) > chunk_size:
                rest = col_indices_list[chunk_size:]
                for start in range(0, len(rest), chunk_size - 1):
                    chunks.append([0] + rest[start : start + chunk_size - 1])
            for c_positions in chunks:
                col_slice = [cols[c_i] for c_i in c_positions]
                tbl = doc.add_table(rows=1 + len(rows), cols=len(col_slice))
                tbl.style = "Light Grid Accent 1"
                tbl.autofit = True
                for c_idx, col_name in enumerate(col_slice):
                    cell = tbl.rows[0].cells[c_idx]
                    cell.text = col_name
                    for p in cell.paragraphs:
                        for run in p.runs:
                            run.font.size = Pt(8)
                            run.font.name = font_name
                            run.bold = True
                for r_idx, row in enumerate(rows, start=1):
                    for offset, col_pos in enumerate(c_positions):
                        cell = tbl.rows[r_idx].cells[offset]
                        cell.text = "" if row[col_pos] is None else str(row[col_pos])
                        for p in cell.paragraphs:
                            for run in p.runs:
                                run.font.size = Pt(8)
                                run.font.name = font_name
                doc.add_paragraph()

    if content.get("suggested_actions"):
        doc.add_heading("Suggested Actions (Review before acting)", level=1)
        for act in content["suggested_actions"]:
            doc.add_paragraph(act, style="List Bullet")

    if content.get("possible_causes"):
        doc.add_heading("Possible Causes (Unverified guesses — not proven by data)", level=1)
        for cause in content["possible_causes"]:
            doc.add_paragraph(cause, style="List Bullet")

    doc.add_heading("Limitations", level=1)
    doc.add_paragraph(content.get("limitations") or "None noted.")

    doc.add_heading("Quality Check Summary", level=1)
    for heading_lbl, key in [
        ("Not verified", "not_verified"),
        ("Failed", "failed"),
        ("Corrected automatically", "corrected"),
        ("Passed", "passed"),
    ]:
        items = qr.get(key) or []
        if items:
            doc.add_paragraph(f"{heading_lbl} ({len(items)}):").runs[0].bold = True
            for item in items[:15]:
                doc.add_paragraph(f"[{item.get('target', '')}] {item.get('detail', '')}", style="List Bullet")

    out = BytesIO()
    doc.save(out)
    return out.getvalue()
