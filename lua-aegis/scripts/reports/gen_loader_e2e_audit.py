import csv
import hashlib
import json
import os
from datetime import date
from html import escape

from reportlab.graphics.shapes import Drawing, Line, Rect, String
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


__root = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
__evidence_dir = os.path.join(__root, "artifacts", "e2e_audit")
__report_dir = os.path.join(__evidence_dir, "report")
__output_pdf = os.path.join(__report_dir, "lua_aegis_loader_e2e_audit_2026-08-01.pdf")

__navy = colors.HexColor("#172554")
__blue = colors.HexColor("#2563EB")
__cyan = colors.HexColor("#0891B2")
__green = colors.HexColor("#15803D")
__amber = colors.HexColor("#B45309")
__red = colors.HexColor("#B91C1C")
__ink = colors.HexColor("#101828")
__muted = colors.HexColor("#475467")
__line = colors.HexColor("#D0D5DD")
__paper = colors.HexColor("#F8FAFC")
__pale_blue = colors.HexColor("#EFF6FF")
__pale_green = colors.HexColor("#ECFDF3")
__pale_amber = colors.HexColor("#FFFAEB")
__pale_red = colors.HexColor("#FEF3F2")


def __read_json(path):

    with open(path, "r", encoding="utf-8") as handle:
        return json.load(handle)


def __read_csv(path):

    with open(path, "r", encoding="utf-8", newline="") as handle:
        return list(csv.DictReader(handle))


def __sha256(path):

    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


__paired = __read_csv(os.path.join(__evidence_dir, "performance", "paired_ab_summary.csv"))
__comparison = __read_csv(os.path.join(__evidence_dir, "performance", "performance_comparison.csv"))
__runtime = __read_json(os.path.join(__evidence_dir, "runtime", "roblox_after_run.json"))
__idle = __read_json(os.path.join(__evidence_dir, "runtime", "roblox_idle_control.json"))
__beacon = __read_json(os.path.join(__evidence_dir, "runtime", "loader_debug_beacon.json"))[0]
__cleanup = __read_json(os.path.join(__evidence_dir, "runtime", "cleanup_verification.json"))

__styles = getSampleStyleSheet()


def __style(name, **values):

    parent = values.pop("parent", __styles["Normal"])
    return ParagraphStyle(name, parent=parent, **values)


__title = __style(
    "report_title",
    fontName="Helvetica-Bold",
    fontSize=25,
    leading=29,
    textColor=colors.white,
    alignment=TA_LEFT,
)
__subtitle = __style(
    "report_subtitle",
    fontName="Helvetica",
    fontSize=11,
    leading=16,
    textColor=colors.HexColor("#DBEAFE"),
)
__h1 = __style(
    "section_heading",
    fontName="Helvetica-Bold",
    fontSize=18,
    leading=22,
    textColor=__navy,
    spaceBefore=4,
    spaceAfter=10,
)
__h2 = __style(
    "subsection_heading",
    fontName="Helvetica-Bold",
    fontSize=12,
    leading=15,
    textColor=__ink,
    spaceBefore=11,
    spaceAfter=5,
)
__body = __style(
    "report_body",
    fontName="Helvetica",
    fontSize=9.2,
    leading=13.5,
    textColor=__ink,
    spaceAfter=6,
)
__small = __style(
    "report_small",
    fontName="Helvetica",
    fontSize=7.5,
    leading=10.2,
    textColor=__muted,
    spaceAfter=3,
)
__mono = __style(
    "report_mono",
    fontName="Courier",
    fontSize=7,
    leading=9.5,
    textColor=__ink,
)
__center = __style(
    "report_center",
    fontName="Helvetica",
    fontSize=8,
    leading=10,
    textColor=__muted,
    alignment=TA_CENTER,
)
__metric_label = __style(
    "metric_label",
    fontName="Helvetica-Bold",
    fontSize=7.5,
    leading=9,
    textColor=__muted,
    alignment=TA_CENTER,
)
__metric_value = __style(
    "metric_value",
    fontName="Helvetica-Bold",
    fontSize=15,
    leading=18,
    textColor=__navy,
    alignment=TA_CENTER,
)
__table_header = __style(
    "table_header",
    fontName="Helvetica-Bold",
    fontSize=7.4,
    leading=9.2,
    textColor=colors.white,
)
__table_cell = __style(
    "table_cell",
    fontName="Helvetica",
    fontSize=7.4,
    leading=9.4,
    textColor=__ink,
)
__table_cell_small = __style(
    "table_cell_small",
    fontName="Helvetica",
    fontSize=6.5,
    leading=8.2,
    textColor=__ink,
)


def __paragraph(value, style=__body):

    return Paragraph(value, style)


def __safe(value):

    return escape(str(value))


def __table(rows, widths, header=True, compact=False, row_colors=None):

    cell_style = __table_cell_small if compact else __table_cell
    formatted = []
    for row_index, row in enumerate(rows):
        style = __table_header if header and row_index == 0 else cell_style
        formatted.append([__paragraph(__safe(cell), style) for cell in row])
    table = Table(formatted, colWidths=widths, repeatRows=1 if header else 0, hAlign="LEFT")
    rules = [
        ("BACKGROUND", (0, 0), (-1, 0), __navy if header else colors.white),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("GRID", (0, 0), (-1, -1), 0.35, __line),
        ("LEFTPADDING", (0, 0), (-1, -1), 5),
        ("RIGHTPADDING", (0, 0), (-1, -1), 5),
        ("TOPPADDING", (0, 0), (-1, -1), 4),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
    ]
    for row_index in range(1 if header else 0, len(rows)):
        background = __paper if row_index % 2 == 0 else colors.white
        if row_colors and row_index in row_colors:
            background = row_colors[row_index]
        rules.append(("BACKGROUND", (0, row_index), (-1, row_index), background))
    table.setStyle(TableStyle(rules))
    return table


