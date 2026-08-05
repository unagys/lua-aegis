#!/usr/bin/env python3
"""Generate the post-remediation Lua Aegis loader security report."""

from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path

from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER, TA_LEFT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfbase import pdfmetrics
from reportlab.platypus import (
    KeepTogether,
    PageBreak,
    Paragraph,
    SimpleDocTemplate,
    Spacer,
    Table,
    TableStyle,
)


ROOT = Path(__file__).resolve().parents[2]
OUTPUT = ROOT / "artifacts/e2e_audit/report/lua_aegis_security_remediation_2026-08-01.pdf"

INK = colors.HexColor("#17202A")
MUTED = colors.HexColor("#5D6D7E")
NAVY = colors.HexColor("#16243A")
BLUE = colors.HexColor("#2F6FED")
GREEN = colors.HexColor("#159A63")
GREEN_BG = colors.HexColor("#E8F7F0")
RED = colors.HexColor("#C53D4A")
RED_BG = colors.HexColor("#FCEBED")
AMBER = colors.HexColor("#A86E00")
AMBER_BG = colors.HexColor("#FFF4D8")
LINE = colors.HexColor("#D9E1EA")
SURFACE = colors.HexColor("#F5F7FA")
WHITE = colors.white


def register_fonts() -> tuple[str, str]:
    """Register bundled system fonts when available."""

    regular = Path("/System/Library/Fonts/Supplemental/Arial.ttf")
    bold = Path("/System/Library/Fonts/Supplemental/Arial Bold.ttf")
    if regular.exists() and bold.exists():
        pdfmetrics.registerFont(TTFont("ReportRegular", str(regular)))
        pdfmetrics.registerFont(TTFont("ReportBold", str(bold)))
        return "ReportRegular", "ReportBold"
    return "Helvetica", "Helvetica-Bold"


REGULAR, BOLD = register_fonts()


def styles() -> dict[str, ParagraphStyle]:
    """Build the report typography system."""

    base = getSampleStyleSheet()
    return {
        "cover_title": ParagraphStyle(
            "CoverTitle",
            parent=base["Title"],
            fontName=BOLD,
            fontSize=27,
            leading=31,
            textColor=WHITE,
            alignment=TA_LEFT,
            spaceAfter=8,
        ),
        "cover_subtitle": ParagraphStyle(
            "CoverSubtitle",
            parent=base["BodyText"],
            fontName=REGULAR,
            fontSize=11,
            leading=16,
            textColor=colors.HexColor("#DCE6F2"),
        ),
        "h1": ParagraphStyle(
            "H1",
            parent=base["Heading1"],
            fontName=BOLD,
            fontSize=19,
            leading=23,
            textColor=NAVY,
            spaceBefore=3,
            spaceAfter=10,
        ),
        "h2": ParagraphStyle(
            "H2",
            parent=base["Heading2"],
            fontName=BOLD,
            fontSize=12,
            leading=15,
            textColor=NAVY,
            spaceBefore=8,
            spaceAfter=5,
        ),
        "body": ParagraphStyle(
            "Body",
            parent=base["BodyText"],
            fontName=REGULAR,
            fontSize=9.2,
            leading=13.5,
            textColor=INK,
            spaceAfter=7,
        ),
        "small": ParagraphStyle(
            "Small",
            parent=base["BodyText"],
            fontName=REGULAR,
            fontSize=7.7,
            leading=10.5,
            textColor=MUTED,
        ),
        "table": ParagraphStyle(
            "Table",
            parent=base["BodyText"],
            fontName=REGULAR,
            fontSize=7.2,
            leading=9.5,
            textColor=INK,
        ),
        "table_bold": ParagraphStyle(
            "TableBold",
            parent=base["BodyText"],
            fontName=BOLD,
            fontSize=7.2,
            leading=9.5,
            textColor=INK,
        ),
        "status": ParagraphStyle(
            "Status",
            parent=base["BodyText"],
            fontName=BOLD,
            fontSize=10.5,
            leading=14,
            textColor=GREEN,
            alignment=TA_CENTER,
        ),
    }


