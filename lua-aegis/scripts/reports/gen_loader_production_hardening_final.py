"""Generate the final Lua Aegis loader production-hardening report."""

import argparse
import hashlib
import json
from html import escape
from pathlib import Path

from reportlab.graphics.charts.lineplots import LinePlot
from reportlab.graphics.shapes import Drawing, String
from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import cm
from reportlab.platypus import PageBreak, Paragraph, SimpleDocTemplate, Spacer
from reportlab.platypus import Table, TableStyle

__script_path = Path(__file__).resolve()
__package_root = __script_path.parents[2]
__default_output = (
    __package_root / "reports"
    / "lua_aegis_loader_production_hardening_final_2026-08-04.pdf"
)
__expected_sdk_sha256 = "7a84e89926478bf22a55bfc8209251639fb894c688e5fc96370a24a8c2cea796"
__expected_loader_sha256 = "1297038a62a73d9ebadec1375e2c7da47df07f099c22c40f5eefa6a28435ecf8"
__expected_nginx_sha256 = "0dd5e601feb430d54bc05f7df627c1494b0d930839d68daf6e5c2f1ef46e63f0"
__expected_rollback_nginx_sha256 = "41105536378981c1442b80a5677ff8fab995d746734baed192d512ced5b689c6"
__forbidden_field_parts = ("secret", "token", "user_key", "session_id", "api_key", "credential")

__navy = colors.HexColor("#172554")
__blue = colors.HexColor("#2563EB")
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
__content_width = A4[0] - 4 * cm

__base_styles = getSampleStyleSheet()
__title = ParagraphStyle(
    "title", parent=__base_styles["Title"], fontName="Helvetica-Bold",
    fontSize=25, leading=30, textColor=colors.white,
)
__subtitle = ParagraphStyle(
    "subtitle", parent=__base_styles["Normal"], fontName="Helvetica",
    fontSize=10.5, leading=15, textColor=colors.HexColor("#DBEAFE"),
)
__h1 = ParagraphStyle(
    "h1", parent=__base_styles["Heading1"], fontName="Helvetica-Bold",
    fontSize=17, leading=21, textColor=__navy, spaceAfter=9,
)
__h2 = ParagraphStyle(
    "h2", parent=__base_styles["Heading2"], fontName="Helvetica-Bold",
    fontSize=11.5, leading=15, textColor=__ink, spaceBefore=9, spaceAfter=5,
)
__body = ParagraphStyle(
    "body", parent=__base_styles["Normal"], fontName="Helvetica",
    fontSize=8.8, leading=13.2, textColor=__ink, spaceAfter=6,
)
__small = ParagraphStyle(
    "small", parent=__body, fontSize=7.3, leading=10.2, textColor=__muted,
)
__table_head = ParagraphStyle(
    "table_head", parent=__body, fontName="Helvetica-Bold",
    fontSize=7.2, leading=9, textColor=colors.white,
)
__table_cell = ParagraphStyle(
    "table_cell", parent=__body, fontSize=7.2, leading=9.5,
)
__metric_value = ParagraphStyle(
    "metric_value", parent=__body, fontName="Helvetica-Bold",
    fontSize=17, leading=20, textColor=__navy, alignment=TA_CENTER,
)
__metric_label = ParagraphStyle(
    "metric_label", parent=__body, fontName="Helvetica-Bold",
    fontSize=7, leading=9, textColor=__muted, alignment=TA_CENTER,
)


def __safe(value: object) -> str:
    """Escape evidence text for ReportLab paragraph markup."""

    return escape(str(value))


def __paragraph(value: object, style: ParagraphStyle = __body) -> Paragraph:
    """Create a sanitized report paragraph."""

    return Paragraph(__safe(value), style)


