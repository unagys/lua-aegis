#!/usr/bin/env python3
"""Generate the real Roblox loader optimization verification report."""

from __future__ import annotations

import json
import math
from pathlib import Path

from reportlab.graphics.shapes import Drawing, Line, PolyLine, Rect, String
from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER, TA_LEFT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import cm
from reportlab.platypus import (
    KeepTogether,
    PageBreak,
    Paragraph,
    SimpleDocTemplate,
    Spacer,
    Table,
    TableStyle,
)


__root = Path(__file__).resolve().parents[2]
__runtime = __root / "artifacts" / "e2e_audit" / "runtime"
__output = __root / "output" / "pdf" / "lua_aegis_real_roblox_optimization_e2e_2026-08-01.pdf"

__before = json.loads((__runtime / "real_roblox_mcp_profile_2026-08-01.json").read_text())
__after = json.loads((__runtime / "real_roblox_mcp_optimized_profile_2026-08-01.json").read_text())
__evidence = json.loads((__runtime / "real_roblox_mcp_optimized_server_evidence_2026-08-01.json").read_text())

__navy = colors.HexColor("#101827")
__ink = colors.HexColor("#1F2937")
__muted = colors.HexColor("#64748B")
__line = colors.HexColor("#D7DEE9")
__blue = colors.HexColor("#2563EB")
__cyan = colors.HexColor("#0891B2")
__green = colors.HexColor("#16A34A")
__amber = colors.HexColor("#D97706")
__red = colors.HexColor("#DC2626")
__pale_blue = colors.HexColor("#EFF6FF")
__pale_green = colors.HexColor("#F0FDF4")
__pale_amber = colors.HexColor("#FFFBEB")
__pale_red = colors.HexColor("#FEF2F2")
__paper = colors.HexColor("#F8FAFC")

__styles = getSampleStyleSheet()
__styles.add(ParagraphStyle(
    name="ReportTitle",
    parent=__styles["Title"],
    fontName="Helvetica-Bold",
    fontSize=27,
    leading=31,
    textColor=__navy,
    alignment=TA_LEFT,
    spaceAfter=10,
))
__styles.add(ParagraphStyle(
    name="ReportSubtitle",
    parent=__styles["Normal"],
    fontName="Helvetica",
    fontSize=11.5,
    leading=17,
    textColor=__muted,
    spaceAfter=14,
))
__styles.add(ParagraphStyle(
    name="Section",
    parent=__styles["Heading2"],
    fontName="Helvetica-Bold",
    fontSize=16,
    leading=20,
    textColor=__navy,
    spaceBefore=4,
    spaceAfter=8,
))
__styles.add(ParagraphStyle(
    name="Subsection",
    parent=__styles["Heading3"],
    fontName="Helvetica-Bold",
    fontSize=11,
    leading=14,
    textColor=__ink,
    spaceBefore=6,
    spaceAfter=5,
))
__styles.add(ParagraphStyle(
    name="BodyTight",
    parent=__styles["BodyText"],
    fontName="Helvetica",
    fontSize=9.2,
    leading=13.3,
    textColor=__ink,
    spaceAfter=6,
))
__styles.add(ParagraphStyle(
    name="Small",
    parent=__styles["BodyText"],
    fontName="Helvetica",
    fontSize=7.8,
    leading=10.5,
    textColor=__muted,
))
__styles.add(ParagraphStyle(
    name="Metric",
    parent=__styles["Normal"],
    fontName="Helvetica-Bold",
    fontSize=17,
    leading=19,
    textColor=__navy,
    alignment=TA_CENTER,
))
__styles.add(ParagraphStyle(
    name="MetricLabel",
    parent=__styles["Normal"],
    fontName="Helvetica",
    fontSize=7.4,
    leading=9.3,
    textColor=__muted,
    alignment=TA_CENTER,
))


def __p(text: str, style: str = "BodyTight") -> Paragraph:
    return Paragraph(text, __styles[style])