S = styles()


def p(text: str, style: str = "body") -> Paragraph:
    """Create a styled paragraph."""

    return Paragraph(text, S[style])


def report_table(rows: list[list[object]], widths: list[float], header: bool = True) -> Table:
    """Create a consistent wrapped table."""

    table = Table(rows, colWidths=widths, repeatRows=1 if header else 0, hAlign="LEFT")
    commands: list[tuple] = [
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("GRID", (0, 0), (-1, -1), 0.45, LINE),
        ("LEFTPADDING", (0, 0), (-1, -1), 5),
        ("RIGHTPADDING", (0, 0), (-1, -1), 5),
        ("TOPPADDING", (0, 0), (-1, -1), 5),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
    ]
    if header:
        commands.extend([
            ("BACKGROUND", (0, 0), (-1, 0), NAVY),
            ("TEXTCOLOR", (0, 0), (-1, 0), WHITE),
        ])
    for index in range(1 if header else 0, len(rows)):
        if index % 2 == 0:
            commands.append(("BACKGROUND", (0, index), (-1, index), SURFACE))
    table.setStyle(TableStyle(commands))
    return table


def header_footer(canvas, document) -> None:
    """Draw page chrome."""

    width, height = A4
    page_number = canvas.getPageNumber()
    canvas.saveState()
    if page_number > 1:
        canvas.setStrokeColor(LINE)
        canvas.setLineWidth(0.5)
        canvas.line(18 * mm, height - 14 * mm, width - 18 * mm, height - 14 * mm)
        canvas.setFont(REGULAR, 7)
        canvas.setFillColor(MUTED)
        canvas.drawString(18 * mm, height - 10.5 * mm, "LUA AEGIS / SECURITY REMEDIATION")
        canvas.drawRightString(width - 18 * mm, 4 * mm, f"Page {page_number}")
    canvas.restoreState()


def verdict_card() -> Table:
    """Build the scoped final verdict card."""

    card = Table(
        [[p("RETEST VERDICT", "table_bold"), p("PASS", "status")],
         [p("Open confirmed findings", "table"), p("0", "status")],
         [p("Retested confirmed findings", "table"), p("5 / 5 closed", "status")]],
        colWidths=[62 * mm, 52 * mm],
    )
    card.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, -1), GREEN_BG),
        ("BOX", (0, 0), (-1, -1), 1.0, GREEN),
        ("INNERGRID", (0, 0), (-1, -1), 0.45, colors.HexColor("#B8E2CF")),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("LEFTPADDING", (0, 0), (-1, -1), 8),
        ("RIGHTPADDING", (0, 0), (-1, -1), 8),
        ("TOPPADDING", (0, 0), (-1, -1), 7),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 7),
    ]))
    return card