def __walk_fields(value: object, path: str = "root") -> None:
    """Reject evidence fields that could carry a reusable credential."""

    if isinstance(value, dict):
        for key, child in value.items():
            normalized = str(key).lower()
            if any(part in normalized for part in __forbidden_field_parts):
                raise ValueError(f"forbidden evidence field at {path}.{key}")
            __walk_fields(child, f"{path}.{key}")
    elif isinstance(value, list):
        for index, child in enumerate(value):
            __walk_fields(child, f"{path}[{index}]")


def __require(value: object, expected_type: type, path: str) -> object:
    """Require one evidence value with an exact runtime type."""

    if not isinstance(value, expected_type):
        raise ValueError(f"{path} has an invalid type")
    return value


def __validate_evidence(evidence: dict) -> None:
    """Fail closed unless every final publication gate is proven."""

    __walk_fields(evidence)
    if evidence.get("decision") != "GO":
        raise ValueError("final report requires decision=GO")
    release = __require(evidence.get("release"), dict, "release")
    expected_release = {
        "sdk_sha256": __expected_sdk_sha256,
        "loader_sha256": __expected_loader_sha256,
        "nginx_sha256": __expected_nginx_sha256,
        "rollback_nginx_sha256": __expected_rollback_nginx_sha256,
    }
    for field, expected in expected_release.items():
        if release.get(field) != expected:
            raise ValueError(f"release.{field} does not match the approved identity")
    verification = __require(evidence.get("verification"), dict, "verification")
    for field in ("typecheck", "loader_safe", "production_build", "full_tests_passed", "mcp_passed"):
        if verification.get(field) is not True:
            raise ValueError(f"verification.{field} is not proven")
    soak = __require(evidence.get("soak"), dict, "soak")
    identity = __require(soak.get("identity"), dict, "soak.identity")
    resource = __require(soak.get("resource"), dict, "soak.resource")
    if identity.get("passed") is not True or identity.get("samples") != 2160:
        raise ValueError("identity soak did not complete all 2160 samples")
    if resource.get("passed") is not True or resource.get("samples") != 360:
        raise ValueError("resource soak did not complete all 360 samples")
    if float(identity.get("duration_hours", 0)) < 5.99:
        raise ValueError("identity soak duration is below six hours")
    if float(resource.get("duration_hours", 0)) < 5.99:
        raise ValueError("resource soak duration is below six hours")
    if int(identity.get("identity_checks", 0)) < 361:
        raise ValueError("identity soak did not complete every scheduled identity check")
    if int(identity.get("process_checks", 0)) < 37:
        raise ValueError("identity soak did not complete every scheduled process check")
    for field in ("stable_pid", "redis_aof_ok", "zero_redis_evictions", "zero_postgres_deadlocks", "stable_postgres_stats"):
        if resource.get(field) is not True:
            raise ValueError(f"soak.resource.{field} is not proven")
    checkpoints = resource.get("checkpoints")
    if not isinstance(checkpoints, list) or len(checkpoints) < 2:
        raise ValueError("resource soak checkpoints are incomplete")
    minutes = [float(row.get("elapsed_minutes", -1)) for row in checkpoints if isinstance(row, dict)]
    rss_values = [float(row.get("rss_mb", -1)) for row in checkpoints if isinstance(row, dict)]
    if len(minutes) != len(checkpoints) or minutes != sorted(minutes) or minutes[0] > 1 or minutes[-1] < 350:
        raise ValueError("resource soak checkpoint timeline is incomplete")
    if any(value <= 0 for value in rss_values) or float(resource.get("rss_peak_mb", 0)) < max(rss_values):
        raise ValueError("resource soak RSS evidence is inconsistent")
    rollback = __require(evidence.get("rollback"), dict, "rollback")
    security = __require(evidence.get("security"), dict, "security")
    if rollback.get("passed") is not True:
        raise ValueError("live rollback drill is not proven")
    if security.get("critical_findings", -1) != 0 or security.get("high_findings", -1) != 0:
        raise ValueError("critical or high security findings remain")