def __page(canvas, doc) -> None:
    canvas.saveState()
    canvas.setStrokeColor(__line)
    canvas.line(1.7 * cm, 1.25 * cm, A4[0] - 1.7 * cm, 1.25 * cm)
    canvas.setFillColor(__muted)
    canvas.setFont("Helvetica", 7.5)
    canvas.drawString(1.7 * cm, 0.82 * cm, "Lua Aegis - real Roblox MCP optimization verification")
    canvas.drawRightString(A4[0] - 1.7 * cm, 0.82 * cm, f"Page {doc.page}")
    canvas.restoreState()


def __metrics(cards: list[tuple[str, str, colors.Color]]) -> Table:
    cells = []
    for value, label, tone in cards:
        cells.append([
            Paragraph(value, __styles["Metric"]),
            Paragraph(label, __styles["MetricLabel"]),
            tone,
        ])
    table = Table([[cell[:2] for cell in cells]], colWidths=[4.05 * cm] * len(cells), rowHeights=[2.15 * cm])
    commands = [
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("BOX", (0, 0), (-1, -1), 0.7, __line),
        ("INNERGRID", (0, 0), (-1, -1), 0.5, __line),
        ("BACKGROUND", (0, 0), (-1, -1), colors.white),
        ("TOPPADDING", (0, 0), (-1, -1), 9),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 8),
    ]
    for index, cell in enumerate(cells):
        commands.append(("LINEABOVE", (index, 0), (index, 0), 3.2, cell[2]))
    table.setStyle(TableStyle(commands))
    return table


def __table(rows: list[list[str]], widths: list[float], highlights: dict[int, colors.Color] | None = None) -> Table:
    rendered = [[__p(str(value), "Small") for value in row] for row in rows]
    table = Table(rendered, colWidths=widths, repeatRows=1, hAlign="LEFT")
    commands = [
        ("BACKGROUND", (0, 0), (-1, 0), __navy),
        ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
        ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("GRID", (0, 0), (-1, -1), 0.45, __line),
        ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, __paper]),
        ("LEFTPADDING", (0, 0), (-1, -1), 6),
        ("RIGHTPADDING", (0, 0), (-1, -1), 6),
        ("TOPPADDING", (0, 0), (-1, -1), 5),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
    ]
    for row, tone in (highlights or {}).items():
        commands.append(("BACKGROUND", (0, row), (-1, row), tone))
    table.setStyle(TableStyle(commands))
    return table


def __callout(title: str, body: str, tone: colors.Color, background: colors.Color) -> Table:
    table = Table([[
        __p(f"<b>{title}</b><br/>{body}", "BodyTight"),
    ]], colWidths=[16.2 * cm])
    table.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, -1), background),
        ("BOX", (0, 0), (-1, -1), 0.7, tone),
        ("LINEBEFORE", (0, 0), (0, 0), 4, tone),
        ("LEFTPADDING", (0, 0), (-1, -1), 12),
        ("RIGHTPADDING", (0, 0), (-1, -1), 12),
        ("TOPPADDING", (0, 0), (-1, -1), 9),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 8),
    ]))
    return table


def __cpu_chart() -> Drawing:
    width, height = 16.1 * cm, 6.1 * cm
    drawing = Drawing(width, height)
    left, bottom = 2.6 * cm, 1.0 * cm
    chart_w, chart_h = width - 3.2 * cm, height - 1.7 * cm
    maximum = 14.0
    rows = [
        ("Baseline average", __after["baseline"]["cpu_avg_ms"], __muted),
        ("Post-load average", __after["during"]["cpu_avg_ms"], __blue),
        ("Baseline p95", __after["baseline"]["cpu_p95_ms"], __muted),
        ("Post-load p95", __after["during"]["cpu_p95_ms"], __cyan),
        ("Post-load maximum", __after["during"]["cpu_max_ms"], __amber),
    ]
    for tick in range(0, 15, 2):
        x = left + chart_w * tick / maximum
        drawing.add(Line(x, bottom, x, bottom + chart_h, strokeColor=__line, strokeWidth=0.5))
        drawing.add(String(x, bottom - 10, str(tick), fontName="Helvetica", fontSize=7, textAnchor="middle", fillColor=__muted))
    row_h = chart_h / len(rows)
    for index, (label, value, tone) in enumerate(rows):
        y = bottom + chart_h - (index + 0.72) * row_h
        drawing.add(String(left - 7, y + 2, label, fontName="Helvetica", fontSize=7.2, textAnchor="end", fillColor=__ink))
        bar_w = chart_w * min(value, maximum) / maximum
        drawing.add(Rect(left, y - 2, bar_w, row_h * 0.48, fillColor=tone, strokeColor=tone))
        drawing.add(String(left + bar_w + 5, y + 1, f"{value:.2f} ms", fontName="Helvetica-Bold", fontSize=7.2, fillColor=tone))
    drawing.add(String(left + chart_w / 2, 4, "Roblox Stats.FrameTime (ms)", fontName="Helvetica", fontSize=7.3, textAnchor="middle", fillColor=__muted))
    return drawing