def __metric_cards(values):

    cells = []
    for label, value in values:
        cells.append(
            [
                __paragraph(__safe(value), __metric_value),
                __paragraph(__safe(label), __metric_label),
            ]
        )
    columns = [[cell[0], cell[1]] for cell in cells]
    row_one = [column[0] for column in columns]
    row_two = [column[1] for column in columns]
    table = Table([row_one, row_two], colWidths=[4.05 * cm] * len(values), rowHeights=[0.78 * cm, 0.62 * cm])
    table.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, -1), __pale_blue),
                ("BOX", (0, 0), (-1, -1), 0.5, colors.HexColor("#BFDBFE")),
                ("INNERGRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#BFDBFE")),
                ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                ("LEFTPADDING", (0, 0), (-1, -1), 4),
                ("RIGHTPADDING", (0, 0), (-1, -1), 4),
                ("TOPPADDING", (0, 0), (-1, -1), 3),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 3),
            ]
        )
    )
    return table


def __callout(title, text, tone="blue"):

    palette = {
        "blue": (__pale_blue, __blue),
        "green": (__pale_green, __green),
        "amber": (__pale_amber, __amber),
        "red": (__pale_red, __red),
    }
    background, accent = palette[tone]
    content = __paragraph("<b>%s</b><br/>%s" % (title, text), __body)
    table = Table([[content]], colWidths=[16.2 * cm])
    table.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, -1), background),
                ("LINEBEFORE", (0, 0), (0, -1), 4, accent),
                ("BOX", (0, 0), (-1, -1), 0.4, accent),
                ("LEFTPADDING", (0, 0), (-1, -1), 10),
                ("RIGHTPADDING", (0, 0), (-1, -1), 10),
                ("TOPPADDING", (0, 0), (-1, -1), 8),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
            ]
        )
    )
    return table


def __grouped_bar_chart(title, categories, series, unit, value_format="%.1f"):

    width = 460
    height = 205
    left = 48
    bottom = 42
    plot_width = 390
    plot_height = 125
    drawing = Drawing(width, height)
    all_values = [value for _, values, _ in series for value in values]
    maximum = max(all_values) * 1.20 if all_values else 1
    drawing.add(String(0, height - 14, title, fontName="Helvetica-Bold", fontSize=9.5, fillColor=__ink))
    drawing.add(Line(left, bottom, left, bottom + plot_height, strokeColor=__line, strokeWidth=0.8))
    drawing.add(Line(left, bottom, left + plot_width, bottom, strokeColor=__line, strokeWidth=0.8))
    for grid_index in range(5):
        y = bottom + plot_height * grid_index / 4
        value = maximum * grid_index / 4
        drawing.add(Line(left, y, left + plot_width, y, strokeColor=__line, strokeWidth=0.3))
        drawing.add(String(4, y - 2, (value_format % value) + unit, fontName="Helvetica", fontSize=6, fillColor=__muted))
    group_width = plot_width / max(1, len(categories))
    bar_width = min(21, group_width / (len(series) + 1))
    for category_index, category in enumerate(categories):
        center = left + group_width * (category_index + 0.5)
        drawing.add(String(center - 22, bottom - 14, category, fontName="Helvetica", fontSize=7, fillColor=__ink))
        for series_index, (_, values, color) in enumerate(series):
            value = values[category_index]
            x = center + (series_index - (len(series) - 1) / 2) * (bar_width + 3) - bar_width / 2
            bar_height = plot_height * value / maximum
            drawing.add(Rect(x, bottom, bar_width, bar_height, fillColor=color, strokeColor=None))
            drawing.add(String(x - 2, bottom + bar_height + 3, value_format % value, fontName="Helvetica-Bold", fontSize=5.7, fillColor=color))
    legend_x = left
    for name, _, color in series:
        drawing.add(Rect(legend_x, 7, 8, 8, fillColor=color, strokeColor=None))
        drawing.add(String(legend_x + 12, 8, name, fontName="Helvetica", fontSize=7, fillColor=__muted))
        legend_x += 112
    return drawing


def __phase_chart(phases):

    width = 460
    height = 116
    drawing = Drawing(width, height)
    bar_x = 12
    bar_y = 43
    bar_width = 436
    bar_height = 28
    total = sum(value for _, value, _ in phases)
    drawing.add(String(0, height - 13, "Measured time-to-payload phase breakdown", fontName="Helvetica-Bold", fontSize=9.5, fillColor=__ink))
    cursor = bar_x
    for name, value, color in phases:
        segment = bar_width * value / total
        drawing.add(Rect(cursor, bar_y, segment, bar_height, fillColor=color, strokeColor=colors.white, strokeWidth=0.4))
        if segment > 35:
            drawing.add(String(cursor + 4, bar_y + 10, "%s %.1f ms" % (name, value), fontName="Helvetica-Bold", fontSize=6.5, fillColor=colors.white))
        cursor += segment
    legend_x = 12
    for name, value, color in phases:
        drawing.add(Rect(legend_x, 17, 8, 8, fillColor=color, strokeColor=None))
        drawing.add(String(legend_x + 12, 18, "%s: %.1f ms" % (name, value), fontName="Helvetica", fontSize=6.5, fillColor=__muted))
        legend_x += 108
    drawing.add(String(12, 3, "Total loader beacon: %.0f ms" % total, fontName="Helvetica-Bold", fontSize=7, fillColor=__navy))
    return drawing