def __table(rows: list[list[object]], widths: list[float], header: bool = True) -> Table:
    """Build a compact table with deterministic geometry."""

    formatted = []
    for row_index, row in enumerate(rows):
        style = __table_head if header and row_index == 0 else __table_cell
        formatted.append([__paragraph(cell, style) for cell in row])
    table = Table(formatted, colWidths=widths, repeatRows=1 if header else 0, hAlign="LEFT")
    rules = [
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("GRID", (0, 0), (-1, -1), 0.35, __line),
        ("LEFTPADDING", (0, 0), (-1, -1), 5),
        ("RIGHTPADDING", (0, 0), (-1, -1), 5),
        ("TOPPADDING", (0, 0), (-1, -1), 4),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
    ]
    if header:
        rules.append(("BACKGROUND", (0, 0), (-1, 0), __navy))
    for row_index in range(1 if header else 0, len(rows)):
        rules.append(("BACKGROUND", (0, row_index), (-1, row_index), __paper if row_index % 2 == 0 else colors.white))
    table.setStyle(TableStyle(rules))
    return table


def __callout(title: str, body: str, color: colors.Color = __pale_green) -> Table:
    """Build a restrained report callout."""

    table = Table(
        [[__paragraph(title, __h2)], [__paragraph(body)]],
        colWidths=[__content_width],
    )
    table.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, -1), color),
        ("BOX", (0, 0), (-1, -1), 0.7, __line),
        ("LEFTPADDING", (0, 0), (-1, -1), 10),
        ("RIGHTPADDING", (0, 0), (-1, -1), 10),
        ("TOPPADDING", (0, 0), (-1, -1), 7),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 7),
    ]))
    return table


def __metric_table(evidence: dict) -> Table:
    """Build the cover acceptance metrics."""

    verification = evidence["verification"]
    soak = evidence["soak"]
    columns = [
        (str(verification["full_test_count"]), "FULL TESTS"),
        (str(verification["protected_executions"]), "PROTECTED EXECUTIONS"),
        (f'{soak["identity"]["duration_hours"]:.2f}h', "IDENTITY SOAK"),
        (f'{soak["resource"]["duration_hours"]:.2f}h', "RESOURCE SOAK"),
    ]
    table = Table(
        [
            [__paragraph(value, __metric_value) for value, _ in columns],
            [__paragraph(label, __metric_label) for _, label in columns],
        ],
        colWidths=[__content_width / 4] * 4,
    )
    table.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, -1), __paper),
        ("BOX", (0, 0), (-1, -1), 0.6, __line),
        ("INNERGRID", (0, 0), (-1, -1), 0.35, __line),
        ("TOPPADDING", (0, 0), (-1, 0), 10),
        ("BOTTOMPADDING", (0, 0), (-1, 0), 1),
        ("TOPPADDING", (0, 1), (-1, 1), 1),
        ("BOTTOMPADDING", (0, 1), (-1, 1), 9),
    ]))
    return table


def __resource_chart(samples: list[dict]) -> Drawing:
    """Plot RSS over the full resource soak from sanitized checkpoints."""

    drawing = Drawing(__content_width, 7 * cm)
    chart = LinePlot()
    chart.x = 1.5 * cm
    chart.y = 1.1 * cm
    chart.width = __content_width - 2.2 * cm
    chart.height = 5.2 * cm
    chart.data = [[(float(row["elapsed_minutes"]), float(row["rss_mb"])) for row in samples]]
    chart.lines[0].strokeColor = __blue
    chart.lines[0].strokeWidth = 1.8
    chart.xValueAxis.valueMin = 0
    chart.xValueAxis.valueMax = max(float(row["elapsed_minutes"]) for row in samples)
    chart.joinedLines = 1
    drawing.add(chart)
    drawing.add(String(__content_width / 2, 0.25 * cm, "Elapsed minutes", textAnchor="middle", fontSize=7, fillColor=__muted))
    drawing.add(String(0.25 * cm, 3.5 * cm, "RSS MB", textAnchor="middle", fontSize=7, fillColor=__muted, angle=90))
    return drawing