def __timeline_chart() -> Drawing:
    width, height = 16.1 * cm, 6.3 * cm
    drawing = Drawing(width, height)
    left, bottom = 1.25 * cm, 1.0 * cm
    chart_w, chart_h = width - 1.75 * cm, height - 1.75 * cm
    old = [row["sample_gap_ms"] for row in __before["timeline"] if isinstance(row.get("sample_gap_ms"), (int, float))]
    new = [row["sample_gap_ms"] for row in __after["timeline"] if row.get("stage") == "during"]

    def points(values: list[float], tone: colors.Color) -> None:
        coords = []
        for index, value in enumerate(values):
            x = left + chart_w * index / max(1, len(values) - 1)
            log_value = math.log10(max(100.0, value))
            y = bottom + chart_h * (log_value - 2.0) / (math.log10(7000.0) - 2.0)
            coords.extend((x, y))
        drawing.add(PolyLine(coords, strokeColor=tone, strokeWidth=1.2))

    for value, label in [(100, "100"), (250, "250"), (1000, "1,000"), (6000, "6,000")]:
        y = bottom + chart_h * (math.log10(value) - 2.0) / (math.log10(7000.0) - 2.0)
        drawing.add(Line(left, y, left + chart_w, y, strokeColor=__line, strokeWidth=0.5))
        drawing.add(String(left - 5, y - 2, label, fontName="Helvetica", fontSize=6.8, textAnchor="end", fillColor=__muted))
    points(old, __red)
    points(new, __green)
    drawing.add(Line(left, bottom, left, bottom + chart_h, strokeColor=__ink, strokeWidth=0.7))
    drawing.add(Line(left, bottom, left + chart_w, bottom, strokeColor=__ink, strokeWidth=0.7))
    drawing.add(String(left, height - 11, "Before", fontName="Helvetica-Bold", fontSize=7.4, fillColor=__red))
    drawing.add(String(left + 42, height - 11, "After", fontName="Helvetica-Bold", fontSize=7.4, fillColor=__green))
    drawing.add(String(left + chart_w / 2, 4, "Sample sequence (logarithmic Y axis, milliseconds)", fontName="Helvetica", fontSize=7.2, textAnchor="middle", fillColor=__muted))
    return drawing


def __phase_table() -> Table:
    phase = __evidence["debug_snapshots"][0]["phases"]
    rows = [
        ["Recorded phase", "Time", "Reading"],
        ["Node selection", f"{phase['node_ready']:.1f} ms", "No visible stall"],
        ["Anti-tamper gate", f"{phase['anti_tamper_gate']:.1f} ms", "CPU-only check"],
        ["Authentication", f"{phase['auth']:.1f} ms", "Dominant loader cost"],
        ["Bootstrap", f"{phase['bootstrap']:.1f} ms", "Negligible"],
        ["Payload handoff", f"{__evidence['debug_snapshots'][0]['loader_s']:.3f} s", "End-to-end loader time"],
    ]
    return __table(rows, [5.8 * cm, 3.2 * cm, 7.2 * cm])