def build_story() -> list[object]:
    """Assemble report content."""

    story: list[object] = []

    cover = Table([[p("LUA AEGIS", "cover_title")],
                   [p("Loader Security Remediation and End-to-End Retest", "cover_subtitle")],
                   [Spacer(1, 18 * mm)],
                   [p("Final scoped result: all five confirmed findings are closed.", "cover_subtitle")],
                   [p("Report date: 1 August 2026 / Asia-Jakarta", "cover_subtitle")]],
                  colWidths=[174 * mm], rowHeights=[None, None, 38 * mm, None, None])
    cover.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, -1), NAVY),
        ("BOX", (0, 0), (-1, -1), 0, NAVY),
        ("LEFTPADDING", (0, 0), (-1, -1), 14 * mm),
        ("RIGHTPADDING", (0, 0), (-1, -1), 14 * mm),
        ("TOPPADDING", (0, 0), (-1, 0), 18 * mm),
        ("BOTTOMPADDING", (0, -1), (-1, -1), 18 * mm),
    ]))
    story.extend([Spacer(1, 22 * mm), cover, Spacer(1, 16 * mm), verdict_card(), Spacer(1, 8 * mm)])
    story.append(p(
        "This report supersedes the open-finding status in the earlier audit report; it does not erase "
        "that historical evidence. The PASS verdict means no confirmed exploitable vulnerability remains "
        "in the retested loader, session lifecycle, and trust-only reward scope. It is not a claim that any "
        "software system can be proven free of all unknown vulnerabilities.",
        "small",
    ))
    story.append(PageBreak())

    story.extend([p("1. Executive result", "h1"), verdict_card(), Spacer(1, 6 * mm)])
    story.append(p(
        "The remediation closes every vulnerability confirmed by the 1 August 2026 end-to-end audit. "
        "Inactive scripts are now denied at bootstrap, initialization, activation, resume, payload serve, "
        "heartbeat, and secure proxy boundaries. Session activation is rate-limited and atomic. Replayable "
        "client HWID pins and client-reported Roblox account identifiers no longer authorize access. "
        "Trust-only reward checkpoints fail closed when required browser evidence is missing.",
    ))
    story.append(p("Security outcome", "h2"))
    outcome_rows = [
        [p("Metric", "table_bold"), p("Before remediation", "table_bold"), p("After retest", "table_bold")],
        [p("Confirmed findings", "table"), p("5 open", "table"), p("0 open / 5 closed", "table_bold")],
        [p("Highest confirmed severity", "table"), p("High", "table"), p("None open", "table_bold")],
        [p("Repeated start", "table"), p("Could repeat expensive work", "table"), p("Rejected; atomic one-shot", "table_bold")],
        [p("Disabled cached loader", "table"), p("Could still return 200", "table"), p("403 Script Disabled", "table_bold")],
        [p("Live session after disable", "table"), p("Heartbeat could remain active", "table"), p("403 Script Disabled", "table_bold")],
    ]
    story.append(report_table(outcome_rows, [42 * mm, 62 * mm, 62 * mm]))
    story.append(Spacer(1, 6 * mm))
    story.append(p(
        "No destructive database migration was required. The disposable E2E fixture used exact-ID cleanup, "
        "and the post-run verification returned zero fixture accounts and zero fixture projects.",
    ))
    story.append(PageBreak())

    story.append(p("2. Finding closure matrix", "h1"))
    finding_rows = [
        [p("ID", "table_bold"), p("Original finding", "table_bold"), p("Remediation", "table_bold"), p("Retest", "table_bold")],
        [p("V-01", "table_bold"), p("Inactive scripts could execute through cached bootstrap, deferred format-2, or resume paths.", "table"), p("Active-state gates now precede cache return, session creation/start/refresh, resume-token mint, payload delivery, heartbeat, and proxy relay.", "table"), p("PASS", "table_bold")],
        [p("V-02", "table_bold"), p("Roblox account-limit authorization trusted client-supplied session_info.uid.", "table"), p("Client UID was removed from authorization and trusted lifetime-registry writes. It remains telemetry only pending real server-side Roblox attestation.", "table"), p("PASS", "table_bold")],
        [p("V-03", "table_bold"), p("A client-readable body.h pin could be replayed as a portable HWID lock.", "table"), p("body.h is compatibility-only. Init, start, resume mint, resume, and payload serve require the live allowlisted executor fingerprint header.", "table"), p("PASS", "table_bold")],
        [p("V-04", "table_bold"), p("Repeated /auth/start calls amplified CPU work; the limiter was disabled by default.", "table"), p("Mandatory per-IP and per-session limits run before expensive work; session_start atomically claims only started=false rows; successful sessions reject subsequent starts.", "table"), p("PASS", "table_bold")],
        [p("V-05", "table_bold"), p("Trust-only reward completion could fail open when provenance or attestation evidence was absent.", "table"), p("Missing Sec-Fetch-Site and disabled, unavailable, or absent attestation now fail closed for trust-only providers. Verified providers retain their independent proof path.", "table"), p("PASS", "table_bold")],
    ]
    story.append(report_table(finding_rows, [13 * mm, 45 * mm, 88 * mm, 18 * mm]))
    story.append(Spacer(1, 7 * mm))
    story.append(p("Implementation boundaries", "h2"))
    story.append(p(
        "The change intentionally does not reinterpret rbx_account_limit as a device limit. That would "
        "silently change product semantics while still lacking an authenticated Roblox identity. The unsafe "
        "identity claim was removed from authorization instead. A future account-limit feature needs a "
        "server-verifiable Roblox proof before it can safely return to an enforcement path.",
    ))
    story.append(PageBreak())

    story.append(p("3. End-to-end retest evidence", "h1"))
    e2e_rows = [
        [p("Step", "table_bold"), p("Expected", "table_bold"), p("Observed", "table_bold")],
        [p("Provision disposable fixture", "table"), p("Active script and whitelist key", "table"), p("PASS", "table_bold")],
        [p("V9 auth init", "table"), p("200 with session material", "table"), p("200", "table_bold")],
        [p("V9 auth start", "table"), p("First activation succeeds", "table"), p("200", "table_bold")],
        [p("Repeat identical start", "table"), p("Rejected before repeat activation", "table"), p("401", "table_bold")],
        [p("Active heartbeat", "table"), p("Kick telemetry accepted", "table"), p("200; 3 records", "table_bold")],
        [p("Analytics readback", "table"), p("Server and client kick rows", "table"), p("2 grouped rows", "table_bold")],
        [p("Warm bootstrap cache", "table"), p("Active loader available", "table"), p("200", "table_bold")],
        [p("Disable through authenticated API", "table"), p("Status mutation succeeds", "table"), p("200", "table_bold")],
        [p("Cached bootstrap after disable", "table"), p("Blocked", "table"), p("403", "table_bold")],
        [p("Fresh init after disable", "table"), p("Script Disabled", "table"), p("403", "table_bold")],
        [p("Existing heartbeat after disable", "table"), p("Script Disabled", "table"), p("403", "table_bold")],
        [p("Fixture cleanup", "table"), p("No residue", "table"), p("0 accounts / 0 projects", "table_bold")],
    ]
    story.append(report_table(e2e_rows, [58 * mm, 68 * mm, 40 * mm]))
    story.append(Spacer(1, 7 * mm))
    story.append(p("Observed functional telemetry", "h2"))
    story.append(p(
        "The E2E run preserved the non-security analytics contract: the repeated server kick grouped to a "
        "count of 2 for Jailbreak, the client-origin kick grouped to a count of 1 for Phantom Forces, and "
        "the place thumbnail URL resolved. The security gates did not break authenticated analytics readback.",
    ))
    story.append(p(
        "Roblox MCP remained online on localhost port 16384 throughout the remediation and validation. "
        "The temporary Next.js development server was stopped after the test; the MCP bridge was not stopped.",
        "small",
    ))
    story.append(PageBreak())

    story.append(p("4. Automated validation", "h1"))
    validation_rows = [
        [p("Check", "table_bold"), p("Result", "table_bold"), p("Notes", "table_bold")],
        [p("Fresh TypeScript", "table"), p("PASS", "table_bold"), p("npx tsc --noEmit --incremental false", "table")],
        [p("Unit and regression tests", "table"), p("PASS", "table_bold"), p("65 / 65 tests", "table")],
        [p("New security invariants", "table"), p("PASS", "table_bold"), p("Cache ordering, active gates, one-shot start, live fingerprint, trust-only fail-closed", "table")],
        [p("Loader safety guard", "table"), p("PASS", "table_bold"), p("All checks passed", "table")],
        [p("ESLint", "table"), p("PASS", "table_bold"), p("0 errors; 308 pre-existing warnings outside this remediation", "table")],
        [p("Production build", "table"), p("PASS", "table_bold"), p("Completed with ephemeral BOT_API_SHARED_SECRET and TRUSTED_PROXY=cloudflare validation values", "table")],
        [p("Diff whitespace check", "table"), p("PASS", "table_bold"), p("git diff --check clean", "table")],
        [p("CodeRabbit CLI", "table"), p("UNAVAILABLE", "table_bold"), p("Not installed; manual security and code review performed", "table")],
    ]
    story.append(report_table(validation_rows, [47 * mm, 28 * mm, 91 * mm]))
    story.append(Spacer(1, 8 * mm))
    story.append(p("Performance impact", "h2"))
    story.append(p(
        "The remediation does not add script cryptography or re-obfuscation to heartbeat or proxy paths. "
        "It adds one script-state lookup through the existing Redis-backed script cache on heartbeat and "
        "proxy requests. V4 inactive requests now stop before auth-node inspection and bootstrap generation. "
        "Start replay attempts stop before envelope crypto after the session has already started, while "
        "mandatory per-IP and per-session buckets bound pre-success abuse.",
    ))
    story.append(p(
        "No new FPS, speed, or CPU benchmark is claimed in this remediation report. The earlier performance "
        "measurements remain in the historical E2E audit PDF; this report is limited to security closure and "
        "regression safety.",
        "small",
    ))
    story.append(PageBreak())

    story.append(p("5. Scope, limitations, and evidence index", "h1"))
    story.append(p("Retested scope", "h2"))
    scope_rows = [
        [p("Area", "table_bold"), p("Coverage", "table_bold")],
        [p("Loader bootstrap", "table"), p("V4 public loader, warm cache, inactive state", "table")],
        [p("V9 lifecycle", "table"), p("Init, start, heartbeat, script serve, resume token, resume, secure proxy", "table")],
        [p("Binding", "table"), p("Allowlisted live executor fingerprint; replayable client pin ignored", "table")],
        [p("Rewards", "table"), p("Trust-only origin and client-attestation fail-closed posture", "table")],
        [p("Build and regression", "table"), p("TypeScript, lint, tests, loader-safe, production build, disposable HTTP E2E", "table")],
    ]
    story.append(report_table(scope_rows, [47 * mm, 119 * mm]))
    story.append(Spacer(1, 7 * mm))
    story.append(p("Limitations", "h2"))
    story.append(p(
        "This was a targeted remediation and retest, not a mathematical proof or an unlimited-scope red-team "
        "engagement. Unknown vulnerabilities may still exist outside the tested code and deployment assumptions. "
        "The production deployment must set all strict secrets and TRUSTED_PROXY correctly. Executor fingerprint "
        "headers remain only as trustworthy as the executor and edge path that inject them.",
    ))
    story.append(p("Primary evidence", "h2"))
    evidence_rows = [
        [p("Artifact", "table_bold"), p("Location", "table_bold")],
        [p("Historical audit PDF", "table"), p("artifacts/e2e_audit/report/lua_aegis_loader_e2e_audit_2026-08-01.pdf", "table")],
        [p("Remediation PDF", "table"), p("artifacts/e2e_audit/report/lua_aegis_security_remediation_2026-08-01.pdf", "table")],
        [p("Regression tests", "table"), p("test/loader_security_invariants.test.ts and test/reward_provider_flow.test.ts", "table")],
        [p("HTTP E2E harness", "table"), p("scripts/__loader_e2e_selftest.ts", "table")],
        [p("Raw prior evidence", "table"), p("artifacts/e2e_audit/", "table")],
    ]
    story.append(report_table(evidence_rows, [48 * mm, 118 * mm]))
    story.append(Spacer(1, 8 * mm))
    story.append(p(
        "Final status: PASS. No confirmed exploitable vulnerability remains open in the retested scope as of "
        "1 August 2026.",
        "status",
    ))

    return story


def main() -> None:
    """Write the remediation PDF."""

    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    document = SimpleDocTemplate(
        str(OUTPUT),
        pagesize=A4,
        rightMargin=18 * mm,
        leftMargin=18 * mm,
        topMargin=20 * mm,
        bottomMargin=30 * mm,
        title="Lua Aegis Loader Security Remediation and End-to-End Retest",
        author="OpenAI Codex",
        subject="Post-remediation security validation",
        creator="Lua Aegis security remediation generator",
    )
    document.build(build_story(), onFirstPage=header_footer, onLaterPages=header_footer)
    timestamp = datetime.now(timezone.utc).isoformat(timespec="seconds")
    print(f"[ - PDF - ] wrote {OUTPUT} at {timestamp}")


if __name__ == "__main__":
    main()