def __timeline_chart(title, values, clip_ms=20):

    width = 460
    height = 164
    drawing = Drawing(width, height)
    left = 40
    bottom = 28
    plot_width = 405
    plot_height = 102
    drawing.add(String(0, height - 12, title, fontName="Helvetica-Bold", fontSize=9.5, fillColor=__ink))
    drawing.add(Line(left, bottom, left, bottom + plot_height, strokeColor=__line, strokeWidth=0.8))
    drawing.add(Line(left, bottom, left + plot_width, bottom, strokeColor=__line, strokeWidth=0.8))
    for threshold in (4, 8, 16):
        y = bottom + plot_height * threshold / clip_ms
        drawing.add(Line(left, y, left + plot_width, y, strokeColor=__line, strokeWidth=0.35))
        drawing.add(String(7, y - 2, "%d ms" % threshold, fontName="Helvetica", fontSize=6, fillColor=__muted))
    usable = values[:120]
    for index in range(1, len(usable)):
        previous = min(clip_ms, usable[index - 1])
        current = min(clip_ms, usable[index])
        x1 = left + plot_width * (index - 1) / max(1, len(usable) - 1)
        x2 = left + plot_width * index / max(1, len(usable) - 1)
        y1 = bottom + plot_height * previous / clip_ms
        y2 = bottom + plot_height * current / clip_ms
        color = __red if previous >= 16 or current >= 16 else __blue
        drawing.add(Line(x1, y1, x2, y2, strokeColor=color, strokeWidth=0.8))
    drawing.add(String(left, 8, "Sample index (first %d retained telemetry points)" % len(usable), fontName="Helvetica", fontSize=6.5, fillColor=__muted))
    drawing.add(String(300, 8, "Values above 20 ms are clipped", fontName="Helvetica", fontSize=6.5, fillColor=__red))
    return drawing


def __section(story, number, title):

    story.append(Paragraph("%s. %s" % (number, title), __h1))


def __page_header(canvas, document):

    canvas.saveState()
    page_number = canvas.getPageNumber()
    if page_number > 1:
        canvas.setStrokeColor(__line)
        canvas.line(2 * cm, A4[1] - 1.2 * cm, A4[0] - 2 * cm, A4[1] - 1.2 * cm)
        canvas.setFont("Helvetica-Bold", 7)
        canvas.setFillColor(__navy)
        canvas.drawString(2 * cm, A4[1] - 0.95 * cm, "LUA AEGIS / LOADER E2E AUDIT")
        canvas.setFont("Helvetica", 7)
        canvas.setFillColor(__muted)
        canvas.drawRightString(A4[0] - 2 * cm, A4[1] - 0.95 * cm, "CONFIDENTIAL")
    canvas.setStrokeColor(__line)
    canvas.line(2 * cm, 1.35 * cm, A4[0] - 2 * cm, 1.35 * cm)
    canvas.setFont("Helvetica", 7)
    canvas.setFillColor(__muted)
    canvas.drawString(2 * cm, 1.02 * cm, "Evidence captured 1 August 2026")
    canvas.drawRightString(A4[0] - 2 * cm, 1.02 * cm, "Page %d" % page_number)
    canvas.restoreState()


def __cover(story):

    banner = Table(
        [
            [
                Paragraph("LUA AEGIS", __subtitle),
            ],
            [
                Paragraph("Loader end-to-end<br/>audit report", __title),
            ],
            [
                Paragraph("Compatibility update, performance, Roblox runtime, vulnerability review, and debugging coverage", __subtitle),
            ],
        ],
        colWidths=[17 * cm],
        rowHeights=[1.1 * cm, 3.1 * cm, 1.3 * cm],
    )
    banner.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, -1), __navy),
                ("LEFTPADDING", (0, 0), (-1, -1), 18),
                ("RIGHTPADDING", (0, 0), (-1, -1), 18),
                ("TOPPADDING", (0, 0), (-1, -1), 10),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 10),
                ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
            ]
        )
    )
    story.append(Spacer(1, 1.2 * cm))
    story.append(banner)
    story.append(Spacer(1, 0.8 * cm))
    story.append(
        __callout(
            "Release verdict: BLOCKED",
            "The getgenv() compatibility path works end to end and shows no material local performance regression. Release remains blocked because disabled scripts can still execute through deferred and cached paths.",
            "red",
        )
    )
    story.append(Spacer(1, 0.55 * cm))
    story.append(
        __table(
            [
                ["Field", "Value"],
                ["Before source", "HEAD cf010c289972517f126919b6a2eeb4b7d5e3f0cf"],
                ["After source", "Current worktree with getgenv() key resolution"],
                ["Before SHA-256", "316d3d41bdf30185f8559647dddb55541936ef25ecfb67bbd3ad666854cbf412"],
                ["After SHA-256", "061cbb0aa4699bb1a0af88a679011cdacfcad68c92f37dcfafe702e95a3030ca"],
                ["Real client", "Roblox / Potassium / place 123974602339071"],
                ["Test date", date(2026, 8, 1).strftime("%d %B %Y")],
            ],
            [3.6 * cm, 12.6 * cm],
        )
    )
    story.append(Spacer(1, 0.6 * cm))
    story.append(__paragraph("Prepared from reproducible local evidence and a live Roblox MCP execution. Every limitation and unexecuted test is listed explicitly.", __center))
    story.append(PageBreak())


def __executive_summary(story):

    __section(story, 1, "Executive summary")
    story.append(
        __metric_cards(
            [
                ("Measured executions", "290"),
                ("Automated tests", "59 / 59"),
                ("Security findings", "1H + 4M"),
                ("Roblox payload", "Executed"),
            ]
        )
    )
    story.append(Spacer(1, 0.35 * cm))
    story.append(
        __paragraph(
            "The original one-line payload check was too weak. This audit replaces it with a deterministic payload that performs computation, JSON encode/decode, instance creation, attribute verification, key consumption, and cleanup inside a real Roblox client. The full loader sequence reached the payload successfully with the key present only in <font name='Courier'>getgenv()</font>."
        )
    )
    story.append(
        __paragraph(
            "The compatibility change is small and its local performance is effectively neutral. In the stronger interleaved A/B comparison, median loader time moved from 68.95 ms to 68.35 ms at 120 KB and from 235.60 ms to 235.40 ms at 500 KB. Process CPU time and peak RSS were also flat within host noise."
        )
    )
    story.append(
        __paragraph(
            "The audit did find a release blocker unrelated to <font name='Courier'>getgenv()</font>: script status is enforced only at <font name='Courier'>/api/v9/pl</font>. Deferred format-2, cached format-1, and resume paths can bypass that endpoint, which means a disabled script may still run. This is a confirmed code-path vulnerability, not a hypothetical style concern."
        )
    )
    summary_rows = [
        ["Area", "Result", "What the evidence supports"],
        ["Compatibility", "PASS", "getgenv()-only key resolved, consumed, and payload executed"],
        ["Local speed", "PASS", "No material paired regression at 120 KB or 500 KB"],
        ["Real client FPS", "OBSERVED", "Steady post-loader control averaged 239.80 FPS with zero >33 ms spikes"],
        ["CPU spikes", "LIMITED", "Process CPU totals captured; no Roblox MicroProfiler trace"],
        ["Security", "BLOCKED", "Disabled-script enforcement can be bypassed"],
        ["Production artifact", "LIMITED", "Fresh Luraph build unavailable because quota was exhausted"],
    ]
    story.append(__table(summary_rows, [3.1 * cm, 2.2 * cm, 10.9 * cm], row_colors={2: __pale_green, 5: __pale_red}))
    story.append(Spacer(1, 0.35 * cm))
    story.append(
        __callout(
            "What this report does not claim",
            "It does not claim native before-update Roblox FPS, per-frame CPU utilization, GPU timing, or production-obfuscated equivalence. Those measurements were not available. Synthetic 60 FPS harness output is kept separate from real-client telemetry.",
            "amber",
        )
    )