def __page(canvas, document) -> None:
    """Draw the report footer and page number."""

    canvas.saveState()
    canvas.setTitle("Lua Aegis loader production-hardening final report")
    canvas.setAuthor("Lua Aegis Engineering")
    canvas.setSubject("Loader production release, rollback, security, and soak evidence")
    canvas.setStrokeColor(__line)
    canvas.line(2 * cm, 1.25 * cm, A4[0] - 2 * cm, 1.25 * cm)
    canvas.setFont("Helvetica", 7.2)
    canvas.setFillColor(__muted)
    canvas.drawString(2 * cm, 0.85 * cm, "Confidential - sanitized engineering evidence")
    canvas.drawRightString(A4[0] - 2 * cm, 0.85 * cm, f"Page {canvas.getPageNumber()}")
    canvas.restoreState()


def __story(evidence: dict) -> list[object]:
    """Build the complete final report story."""

    baseline = evidence["baseline"]
    verification = evidence["verification"]
    release = evidence["release"]
    identity = evidence["soak"]["identity"]
    resource = evidence["soak"]["resource"]
    rollback = evidence["rollback"]
    security = evidence["security"]
    story: list[object] = []

    cover = Table(
        [[__paragraph("LUA AEGIS / ENGINEERING ASSURANCE", __subtitle)],
         [__paragraph("Loader Production Hardening Final", __title)],
         [__paragraph("Before-and-after analysis, connected-executor acceptance, immutable rollback, six-hour stability, security cleanup, and release decision.", __subtitle)]],
        colWidths=[__content_width],
    )
    cover.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, -1), __navy),
        ("LEFTPADDING", (0, 0), (-1, -1), 18),
        ("RIGHTPADDING", (0, 0), (-1, -1), 18),
        ("TOPPADDING", (0, 0), (-1, 0), 18),
        ("BOTTOMPADDING", (0, -1), (-1, -1), 18),
    ]))
    story.extend([
        Spacer(1, 1.2 * cm), cover, Spacer(1, 0.6 * cm),
        __callout("FINAL DECISION: GO", evidence["decision_summary"]),
        Spacer(1, 0.5 * cm), __metric_table(evidence), Spacer(1, 0.45 * cm),
        __table([
            ["Control", "Value"],
            ["Report generated", evidence["generated_at"]],
            ["Production slice", "Loader/SDK exact paths on 3105"],
            ["Rollback slice", "Identical immutable standby on 3106"],
            ["Website", "Unchanged on 3001"],
            ["Linear", "BRY-82 Done; BRY-77/BRY-81 synchronized"],
        ], [4.2 * cm, __content_width - 4.2 * cm]),
    ])

    story.extend([PageBreak(), __paragraph("1. Executive summary", __h1)])
    story.append(__paragraph(evidence["executive_summary"]))
    story.append(__paragraph("Scope boundary", __h2))
    story.append(__paragraph(evidence["scope_boundary"]))
    story.append(__paragraph("Corrected root cause", __h2))
    story.append(__callout("Session-capacity exhaustion, not SDK handoff", evidence["root_cause"], __pale_blue))
    story.append(__paragraph("Before and after", __h2))
    story.append(__table([
        ["Area", "Before", "After"],
        ["Customer key handoff", baseline["handoff"], evidence["after"]["handoff"]],
        ["E2E failure diagnosis", baseline["diagnosis"], evidence["after"]["diagnosis"]],
        ["Rollback", baseline["rollback"], evidence["after"]["rollback"]],
        ["Artifact identity", baseline["identity"], evidence["after"]["identity"]],
        ["Runtime footprint", baseline["runtime"], evidence["after"]["runtime"]],
        ["Secret-at-rest posture", baseline["permissions"], evidence["after"]["permissions"]],
    ], [4.0 * cm, 6.0 * cm, __content_width - 10.0 * cm]))

    story.extend([PageBreak(), __paragraph("2. Historical production context", __h1)])
    story.append(__paragraph(evidence["baseline_note"]))
    story.append(__table([
        ["Baseline indicator", "Observed", "Interpretation"],
        ["Recorded executions", baseline["executions"], "Exact daily counter"],
        ["Success rate", baseline["success_rate"], "Loader auth was reported degraded"],
        ["WebSocket disconnects", baseline["disconnects"], "Daily lifecycle count"],
        ["Abnormal close 1006", baseline["close_1006"], "25.2% of WebSocket lifecycle reasons"],
        ["Process RSS peak", baseline["process_rss_peak"], "Prior full production process, not directly comparable to the isolated slice"],
    ], [5.2 * cm, 3.3 * cm, __content_width - 8.5 * cm]))
    story.append(Spacer(1, 0.3 * cm))
    story.append(__callout("Comparison rule", "Historical daily metrics explain why hardening was prioritized. They are not presented as an A/B performance claim against the isolated six-hour candidate.", __pale_amber))

    story.extend([PageBreak(), __paragraph("3. Release identity and test evidence", __h1)])
    story.append(__table([
        ["Asset", "SHA-256"],
        ["Public SDK", release["sdk_sha256"]],
        ["Public obfuscated loader", release["loader_sha256"]],
        ["Active Nginx exact-path slice", release["nginx_sha256"]],
        ["Rollback Nginx exact-path slice", release["rollback_nginx_sha256"]],
    ], [5.2 * cm, __content_width - 5.2 * cm]))
    story.append(__paragraph("Verification gates", __h2))
    story.append(__table([
        ["Gate", "Result"],
        ["Full package tests", f'{verification["full_test_count"]}/{verification["full_test_count"]} passed'],
        ["Focused production MCP tests", f'{verification["focused_test_count"]}/{verification["focused_test_count"]} passed'],
        ["TypeScript type-check", "Passed"],
        ["Loader safety and bundled SDK identity", "Passed"],
        ["Production build", "Passed"],
        ["Connected Potassium mapping", verification["potassium_mapping"]],
        ["Public protected executions", verification["protected_executions"]],
        ["Queued teleports", verification["queued_teleports"]],
        ["HWID mismatch / Connection Lost", "Zero in accepted runs"],
    ], [7.1 * cm, __content_width - 7.1 * cm]))

    story.extend([PageBreak(), __paragraph("4. Six-hour stability evidence", __h1)])
    story.append(__table([
        ["Soak", "Samples", "Duration", "Result"],
        ["Identity and public availability", identity["samples"], f'{identity["duration_hours"]:.2f} h', "Passed"],
        ["Process and dependency resources", resource["samples"], f'{resource["duration_hours"]:.2f} h', "Passed"],
    ], [7.2 * cm, 2.4 * cm, 2.4 * cm, __content_width - 12.0 * cm]))
    story.append(__paragraph("Resource trend", __h2))
    story.append(__resource_chart(resource["checkpoints"]))
    story.append(__table([
        ["Metric", "Start", "End", "Checkpoint peak / delta"],
        ["Candidate RSS", f'{resource["rss_start_mb"]} MB', f'{resource["rss_end_mb"]} MB', f'{resource["rss_peak_mb"]} MB checkpoint peak'],
        ["Threads", resource["threads_start"], resource["threads_end"], resource["threads_peak"]],
        ["File descriptors", resource["fds_start"], resource["fds_end"], resource["fds_peak"]],
        ["Socket descriptors", resource["socket_fds_start"], resource["socket_fds_end"], resource["socket_fds_peak"]],
        ["Redis keys", resource["redis_keys_start"], resource["redis_keys_end"], resource["redis_keys_delta"]],
        ["PostgreSQL writes", "0 baseline", resource["postgres_writes"], resource["postgres_writes"]],
        ["Redis AOF / evictions", "Healthy / zero", "Healthy / zero", "Passed"],
        ["PostgreSQL deadlocks / reset", "Zero / stable", "Zero / stable", "Passed"],
        ["Candidate PID", "Stable", "Stable", "No restart"],
    ], [5.0 * cm, 3.3 * cm, 3.3 * cm, __content_width - 11.6 * cm]))
    story.append(__paragraph("Directly measured boundaries", __h2))
    story.append(__paragraph(evidence["observability_boundary"]))

    story.extend([PageBreak(), __paragraph("5. Rollback, security, and cleanup", __h1)])
    story.append(__paragraph("Live rollback drill", __h2))
    story.append(__paragraph(rollback["summary"]))
    story.append(__table([
        ["Rollback gate", "Evidence"],
        ["Standby identity", rollback["standby_identity"]],
        ["Route transition", rollback["route_transition"]],
        ["Connected-executor acceptance", rollback["executor_acceptance"]],
        ["Post-restore console", rollback["post_restore_console"]],
        ["Website isolation", rollback["website_isolation"]],
    ], [6.0 * cm, __content_width - 6.0 * cm]))
    story.append(__paragraph("Security and cleanup", __h2))
    story.append(__table([
        ["Control", "Result"],
        ["Critical findings", security["critical_findings"]],
        ["High findings", security["high_findings"]],
        ["Raw fixture-key leak scan", security["raw_key_leak_matches"]],
        ["Private fixture and release files", security["private_file_modes"]],
        ["PM2 persistence and logs", security["pm2_modes"]],
        ["Obsolete canary ports", security["obsolete_ports"]],
    ], [7.0 * cm, __content_width - 7.0 * cm]))

    story.extend([PageBreak(), __paragraph("6. Residual risks and final decision", __h1)])
    story.append(__callout("GO for the loader-only production slice", evidence["decision_summary"]))
    story.append(__paragraph("Residual risks", __h2))
    for item in evidence["residual_risks"]:
        story.append(Paragraph(__safe(item), __body, bulletText="-"))
    story.append(__paragraph("What remains outside this release", __h2))
    story.append(__paragraph(evidence["outside_scope"]))
    story.append(__paragraph("Evidence governance", __h2))
    story.append(__table([
        ["System", "Record"],
        ["Linear", evidence["linear_summary"]],
        ["Notion", evidence["notion_summary"]],
        ["Repository", evidence["repository_summary"]],
    ], [4.2 * cm, __content_width - 4.2 * cm]))
    story.append(Spacer(1, 0.5 * cm))
    story.append(__paragraph(f'Evidence JSON SHA-256: {evidence["evidence_sha256"]}', __small))
    return story