def __build() -> None:
    __output.parent.mkdir(parents=True, exist_ok=True)
    doc = SimpleDocTemplate(
        str(__output),
        pagesize=A4,
        rightMargin=1.7 * cm,
        leftMargin=1.7 * cm,
        topMargin=1.55 * cm,
        bottomMargin=1.65 * cm,
        title="Lua Aegis real Roblox MCP optimization verification",
        author="Lua Aegis engineering",
    )

    story = []
    story.append(Spacer(1, 0.35 * cm))
    story.append(__p("REAL ROBLOX MCP / POST-FIX", "Small"))
    story.append(Spacer(1, 0.15 * cm))
    story.append(__p("Loader scheduler optimization", "ReportTitle"))
    story.append(__p(
        "A real Potassium client ran the complete Lua Aegis v9 loader, executed a wrapped payload, stayed alive through debug collection and HTTP heartbeat, and returned 300 post-load samples. The two six-second stalls from the earlier run did not recur.",
        "ReportSubtitle",
    ))
    story.append(__metrics([
        ("0", "post-load gaps over 250 ms", __green),
        ("106.19 ms", "largest 100 ms sample gap", __green),
        ("11.87 ms", "maximum CPU frame time", __amber),
        ("1.615 s", "loader to payload handoff", __blue),
    ]))
    story.append(Spacer(1, 0.45 * cm))
    story.append(__callout(
        "Verdict: fixed in the tested runtime",
        "The payload executed, JSON and Instance checks passed, script_key was consumed, the debug snapshot reached the server on a normal heartbeat, and no scheduler freeze appeared during the 30-second post-load window.",
        __green,
        __pale_green,
    ))
    story.append(Spacer(1, 0.4 * cm))
    story.append(__p("What changed", "Section"))
    story.append(__table([
        ["Source of delay", "Old behavior", "Optimized behavior"],
        ["Dead WebSocket route", "The loader received a token and probed a route that plain Next.js could not upgrade.", "Start and resume omit the token unless the custom WS runtime is active."],
        ["Daily debug", "A standalone native POST ran after handoff, after waiting for the post window.", "The snapshot waits locally, then rides the next existing HTTP heartbeat or WS frame."],
        ["Garbage collection", "A forced full collect ran after compilation.", "The forced collect is gone; Lua resumes incremental collection."],
    ], [4.1 * cm, 6.05 * cm, 6.05 * cm], {1: __pale_green, 2: __pale_green, 3: __pale_green}))
    story.append(Spacer(1, 0.35 * cm))
    story.append(__p("Test date: 1 August 2026, Asia/Jakarta. Target: live Roblox client connected to the active local MCP bridge.", "Small"))

    story.append(PageBreak())
    story.append(__p("1. Measured result", "Section"))
    story.append(__p(
        "The earlier profile recorded two recovery gaps above six seconds. The optimized profile used the same MCP bridge and loader path, but the Roblox client was capped at 60 FPS instead of roughly 240 FPS. Scheduler gaps and CPU frame time remain valid; cross-run FPS does not.",
    ))
    story.append(__table([
        ["Metric", "Earlier run", "Optimized run", "Result"],
        ["Scheduler gaps over 1,000 ms", "2", "0", "PASS"],
        ["Largest sampled gap", "6,060.67 ms", "106.19 ms", "98.25% lower"],
        ["CPU frame p95", "6,005.95 ms in recovery", "5.62 ms post-load", "No freeze"],
        ["CPU frame maximum", "6,010.60 ms", "11.87 ms", "Below 16.7 ms frame budget"],
        ["Payload", "Executed", "Executed with checksum 1,017,745,206", "PASS"],
        ["Post-load observation", "About 15 s recovery", "30 s / 300 samples", "Longer optimized window"],
    ], [4.55 * cm, 4.15 * cm, 4.5 * cm, 3 * cm], {1: __pale_green, 2: __pale_green, 3: __pale_green, 4: __pale_green, 5: __pale_green, 6: __pale_green}))
    story.append(Spacer(1, 0.35 * cm))
    story.append(__p("CPU frame time after the fix", "Subsection"))
    story.append(__cpu_chart())
    story.append(__callout(
        "CPU interpretation",
        "The 11.87 ms maximum is a single frame-time observation, not a sustained spike. Post-load average was 4.18 ms versus a 4.02 ms baseline. Post-load p95 was slightly lower than baseline: 5.62 ms versus 5.80 ms.",
        __amber,
        __pale_amber,
    ))

    story.append(PageBreak())
    story.append(__p("2. Scheduler and transport evidence", "Section"))
    story.append(__timeline_chart())
    story.append(__p(
        "The chart uses a logarithmic Y axis because the earlier six-second gaps would flatten every normal sample into a straight line. The optimized trace stays around the intentional 100 ms polling interval. Its largest overrun beyond that interval was about 6.19 ms.",
    ))
    story.append(Spacer(1, 0.15 * cm))
    story.append(__p("Server-side proof", "Subsection"))
    story.append(__table([
        ["Assertion", "Observed evidence", "Status"],
        ["Plain Next runtime issued no WS token", "Session metadata had no ws_token property", "PASS"],
        ["Debug mode was on", "18 scoped test-log lines captured for the disposable session", "PASS"],
        ["Payload completed", "Roblox console printed protected payload executed", "PASS"],
        ["Debug snapshot arrived", "One loader_debug_daily row, tied to the session", "PASS"],
        ["Heartbeat survived", "HTTP heartbeat returned 200 after payload handoff", "PASS"],
    ], [5.1 * cm, 8.2 * cm, 2.9 * cm], {1: __pale_green, 2: __pale_green, 3: __pale_green, 4: __pale_green, 5: __pale_green}))
    story.append(Spacer(1, 0.3 * cm))
    story.append(__phase_table())
    story.append(Spacer(1, 0.25 * cm))
    story.append(__callout(
        "FPS limitation",
        "This run held 60 FPS for every baseline and post-load sample. The earlier client reported about 240 FPS, so this document does not treat FPS as a software-version A/B metric. CPU frame time and scheduler gaps are the reliable comparison.",
        __amber,
        __pale_amber,
    ))

    story.append(PageBreak())
    story.append(__p("3. Verification and handoff", "Section"))
    story.append(__table([
        ["Check", "Result", "Notes"],
        ["TypeScript", "PASS", "tsc --noEmit with incremental cache disabled"],
        ["Automated tests", "PASS", "67 passed, 0 failed"],
        ["Loader safety guard", "PASS", "No known development or weak-secret artifact"],
        ["Real Roblox MCP", "PASS", "Complete v9 auth, delivery, payload, debug and heartbeat path"],
        ["Manual security review", "PASS", "No high-confidence issue in the changed transport scope"],
        ["Fixture cleanup", "PASS", "Seven database groups returned zero rows; R2 object absent"],
        ["Production loader rebuild", "BLOCKED", "Luraph rejected the build because the account has insufficient tokens"],
    ], [5.2 * cm, 2.6 * cm, 8.4 * cm], {1: __pale_green, 2: __pale_green, 3: __pale_green, 4: __pale_green, 5: __pale_green, 6: __pale_green, 7: __pale_amber}))
    story.append(Spacer(1, 0.35 * cm))
    story.append(__callout(
        "Release boundary",
        "The source implementation and live development path are verified. The production obfuscated loader artifact was not rebuilt. Add Luraph quota, run npm run build-loader, then repeat the loader safety guard before deployment.",
        __amber,
        __pale_amber,
    ))
    story.append(Spacer(1, 0.35 * cm))
    story.append(__p("Security scope", "Subsection"))
    story.append(__p(
        "No vulnerability test was run, per request. The code review covered the new authenticated debug transport: HTTP snapshots inherit heartbeat HMAC and nonce checks; WS snapshots use the authenticated session channel; payload size is capped at 8 KiB; numeric and text fields are clamped before storage. The legacy standalone debug endpoint remains for older loaders.",
    ))
    story.append(__p("Evidence set", "Subsection"))
    story.append(__p(
        "Raw profiles and server evidence are stored under artifacts/e2e_audit/runtime. The optimized profile contains all 330 samples. The server evidence records the session metadata, test logs, debug row, activity row and Roblox console output. Test keys and disposable IDs were removed during cleanup.",
    ))
    story.append(Spacer(1, 0.2 * cm))
    story.append(__callout(
        "Operational state after the test",
        "The temporary Next.js server is stopped. The active Roblox MCP bridge remains online with three connected clients. Database testing configuration was restored to its prior disabled state.",
        __blue,
        __pale_blue,
    ))

    doc.build(story, onFirstPage=__page, onLaterPages=__page)


if __name__ == "__main__":
    __build()
    print(__output)