def __scope_and_method(story):

    story.append(PageBreak())
    __section(story, 2, "Scope, provenance, and method")
    story.append(__paragraph("The audit combines four independent evidence tracks. Each track answers a different question; combining them without labeling would produce misleading charts."))
    rows = [
        ["Track", "Environment", "Question answered", "Evidence"],
        ["Paired A/B", "Local Luau harness", "Did the loader update change time, CPU total, or RSS?", "20 matched pairs; 40 executions"],
        ["Size matrix", "Local Luau harness", "Does behavior hold across 50-500 KB and warm cache?", "250 executions plus negative control"],
        ["Real client", "Roblox + Potassium", "Does the current loader reach a meaningful payload with getgenv-only input?", "One complete authenticated run"],
        ["Code security", "Source review + targeted tests", "Can trust boundaries be bypassed?", "1 high and 4 medium findings"],
    ]
    story.append(__table(rows, [2.5 * cm, 3.3 * cm, 5.1 * cm, 5.3 * cm], compact=True))
    story.append(Paragraph("Code delta under test", __h2))
    story.append(
        __paragraph(
            "The after source adds defensive key resolution from <font name='Courier'>getgenv()</font> and removes <font name='Courier'>script_key</font> from shared executor environments after capture. The before source is the committed loader at HEAD. The exact diff and both source files are preserved in the evidence directory."
        )
    )
    story.append(
        __table(
            [
                ["Property", "Before", "After"],
                ["Input used for primary path", "Global loader environment", "getgenv() only"],
                ["Expected getgenv-only result", "Reject: cannot resolve key", "Accept and consume key"],
                ["Source identity", "Committed HEAD", "Dirty worktree snapshot"],
                ["Source hash", "316d3d41...cbf412", "061cbb0a...0300ca"],
            ],
            [4.2 * cm, 5.9 * cm, 6.1 * cm],
        )
    )
    story.append(Paragraph("Measurement rules", __h2))
    rules = [
        ["Rule", "Reason"],
        ["Interleaved before/after order", "Reduces thermal and scheduling bias"],
        ["Median and p95 reported", "Avoids a single fast or slow run dominating the conclusion"],
        ["Real-client time-to-payload from loader beacon", "Separates user-visible handoff from post-handoff telemetry waits"],
        ["Synthetic FPS labeled synthetic", "Harness scheduler starts after synchronous loader startup"],
        ["Unknowns remain unknown", "No fabricated native baseline or CPU-spike trace"],
    ]
    story.append(__table(rules, [5.1 * cm, 11.1 * cm]))


def __performance(story):

    story.append(PageBreak())
    __section(story, 3, "Before/after performance")
    paired_by_tag = {row["tag"]: row for row in __paired}
    categories = ["120 KB", "500 KB"]
    before_load = [float(paired_by_tag["120k"]["before_load_s_median"]) * 1000, float(paired_by_tag["500k"]["before_load_s_median"]) * 1000]
    after_load = [float(paired_by_tag["120k"]["after_load_s_median"]) * 1000, float(paired_by_tag["500k"]["after_load_s_median"]) * 1000]
    before_p95 = [float(paired_by_tag["120k"]["before_load_s_p95"]) * 1000, float(paired_by_tag["500k"]["before_load_s_p95"]) * 1000]
    after_p95 = [float(paired_by_tag["120k"]["after_load_s_p95"]) * 1000, float(paired_by_tag["500k"]["after_load_s_p95"]) * 1000]
    story.append(__grouped_bar_chart("Interleaved A/B loader time", categories, [("Before median", before_load, __navy), ("After median", after_load, __blue), ("Before p95", before_p95, __amber), ("After p95", after_p95, __cyan)], " ms"))
    rows = [["Payload", "Pairs", "Before median", "After median", "Matched median delta", "p95 before / after"]]
    for tag in ("120k", "500k"):
        row = paired_by_tag[tag]
        rows.append(
            [
                tag.replace("k", " KB"),
                row["pairs"],
                "%.2f ms" % (float(row["before_load_s_median"]) * 1000),
                "%.2f ms" % (float(row["after_load_s_median"]) * 1000),
                "%+.2f ms" % (float(row["paired_delta_load_s_median"]) * 1000),
                "%.2f / %.2f ms" % (float(row["before_load_s_p95"]) * 1000, float(row["after_load_s_p95"]) * 1000),
            ]
        )
    story.append(__table(rows, [2.4 * cm, 1.4 * cm, 3 * cm, 3 * cm, 3.2 * cm, 3.2 * cm], compact=True))
    story.append(Spacer(1, 0.3 * cm))
    story.append(__callout("Performance verdict", "The paired data does not show a material loader-time regression. The 120 KB median improved by 0.95 ms; the 500 KB median changed by only +0.05 ms.", "green"))

    story.append(PageBreak())
    __section(story, 4, "CPU totals, wall time, and memory")
    before_cpu = [float(paired_by_tag["120k"]["before_cpu_time_s_median"]) * 1000, float(paired_by_tag["500k"]["before_cpu_time_s_median"]) * 1000]
    after_cpu = [float(paired_by_tag["120k"]["after_cpu_time_s_median"]) * 1000, float(paired_by_tag["500k"]["after_cpu_time_s_median"]) * 1000]
    story.append(__grouped_bar_chart("Complete-process CPU time", categories, [("Before", before_cpu, __navy), ("After", after_cpu, __blue)], " ms"))
    before_rss = [float(paired_by_tag["120k"]["before_max_rss_bytes_median"]) / 1024 / 1024, float(paired_by_tag["500k"]["before_max_rss_bytes_median"]) / 1024 / 1024]
    after_rss = [float(paired_by_tag["120k"]["after_max_rss_bytes_median"]) / 1024 / 1024, float(paired_by_tag["500k"]["after_max_rss_bytes_median"]) / 1024 / 1024]
    story.append(__grouped_bar_chart("Maximum resident set size", categories, [("Before", before_rss, __navy), ("After", after_rss, __cyan)], " MiB"))
    details = [
        ["Payload", "CPU before", "CPU after", "Wall before", "Wall after", "RSS before", "RSS after"],
        ["120 KB", "260 ms", "250 ms", "270 ms", "270 ms", "36.42 MiB", "36.31 MiB"],
        ["500 KB", "830 ms", "835 ms", "850 ms", "850 ms", "106.35 MiB", "105.90 MiB"],
    ]
    story.append(__table(details, [2.3 * cm, 2.3 * cm, 2.3 * cm, 2.3 * cm, 2.3 * cm, 2.3 * cm, 2.3 * cm], compact=True))
    story.append(Spacer(1, 0.25 * cm))
    story.append(__callout("CPU-spike limit", "These are complete-process CPU totals from /usr/bin/time. They are useful for regression detection but cannot show when a spike occurred. Native per-frame CPU and GPU traces require Roblox MicroProfiler capture.", "amber"))