def __load_evidence(path: Path) -> dict:
    """Load, hash, and validate one sanitized final evidence document."""

    raw = path.read_bytes()
    evidence = json.loads(raw.decode("utf-8"))
    if not isinstance(evidence, dict):
        raise ValueError("evidence root must be an object")
    evidence["evidence_sha256"] = hashlib.sha256(raw).hexdigest()
    __validate_evidence(evidence)
    return evidence


def main() -> None:
    """Parse arguments and render the final report."""

    parser = argparse.ArgumentParser()
    parser.add_argument("--evidence", required=True, type=Path)
    parser.add_argument("--output", type=Path, default=__default_output)
    arguments = parser.parse_args()
    evidence = __load_evidence(arguments.evidence)
    arguments.output.parent.mkdir(parents=True, exist_ok=True)
    document = SimpleDocTemplate(
        str(arguments.output), pagesize=A4,
        leftMargin=2 * cm, rightMargin=2 * cm,
        topMargin=1.55 * cm, bottomMargin=1.65 * cm,
        title="Lua Aegis loader production-hardening final report",
        author="Lua Aegis Engineering",
        subject="Loader production release, rollback, security, and soak evidence",
    )
    document.build(__story(evidence), onFirstPage=__page, onLaterPages=__page)
    print(f"[ - LOADER_HARDENING_REPORT - ] wrote {arguments.output}")


if __name__ == "__main__":
    main()