def __real_runtime(story):

    story.append(PageBreak())
    __section(story, 5, "Real Roblox end-to-end execution")
    story.append(
        __metric_cards(
            [
                ("Time to payload", "1.901 s"),
                ("Payload checksum", str(__runtime["payload"]["checksum"])),
                ("Source fetched", "%d B" % __runtime["loader"]["source_bytes"]),
                ("Key consumed", "Yes"),
            ]
        )
    )
    story.append(Spacer(1, 0.3 * cm))
    phases = __beacon["phases"]
    story.append(
        __phase_chart(
            [
                ("Node", float(phases["node_ready"]), __cyan),
                ("Gate", float(phases["anti_tamper_gate"]), __amber),
                ("Auth", float(phases["auth"]), __blue),
                ("Bootstrap", float(phases["bootstrap"]), __green),
            ]
        )
    )
    story.append(__paragraph("The client fetched and compiled the served bootstrap, completed v9 init/start authentication, decrypted the disposable R2 artifact, and handed control to the test payload. The test key existed only in <font name='Courier'>getgenv()</font>; the loader removed it after capture."))
    payload_rows = [
        ["Payload check", "Observed", "Result"],
        ["Deterministic loop checksum", str(__runtime["payload"]["checksum"]), "PASS"],
        ["HttpService JSON round-trip", str(__runtime["payload"]["json_ok"]).lower(), "PASS"],
        ["Instance create / attribute / destroy", str(__runtime["payload"]["instance_ok"]).lower(), "PASS"],
        ["getgenv script_key removed", str(__runtime["key_consumed"]).lower(), "PASS"],
        ["BindableEvent callback", "signal_value = 0", "NOT CONFIRMED"],
        ["Payload compute time", "%.3f ms" % (__runtime["payload"]["work_elapsed_s"] * 1000), "OBSERVED"],
    ]
    story.append(__table(payload_rows, [6.7 * cm, 5 * cm, 4.5 * cm], row_colors={1: __pale_green, 2: __pale_green, 3: __pale_green, 4: __pale_green, 5: __pale_amber}))
    story.append(Spacer(1, 0.3 * cm))
    story.append(__callout("Why the external call took 9.105 seconds", "The loader beacon shows payload handoff at 1.901 seconds. The outer MCP call returned after 7.811 seconds of chunk runtime because a post-handoff debug task waits up to about five seconds to collect FPS telemetry. The observed six-second frame outliers line up with that diagnostic scheduling. They are not evidence that the payload itself waited nine seconds.", "amber"))


def __fps(story):

    story.append(PageBreak())
    __section(story, 6, "FPS, frame timing, and memory")
    typical_rows = [
        ["Window", "Average FPS", "p50 frame", "p95 frame", "p99 frame", "Max frame", ">33 ms spikes"],
        ["Pre-load control", "%.2f" % __runtime["before"]["avg_fps"], "%.3f ms" % __runtime["before"]["frame_ms_p50"], "%.3f ms" % __runtime["before"]["frame_ms_p95"], "%.3f ms" % __runtime["before"]["frame_ms_p99"], "%.3f ms" % __runtime["before"]["frame_ms_max"], str(__runtime["before"]["frames_over_33_3"])],
        ["Post-loader idle control", "%.2f" % __idle["avg_fps"], "%.3f ms" % __idle["p50_ms"], "%.3f ms" % __idle["p95_ms"], "%.3f ms" % __idle["p99_ms"], "%.3f ms" % __idle["max_ms"], str(__idle["spikes_over_33ms"])],
        ["Instrumented outer window", "%.2f" % __runtime["during"]["avg_fps"], "%.3f ms" % __runtime["during"]["frame_ms_p50"], "%.3f ms" % __runtime["during"]["frame_ms_p95"], "%.3f ms" % __runtime["during"]["frame_ms_p99"], "%.1f ms" % __runtime["during"]["frame_ms_max"], str(__runtime["during"]["frames_over_33_3"])],
    ]
    story.append(__table(typical_rows, [3.4 * cm, 2.0 * cm, 2.0 * cm, 2.0 * cm, 2.0 * cm, 2.3 * cm, 2.0 * cm], compact=True, row_colors={1: __pale_green, 2: __pale_green, 3: __pale_amber}))
    story.append(Spacer(1, 0.25 * cm))
    story.append(__timeline_chart("Real-client frame timing before loader (typical range)", __runtime["before"]["timeline_ms"]))
    story.append(__timeline_chart("Instrumented run frame timing (outliers clipped for readability)", __runtime["during"]["timeline_ms"]))
    story.append(__callout("FPS interpretation", "The current build was stable before the run and in a separate post-loader idle control. The instrumented outer window contains a 6008.8 ms scheduling outlier. Because native before-update telemetry was not captured, this report does not present the real-client FPS rows as a software-version A/B comparison.", "amber"))
    story.append(Spacer(1, 0.25 * cm))
    memory_delta = __runtime["memory"]["total_mb_after"] - __runtime["memory"]["total_mb_before"]
    memory_rows = [
        ["Memory measure", "Before", "After", "Delta"],
        ["Roblox total memory", "%.3f MiB" % __runtime["memory"]["total_mb_before"], "%.3f MiB" % __runtime["memory"]["total_mb_after"], "%+.3f MiB" % memory_delta],
        ["Lua GC count", "%d KB" % __runtime["memory"]["gc_kb_before"], "%d KB" % __runtime["memory"]["gc_kb_after"], "%+d KB" % (__runtime["memory"]["gc_kb_after"] - __runtime["memory"]["gc_kb_before"])],
    ]
    story.append(__table(memory_rows, [4.7 * cm, 3.7 * cm, 3.7 * cm, 4.1 * cm]))


def __security(story):

    story.append(PageBreak())
    __section(story, 7, "Vulnerability findings")
    story.append(__callout("Release blocker", "A disabled script is not reliably disabled. Status is checked in /api/v9/pl, but several execution paths skip that endpoint and still receive executable material.", "red"))
    findings = [
        ["ID", "Severity", "Finding", "Status"],
        ["V-01", "HIGH", "Disabled scripts can still execute through deferred format-2, cached format-1, and resume paths", "CONFIRMED"],
        ["V-02", "MEDIUM", "Roblox account-limit identity accepts a plausible attacker-controlled session_info.uid", "CONFIRMED"],
        ["V-03", "MEDIUM", "Persistent HWID lock is portable because the pin is client-readable and arbitrary 64-hex values are trusted", "CONFIRMED"],
        ["V-04", "MEDIUM", "Repeated /auth/start requests can amplify full artifact decrypt/encrypt CPU work", "CONFIRMED"],
        ["V-05", "MEDIUM", "Trust-only rewards can bypass provider visit when headers are absent and attestation is fail-open", "CONFIG-DEPENDENT"],
    ]
    story.append(__table(findings, [1.2 * cm, 1.8 * cm, 10.3 * cm, 2.9 * cm], compact=True, row_colors={1: __pale_red, 2: __pale_amber, 3: __pale_amber, 4: __pale_amber, 5: __pale_amber}))

    story.append(Paragraph("V-01: disabled-script bypass", __h2))
    story.append(__paragraph("The v4 bootstrap endpoint serves a loader without checking script status. The v9 init/start handlers load the script and return rekeyed executable material without enforcing status. Only preload checks the status, while deferred, cached, and resume paths can skip preload."))
    evidence_rows = [
        ["Evidence", "Source reference"],
        ["Bootstrap served without status gate", "controller/v4/v4.loader_serve.controller.ts:101-136"],
        ["Status enforced only in preload", "controller/v9/v9.preload.controller.ts:156-176"],
        ["Deferred path skips preload", "core/loader/loader.template.lua:7179-7195"],
        ["Cached format-1 path skips preload", "core/loader/loader.template.lua:5031-5040"],
        ["Resume returns material without status gate", "controller/v9/v9.rs.controller.ts:157-214"],
    ]
    story.append(__table(evidence_rows, [7.3 * cm, 8.9 * cm], compact=True))
    story.append(__paragraph("Recommended fix: enforce <font name='Courier'>script.status === 'active'</font> in every server endpoint that can mint, rekey, resume, or return executable material. Add endpoint tests for inactive status on init, start, preload, and resume."))

    story.append(PageBreak())
    __section(story, 8, "Security detail and controls that held")
    detail_rows = [
        ["Finding", "Attack path", "Recommended control"],
        ["V-02 account-limit identity", "A syntactically valid uid supplied by the client becomes the account identity", "Bind UID to server-verified Roblox identity or signed platform proof"],
        ["V-03 portable HWID", "Client-readable pin and caller-supplied 64-hex h can be copied", "Derive identity from server-verifiable signals; treat client HWID only as risk input"],
        ["V-04 start amplification", "Fresh nonces allow repeated start calls; rate limit is off by default; session_start is not one-shot", "Require started=false atomically, enable mandatory rate limits, cache or bound rekey work"],
        ["V-05 rewards bypass", "Missing Sec-Fetch-Site and fail-open attestation can permit trust-only completion", "Fail closed for reward issuance and verify provider-side completion"],
    ]
    story.append(__table(detail_rows, [3.5 * cm, 6.3 * cm, 6.4 * cm], compact=True))
    story.append(Paragraph("Controls that held", __h2))
    held_rows = [
        ["Control", "Observed result"],
        ["AK1 / HMAC tamper detection", "Wrong keys and modified payloads were rejected"],
        ["Envelope verification order", "Signature is checked before freshness and body parsing"],
        ["Nonce consumption", "Redis path is atomic; PostgreSQL fallback fails closed"],
        ["Bootstrap parameter encoding", "UUID validation and Lua string escaping reduce injection risk"],
        ["Targeted loader fixture tests", "Five focused tests passed"],
    ]
    story.append(__table(held_rows, [5.6 * cm, 10.6 * cm], row_colors={1: __pale_green, 2: __pale_green, 3: __pale_green, 4: __pale_green, 5: __pale_green}))
    story.append(Spacer(1, 0.25 * cm))
    story.append(__callout("Manual review note", "CodeRabbit CLI was not installed, so the security and code review was performed manually against the source and targeted test evidence.", "blue"))


def __debugging(story):

    story.append(PageBreak())
    __section(story, 9, "Debugging and test coverage")
    test_rows = [
        ["Test group", "Result", "Evidence / qualification"],
        ["Repository automated suite", "59 / 59 PASS", "npm test"],
        ["TypeScript type check", "PASS", "Clean retry after stopping Next dev and moving malformed .next output"],
        ["Loader safety guard", "PASS", "45 static safety invariants"],
        ["Lint", "0 errors", "309 existing warnings"],
        ["Crypto and wrapper observations", "106 / 106 PASS", "Five offline smoke scripts"],
        ["Performance matrix", "250 / 250 PASS", "Primary and control executions"],
        ["Paired A/B", "40 / 40 PASS", "20 matched pairs"],
        ["Real Roblox flow", "PASS", "Authenticated handoff and meaningful payload execution"],
        ["BindableEvent callback", "NOT CONFIRMED", "Callback was not observed without an explicit yield"],
    ]
    story.append(__table(test_rows, [5.0 * cm, 3.0 * cm, 8.2 * cm], compact=True, row_colors={1: __pale_green, 2: __pale_green, 3: __pale_green, 4: __pale_amber, 5: __pale_green, 6: __pale_green, 7: __pale_green, 8: __pale_green, 9: __pale_amber}))
    story.append(Paragraph("Type-check incident", __h2))
    story.append(__paragraph("The first type-check saw a malformed generated file at <font name='Courier'>.next/dev/types/routes.d.ts</font> while the development server was live. The server was stopped, the generated directory was moved to <font name='Courier'>/tmp/lua-aegis-next-full-audit-20260801</font> for recovery, and the clean retry passed. No source file was deleted."))
    story.append(Paragraph("Coverage number that must not be misread", __h2))
    story.append(__paragraph("An experimental Node coverage run reported 84.20% lines, 75.99% branches, and 55.80% functions. It does not execute the real Lua loader or several v9 controllers. The report therefore does not treat it as loader coverage or as proof of security completeness."))
    story.append(Paragraph("Known test gaps", __h2))
    gaps = [
        ["Gap", "Impact"],
        ["Inactive script endpoint regression", "The high-severity status bypass has no automated regression test"],
        ["Fresh Luraph production artifact", "Quota exhaustion prevented after-obfuscation equivalence testing"],
        ["Native Roblox MicroProfiler", "No time-resolved CPU, GPU, render, or scheduler trace"],
        ["Native before-update Roblox run", "Real FPS data cannot be presented as a version A/B"],
        ["Manual executor red-team suite", "Eleven invasive hook, GC, upvalue, constant, decompile, cache, and anti-kick probes were not run"],
        ["Controller branch matrix", "Bans, expiry, HWID mismatch, replay, timestamps, limits, preload mismatch, R2 errors, and heartbeat branches remain incomplete"],
        ["Long-duration soak", "This audit does not prove 12-hour or 24/7 stability"],
    ]
    story.append(__table(gaps, [6.0 * cm, 10.2 * cm], compact=True, row_colors={1: __pale_red, 2: __pale_amber, 3: __pale_amber, 4: __pale_amber, 5: __pale_amber, 6: __pale_amber, 7: __pale_amber}))


def __release_gate(story):

    story.append(PageBreak())
    __section(story, 10, "Release gate and required follow-up")
    gate_rows = [
        ["Gate", "Current status", "Exit criterion"],
        ["getgenv compatibility", "PASS", "Keep focused key-resolution test green"],
        ["Local performance", "PASS", "Paired median and p95 remain within agreed regression budget"],
        ["Disabled-script enforcement", "FAIL", "All executable-material endpoints reject inactive scripts; regression tests pass"],
        ["Start amplification", "OPEN", "Atomic one-shot transition and mandatory rate limit verified"],
        ["Identity / HWID trust", "OPEN", "Server-verifiable binding replaces client assertions"],
        ["Production-obfuscated E2E", "OPEN", "Fresh Luraph build executes through the same matrix and real client"],
        ["Native performance trace", "OPEN", "Before/after MicroProfiler capture documents CPU, GPU, render, and frame spikes"],
    ]
    story.append(__table(gate_rows, [4.7 * cm, 2.6 * cm, 8.9 * cm], row_colors={1: __pale_green, 2: __pale_green, 3: __pale_red, 4: __pale_amber, 5: __pale_amber, 6: __pale_amber, 7: __pale_amber}))
    story.append(Spacer(1, 0.35 * cm))
    story.append(__callout("Decision", "Do not ship this loader as release-ready while V-01 remains open. The compatibility fix itself can be retained; the block is the server-side script-status invariant.", "red"))
    story.append(Paragraph("Recommended order", __h2))
    action_rows = [
        ["Priority", "Action", "Verification"],
        ["1", "Centralize active-script authorization and call it from preload, init, start, resume, and every rekey path", "Inactive script integration matrix"],
        ["2", "Make session start an atomic one-shot transition and enforce rate limits by default", "Concurrent start/replay load test"],
        ["3", "Replace trusted uid and portable HWID assertions with server-verifiable identity", "Spoofed identity test cases"],
        ["4", "Rebuild through Luraph when quota is available", "Hash-pinned obfuscated E2E"],
        ["5", "Capture native before/after MicroProfiler sessions", "Frame, CPU, GPU, memory, and network charts"],
        ["6", "Run the invasive executor red-team suite in an isolated test account and place", "Signed probe log and cleanup proof"],
    ]
    story.append(__table(action_rows, [1.4 * cm, 9.6 * cm, 5.2 * cm], compact=True))


def __appendix(story):

    story.append(PageBreak())
    __section(story, "A", "Full performance summary")
    rows = [["Case", "N/side", "Before median", "After median", "Delta", "Before p95", "After p95"]]
    primary = [row for row in __comparison if row["comparison"] == "user_key_path"]
    sort_order = {"50k": 0, "120k": 1, "250k": 2, "500k": 3, "warm120k": 4}
    for row in sorted(primary, key=lambda value: sort_order[value["tag"]]):
        rows.append(
            [
                row["tag"],
                row["before_repetitions"],
                "%.2f ms" % (float(row["before_load_s_median"]) * 1000),
                "%.2f ms" % (float(row["after_load_s_median"]) * 1000),
                "%+.2f%%" % float(row["delta_pct_load_s_median"]),
                "%.2f ms" % (float(row["before_load_s_p95"]) * 1000),
                "%.2f ms" % (float(row["after_load_s_p95"]) * 1000),
            ]
        )
    story.append(__table(rows, [2.4 * cm, 1.6 * cm, 2.7 * cm, 2.7 * cm, 2.3 * cm, 2.7 * cm, 2.7 * cm], compact=True))
    story.append(Spacer(1, 0.3 * cm))
    story.append(__paragraph("The 250-run matrix covers the primary key path and a vararg control across 50 KB, 120 KB, 250 KB, 500 KB, and a 120 KB warm-cache case. All executions succeeded. The before-source getgenv-only negative control failed as expected because the old loader could not read the key."))
    story.append(__paragraph("The interleaved 120 KB and 500 KB results are the preferred regression evidence. The broader matrix is retained to show size coverage, but its non-interleaved order makes it more sensitive to host state."))
    story.append(Paragraph("Evidence inventory", __h2))
    evidence_files = [
        "performance/README.md",
        "performance/loader_change.diff",
        "performance/performance_runs.csv",
        "performance/performance_summary.csv",
        "performance/performance_comparison.csv",
        "performance/paired_ab_runs.csv",
        "performance/paired_ab_summary.csv",
        "runtime/roblox_after_run.json",
        "runtime/roblox_idle_control.json",
        "runtime/loader_debug_beacon.json",
        "runtime/database_evidence.json",
        "runtime/cleanup_verification.json",
        "test_logs/npm_test.log",
        "test_logs/type_check_retry.log",
        "test_logs/loader_safe.log",
        "test_logs/lint.log",
    ]
    inventory = [["Artifact", "SHA-256"]]
    for relative_path in evidence_files:
        full_path = os.path.join(__evidence_dir, relative_path)
        inventory.append([relative_path, __sha256(full_path)])
    story.append(__table(inventory, [6.4 * cm, 9.8 * cm], compact=True))

    story.append(PageBreak())
    __section(story, "B", "Runtime cleanup and evidence integrity")
    cleanup_rows = [["Disposable resource", "Remaining count / state"]]
    for key in ("account", "project", "script", "user", "sessions", "activity", "debug"):
        cleanup_rows.append([key, str(__cleanup[key])])
    cleanup_rows.append(["R2 object", "deleted" if __cleanup["r2_deleted"] else "present"])
    story.append(__table(cleanup_rows, [7.0 * cm, 9.2 * cm], row_colors={index: __pale_green for index in range(1, len(cleanup_rows))}))
    story.append(Spacer(1, 0.35 * cm))
    story.append(__paragraph("The audit used a disposable account, project, script, user, session, activity rows, debug rows, and R2 payload. Cleanup verification found zero remaining database rows and confirmed deletion of the R2 object. The Roblox MCP bridge remained enabled for follow-up testing; the Next development server was stopped."))
    story.append(__paragraph("A first live payload variant contained an avoidable wait and was rejected as contaminated. The payload was replaced, server caching was disabled for the rerun, and only the clean rerun is used for the functional verdict. This incident is kept in the methodology record because silent cache reuse would have invalidated the result."))
    story.append(Paragraph("Evidence interpretation glossary", __h2))
    glossary = [
        ["Label", "Meaning"],
        ["PASS", "The stated behavior was executed and matched its expected result"],
        ["CONFIRMED", "A code or runtime path provides direct evidence of the finding"],
        ["OBSERVED", "The value was measured, but the environment limits broader inference"],
        ["LIMITED", "Useful evidence exists, but it does not answer the full question"],
        ["NOT CONFIRMED", "The probe ran but did not prove the expected behavior"],
        ["OPEN", "Work or verification remains before release"],
    ]
    story.append(__table(glossary, [3.6 * cm, 12.6 * cm]))
    story.append(Spacer(1, 0.5 * cm))
    story.append(__callout("Bottom line", "The new key-resolution path works. Local speed and memory are stable. The product is still not ready to ship because disabled-script authorization is not enforced on every executable path.", "red"))


def __write_manifest():

    manifest_path = os.path.join(__report_dir, "evidence_manifest.sha256")
    rows = []
    for directory, _, names in os.walk(__evidence_dir):
        for name in sorted(names):
            path = os.path.join(directory, name)
            if path == manifest_path or path == __output_pdf:
                continue
            relative = os.path.relpath(path, __evidence_dir)
            rows.append("%s  %s" % (__sha256(path), relative))
    with open(manifest_path, "w", encoding="utf-8") as handle:
        handle.write("\n".join(sorted(rows)) + "\n")
    return manifest_path


def main():

    os.makedirs(__report_dir, exist_ok=True)
    story = []
    __cover(story)
    __executive_summary(story)
    __scope_and_method(story)
    __performance(story)
    __real_runtime(story)
    __fps(story)
    __security(story)
    __debugging(story)
    __release_gate(story)
    __appendix(story)
    document = SimpleDocTemplate(
        __output_pdf,
        pagesize=A4,
        leftMargin=2 * cm,
        rightMargin=2 * cm,
        topMargin=1.55 * cm,
        bottomMargin=1.65 * cm,
        title="Lua Aegis loader end-to-end audit report",
        author="Codex",
        subject="Loader compatibility, performance, Roblox runtime, security, and debugging evidence",
    )
    document.build(story, onFirstPage=__page_header, onLaterPages=__page_header)
    manifest_path = __write_manifest()
    print("[ - E2E_AUDIT - ] wrote %s" % __output_pdf)
    print("[ - E2E_AUDIT - ] wrote %s" % manifest_path)


if __name__ == "__main__":
    main()
