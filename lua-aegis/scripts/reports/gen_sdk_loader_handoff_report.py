"""Generate the SDK-to-loader key handoff remediation report."""

import os
import sys
from pathlib import Path

from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER, TA_LEFT
from reportlab.lib.pagesizes import LETTER
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import inch
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import KeepTogether, PageBreak, Paragraph, SimpleDocTemplate
from reportlab.platypus import Spacer, Table, TableStyle

__script_path = Path(__file__).resolve()
__package_root = __script_path.parents[2]
__font_dir = __script_path.parent / "fonts"
__default_output = (
    __package_root / "output" / "pdf"
    / "lua_aegis_sdk_loader_handoff_remediation_2026-08-02.pdf"
)

__title = "Lua Aegis SDK-to-Loader Key Handoff"
__report_date = "2 August 2026"
__linear_done_url = (
    "https://linear.app/brynz/issue/BRY-6/"
    "resolve-loader-script-keys-from-executor-shared-environments"
)
__linear_paused_url = (
    "https://linear.app/brynz/issue/BRY-82/"
    "publish-the-refreshed-obfuscated-loader-after-luraph-capacity-is"
)
__notion_url = "https://app.notion.com/p/3b07f2ecc81081b4a020f943ff4cc81f"

__ink = colors.HexColor("#111111")
__ink_2 = colors.HexColor("#3F3F46")
__ink_3 = colors.HexColor("#71717A")
__paper = colors.white
__wash = colors.HexColor("#F4F4F5")
__wash_2 = colors.HexColor("#E4E4E7")
__rule = colors.HexColor("#C7C7CC")
__good = colors.HexColor("#14532D")
__warn = colors.HexColor("#92400E")
__content_width = LETTER[0] - 1.5 * inch


def __register_fonts() -> dict[str, str]:
    """Register the report font family with safe built-in fallbacks."""

    files = {
        "body": ("Inter-Regular.ttf", "Inter"),
        "medium": ("Inter-Medium.ttf", "Inter-Medium"),
        "bold": ("Inter-SemiBold.ttf", "Inter-Semibold"),
        "italic": ("Inter-Italic.ttf", "Inter-Italic"),
    }
    fallback = {
        "body": "Helvetica",
        "medium": "Helvetica-Bold",
        "bold": "Helvetica-Bold",
        "italic": "Helvetica-Oblique",
    }
    resolved = {}
    for role, (file_name, font_name) in files.items():
        path = __font_dir / file_name
        if path.exists():
            pdfmetrics.registerFont(TTFont(font_name, str(path)))
            resolved[role] = font_name
        else:
            resolved[role] = fallback[role]

    return resolved


def __styles(fonts: dict[str, str]) -> dict[str, ParagraphStyle]:
    """Build the report typography system."""

    return {
        "eyebrow": ParagraphStyle(
            "eyebrow", fontName=fonts["medium"], fontSize=8.5, leading=11,
            textColor=__ink_3, spaceAfter=10,
        ),
        "title": ParagraphStyle(
            "title", fontName=fonts["bold"], fontSize=27, leading=31,
            textColor=__ink, spaceAfter=8,
        ),
        "subtitle": ParagraphStyle(
            "subtitle", fontName=fonts["body"], fontSize=12, leading=18,
            textColor=__ink_2, spaceAfter=18,
        ),
        "h1": ParagraphStyle(
            "h1", fontName=fonts["bold"], fontSize=16, leading=20,
            textColor=__ink, spaceBefore=4, spaceAfter=10,
        ),
        "h2": ParagraphStyle(
            "h2", fontName=fonts["bold"], fontSize=11.5, leading=15,
            textColor=__ink, spaceBefore=12, spaceAfter=5,
        ),
        "body": ParagraphStyle(
            "body", fontName=fonts["body"], fontSize=9.6, leading=14.4,
            textColor=__ink, alignment=TA_LEFT, spaceAfter=8,
        ),
        "lead": ParagraphStyle(
            "lead", fontName=fonts["body"], fontSize=10.7, leading=16.2,
            textColor=__ink_2, spaceAfter=10,
        ),
        "bullet": ParagraphStyle(
            "bullet", fontName=fonts["body"], fontSize=9.4, leading=14,
            textColor=__ink, leftIndent=16, bulletIndent=3, spaceAfter=5,
        ),
        "cell": ParagraphStyle(
            "cell", fontName=fonts["body"], fontSize=8.2, leading=11.5,
            textColor=__ink,
        ),
        "cell_head": ParagraphStyle(
            "cell_head", fontName=fonts["bold"], fontSize=8.1, leading=11,
            textColor=__ink,
        ),
        "metric_value": ParagraphStyle(
            "metric_value", fontName=fonts["bold"], fontSize=18, leading=21,
            textColor=__ink, alignment=TA_CENTER,
        ),
        "metric_label": ParagraphStyle(
            "metric_label", fontName=fonts["medium"], fontSize=7.7, leading=10,
            textColor=__ink_2, alignment=TA_CENTER,
        ),
        "status_good": ParagraphStyle(
            "status_good", fontName=fonts["bold"], fontSize=9.2, leading=12,
            textColor=__good,
        ),
        "status_warn": ParagraphStyle(
            "status_warn", fontName=fonts["bold"], fontSize=9.2, leading=12,
            textColor=__warn,
        ),
        "small": ParagraphStyle(
            "small", fontName=fonts["body"], fontSize=7.7, leading=10.8,
            textColor=__ink_3,
        ),
        "link": ParagraphStyle(
            "link", fontName=fonts["body"], fontSize=8.2, leading=12,
            textColor=__ink_2,
        ),
    }


def __paragraph(value: str, style: ParagraphStyle) -> Paragraph:
    """Create a paragraph from report-owned, preformatted markup."""

    return Paragraph(value, style)


def __table(
    rows: list[list[object]],
    widths: list[float],
    *,
    header: bool = True,
    row_backgrounds: bool = True,
) -> Table:
    """Build a compact report table with repeatable geometry."""

    table = Table(rows, colWidths=widths, repeatRows=1 if header else 0, hAlign="LEFT")
    rules = [
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LEFTPADDING", (0, 0), (-1, -1), 7),
        ("RIGHTPADDING", (0, 0), (-1, -1), 7),
        ("TOPPADDING", (0, 0), (-1, -1), 6),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
        ("LINEBELOW", (0, 0), (-1, -1), 0.35, __rule),
    ]
    if header:
        rules.extend([
            ("BACKGROUND", (0, 0), (-1, 0), __wash_2),
            ("LINEBELOW", (0, 0), (-1, 0), 0.8, __ink),
        ])
    if row_backgrounds:
        start = 2 if header else 1
        for row_index in range(start, len(rows), 2):
            rules.append(("BACKGROUND", (0, row_index), (-1, row_index), __wash))
    table.setStyle(TableStyle(rules))

    return table


def __metric_table(styles: dict[str, ParagraphStyle]) -> Table:
    """Build the title-page acceptance metrics."""

    columns = [
        ("84/84", "FULL TESTS"),
        ("9/9", "FOCUSED TESTS"),
        ("4/4", "EXECUTOR PATHS"),
    ]
    values = [__paragraph(value, styles["metric_value"]) for value, _ in columns]
    labels = [__paragraph(label, styles["metric_label"]) for _, label in columns]
    table = Table([values, labels], colWidths=[__content_width / 3] * 3)
    table.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, -1), __wash),
        ("BOX", (0, 0), (-1, -1), 0.6, __rule),
        ("INNERGRID", (0, 0), (-1, -1), 0.35, __rule),
        ("TOPPADDING", (0, 0), (-1, 0), 12),
        ("BOTTOMPADDING", (0, 0), (-1, 0), 2),
        ("TOPPADDING", (0, 1), (-1, 1), 2),
        ("BOTTOMPADDING", (0, 1), (-1, 1), 11),
    ]))

    return table


def __status_box(
    title: str,
    body: str,
    styles: dict[str, ParagraphStyle],
    *,
    paused: bool = False,
) -> Table:
    """Build a restrained completion or pause callout."""

    title_style = styles["status_warn"] if paused else styles["status_good"]
    table = Table(
        [[__paragraph(title, title_style)], [__paragraph(body, styles["body"]) ]],
        colWidths=[__content_width],
    )
    table.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, -1), __wash),
        ("BOX", (0, 0), (-1, -1), 0.7, __rule),
        ("LEFTPADDING", (0, 0), (-1, -1), 12),
        ("RIGHTPADDING", (0, 0), (-1, -1), 12),
        ("TOPPADDING", (0, 0), (-1, 0), 10),
        ("BOTTOMPADDING", (0, 0), (-1, 0), 3),
        ("TOPPADDING", (0, 1), (-1, 1), 1),
        ("BOTTOMPADDING", (0, 1), (-1, 1), 9),
    ]))

    return table


def __heading(number: str, title: str, styles: dict[str, ParagraphStyle]) -> list[object]:
    """Build a numbered section heading and rule."""

    rule = Table([[""]], colWidths=[__content_width], rowHeights=[1])
    rule.setStyle(TableStyle([("BACKGROUND", (0, 0), (-1, -1), __ink)]))

    return [
        __paragraph(f"{number}. {title}", styles["h1"]),
        rule,
        Spacer(1, 10),
    ]


def __bullet(value: str, styles: dict[str, ParagraphStyle]) -> Paragraph:
    """Build one bullet paragraph."""

    return Paragraph(value, styles["bullet"], bulletText="-")


def __link(label: str, url: str, styles: dict[str, ParagraphStyle]) -> Paragraph:
    """Build a clickable report link from a constant URL."""

    return Paragraph(f'<link href="{url}" color="#111111"><u>{label}</u></link>', styles["link"])


def __draw_page(canvas, document) -> None:
    """Draw report metadata, header, and page footer."""

    canvas.saveState()
    canvas.setTitle(__title)
    canvas.setAuthor("Lua Aegis Engineering")
    canvas.setSubject("SDK-to-loader key handoff remediation and acceptance evidence")
    page = canvas.getPageNumber()
    width, height = LETTER
    if page > 1:
        canvas.setFont("Helvetica-Bold", 7.5)
        canvas.setFillColor(__ink_3)
        canvas.drawString(0.75 * inch, height - 0.52 * inch, "LUA AEGIS / REMEDIATION REPORT")
        canvas.setStrokeColor(__rule)
        canvas.line(0.75 * inch, height - 0.60 * inch, width - 0.75 * inch, height - 0.60 * inch)
    canvas.setStrokeColor(__rule)
    canvas.line(0.75 * inch, 0.52 * inch, width - 0.75 * inch, 0.52 * inch)
    canvas.setFont("Helvetica", 7.4)
    canvas.setFillColor(__ink_3)
    canvas.drawString(0.75 * inch, 0.35 * inch, "Internal engineering evidence / sanitized")
    canvas.drawRightString(width - 0.75 * inch, 0.35 * inch, f"Page {page}")
    canvas.restoreState()


def __story(styles: dict[str, ParagraphStyle]) -> list[object]:
    """Build the four-page report story."""

    story: list[object] = [
        Spacer(1, 36),
        __paragraph("LUA AEGIS / ENGINEERING ASSURANCE", styles["eyebrow"]),
        __paragraph("SDK-to-Loader<br/>Key Handoff", styles["title"]),
        __paragraph(
            "Remediation, real-executor acceptance, release-blocker separation, "
            "and Linear governance record.",
            styles["subtitle"],
        ),
        Spacer(1, 10),
        __status_box(
            "SOURCE REMEDIATION: COMPLETED",
            "SDK, bootstrap, loader, safety guard, and acceptance coverage are complete. "
            "Linear issue BRY-6 is in Done.",
            styles,
        ),
        Spacer(1, 10),
        __status_box(
            "PROTECTED ARTIFACT: PAUSED",
            "Luraph rejected regeneration because the account lacks obfuscation capacity. "
            "No live or pending artifact was replaced. Linear issue BRY-82 remains Todo.",
            styles,
            paused=True,
        ),
        Spacer(1, 22),
        __metric_table(styles),
        Spacer(1, 26),
        __table([
            [__paragraph("Report date", styles["cell_head"]), __paragraph(__report_date, styles["cell"])],
            [__paragraph("Engineering status", styles["cell_head"]), __paragraph("Completed", styles["cell"])],
            [__paragraph("Release status", styles["cell_head"]), __paragraph("Paused - external capacity blocker", styles["cell"])],
            [__paragraph("Decision", styles["cell_head"]), __paragraph("Keep source fix complete; do not promote an unbuilt artifact", styles["cell"])],
        ], [125, __content_width - 125], header=False, row_backgrounds=False),
        PageBreak(),
    ]

    story.extend(__heading("1", "Executive decision", styles))
    story.extend([
        __paragraph(
            "The loader-key incident is resolved at source and accepted across automated and real "
            "executor paths. The correct decision is to close the engineering remediation while "
            "keeping artifact generation in a separate paused release issue. This preserves an "
            "accurate operational ledger: completed code is not held open, and an ungenerated "
            "protected artifact is not reported as shipped.",
            styles["lead"],
        ),
        __paragraph("Root cause", styles["h2"]),
        __paragraph(
            "The customer key could be visible in one executor environment and disappear across the "
            "next loadstring boundary. The SDK also required caller-managed global state instead of "
            "retaining the successful check_key result. The bootstrap added more boundaries on warm "
            "cache and fresh fetch paths, so a valid key could be present and still reach the loader "
            "as nil.",
            styles["body"],
        ),
        __paragraph("Resolved data path", styles["h2"]),
        __table([
            [
                __paragraph("1 / AUTH", styles["cell_head"]),
                __paragraph("2 / RETAIN", styles["cell_head"]),
                __paragraph("3 / FORWARD", styles["cell_head"]),
                __paragraph("4 / CONSUME", styles["cell_head"]),
            ],
            [
                __paragraph("check_key returns KEY_VALID", styles["cell"]),
                __paragraph("Newest key is bound to the checked script", styles["cell"]),
                __paragraph("SDK and bootstrap pass one private vararg", styles["cell"]),
                __paragraph("Loader validates, clears, and authenticates once", styles["cell"]),
            ],
        ], [__content_width / 4] * 4),
        Spacer(1, 12),
        __paragraph("Security invariants", styles["h2"]),
        __bullet("Only the newest successful key check may retain state.", styles),
        __bullet("Retained state is script-bound and cleared before any load can yield.", styles),
        __bullet("Malformed keys fail before credential-bearing authentication requests.", styles),
        __bullet("A private argument wins; legacy environments are compatibility-only fallbacks.", styles),
        __bullet("All reachable legacy key locations are cleared through protected calls.", styles),
        __bullet("Concurrent load_script calls are rejected by a single-flight guard.", styles),
        __paragraph("Scope boundary", styles["h2"]),
        __paragraph(
            "The diagnostic fixture at .luau/issues/loader.cust.luau was not modified. The fix is "
            "limited to the SDK, bootstrap, loader template, safety guard, and tests.",
            styles["body"],
        ),
        PageBreak(),
    ])

    story.extend(__heading("2", "Implementation and acceptance evidence", styles))
    change_rows = [[
        __paragraph("Area", styles["cell_head"]),
        __paragraph("Change", styles["cell_head"]),
        __paragraph("Result", styles["cell_head"]),
    ]]
    for area, change, result in [
        (
            "SDK library",
            "Retain the latest validated, script-bound key; consume once; clear stale state; enforce single flight.",
            "No caller-managed global is required for the private handoff.",
        ),
        (
            "Bootstrap",
            "Capture one private key and forward it through wrapper, cache-hit, fresh-fetch, and development paths.",
            "Every loadstring boundary receives the same private value.",
        ),
        (
            "Loader template",
            "Prefer the private entry key, preserve legacy probes, clear all environments, and validate shape.",
            "Deterministic resolution with fail-closed validation.",
        ),
        (
            "Safety guard",
            "Assert private priority, shared-environment cleanup, and alphanumeric key shape.",
            "Future drift fails the loader-safe gate.",
        ),
        (
            "Regression harness",
            "Cover source invariants, Luau runtime races, cache boundaries, and four real executor paths.",
            "Acceptance is reproducible without storing raw keys.",
        ),
    ]:
        change_rows.append([
            __paragraph(area, styles["cell"]),
            __paragraph(change, styles["cell"]),
            __paragraph(result, styles["cell"]),
        ])
    story.extend([
        __table(change_rows, [95, 245, __content_width - 340]),
        Spacer(1, 14),
        __paragraph("Automated gates", styles["h2"]),
    ])
    gate_rows = [[
        __paragraph("Gate", styles["cell_head"]),
        __paragraph("Evidence", styles["cell_head"]),
        __paragraph("Status", styles["cell_head"]),
    ]]
    for gate, evidence in [
        ("Full test suite", "84 of 84 tests passed"),
        ("Focused handoff suite", "9 of 9 tests passed"),
        ("TypeScript", "Type-check passed"),
        ("Loader safety", "Strict loader-safe guard passed"),
        ("Luau compile", "SDK and loader compile checks passed"),
        ("Static quality", "Targeted ESLint and diff checks passed"),
        ("Secret hygiene", "No fixture key literal included in the report or Linear"),
    ]:
        gate_rows.append([
            __paragraph(gate, styles["cell"]),
            __paragraph(evidence, styles["cell"]),
            __paragraph("PASS", styles["status_good"]),
        ])
    story.extend([
        __table(gate_rows, [135, __content_width - 210, 75]),
        Spacer(1, 14),
        __paragraph("Real executor MCP matrix", styles["h2"]),
    ])
    executor_rows = [[
        __paragraph("Path", styles["cell_head"]),
        __paragraph("Loader", styles["cell_head"]),
        __paragraph("Key cleared", styles["cell_head"]),
        __paragraph("Payload", styles["cell_head"]),
    ]]
    for path in ["Cold SDK customer", "Warm SDK customer", "Direct bare global", "Direct getgenv"]:
        executor_rows.append([
            __paragraph(path, styles["cell"]),
            __paragraph("PASS", styles["status_good"]),
            __paragraph("PASS", styles["status_good"]),
            __paragraph("PASS", styles["status_good"]),
        ])
    story.extend([
        __table(executor_rows, [__content_width - 270, 90, 90, 90]),
        __paragraph(
            "The payload marker was sanitized as hello_world. No raw customer key, disposable fixture "
            "key, token, or credential is included in this report.",
            styles["small"],
        ),
        PageBreak(),
    ])

    story.extend(__heading("3", "Release blocker and operational ledger", styles))
    story.extend([
        __status_box(
            "BRY-82 / TODO / PAUSED",
            "The obfuscator reported insufficient Luraph capacity on repeated build attempts. "
            "The pipeline stopped safely and left the live and pending artifacts unchanged.",
            styles,
            paused=True,
        ),
        __paragraph("Resume plan", styles["h2"]),
        __bullet("Restore sufficient Luraph tokens or an active obfuscation plan.", styles),
        __bullet("Run npm run build-loader and require a complete pending artifact.", styles),
        __bullet("Re-run strict safety, checksum, and compile checks.", styles),
        __bullet("Repeat cold and warm real-executor acceptance against the regenerated artifact.", styles),
        __bullet("Promote only through the approved release path after all gates pass.", styles),
        __paragraph("Linear governance added to AGENTS.md", styles["h2"]),
        __paragraph(
            "Linear is now mandatory for non-trivial work. Agents must read or create an issue before "
            "implementation, keep status and Summary synchronized, record evidence and blockers after "
            "material checkpoints, split completed engineering from blocked release work, and update "
            "Linear before reporting completion elsewhere.",
            styles["body"],
        ),
        __table([
            [__paragraph("Semantic state", styles["cell_head"]), __paragraph("Workspace mapping", styles["cell_head"]), __paragraph("Required meaning", styles["cell_head"])],
            [__paragraph("To Do", styles["cell"]), __paragraph("Todo", styles["cell"]), __paragraph("Accepted, not started", styles["cell"])],
            [__paragraph("Active", styles["cell"]), __paragraph("In Progress", styles["cell"]), __paragraph("Implementation or verification is running", styles["cell"])],
            [__paragraph("Review", styles["cell"]), __paragraph("In Review", styles["cell"]), __paragraph("Acceptance is pending", styles["cell"])],
            [__paragraph("Completed", styles["cell"]), __paragraph("Done", styles["cell"]), __paragraph("Scope and required gates passed", styles["cell"])],
            [__paragraph("Paused", styles["cell"]), __paragraph("Non-completed state plus PAUSED Summary", styles["cell"]), __paragraph("Blocker, owner, resume condition, and next action are explicit", styles["cell"])],
        ], [90, 145, __content_width - 235]),
        Spacer(1, 14),
        __paragraph("Traceability", styles["h2"]),
        KeepTogether([
            __link("BRY-6 - completed source remediation", __linear_done_url, styles),
            Spacer(1, 4),
            __link("BRY-82 - paused protected-artifact release", __linear_paused_url, styles),
            Spacer(1, 4),
            __link("Notion - investigation, implementation, and acceptance record", __notion_url, styles),
        ]),
        Spacer(1, 16),
        __status_box(
            "FINAL VERDICT",
            "The SDK-to-loader remediation is complete and accepted. Release promotion remains "
            "correctly paused until Luraph capacity is restored and BRY-82 passes every release gate.",
            styles,
        ),
    ])

    return story


def generate_report(output_path: Path) -> None:
    """Render the remediation report to the requested PDF path."""

    if output_path.suffix.lower() != ".pdf":
        raise ValueError("report output must use the .pdf extension")
    output_path.parent.mkdir(parents=True, exist_ok=True)

    fonts = __register_fonts()
    styles = __styles(fonts)
    document = SimpleDocTemplate(
        str(output_path),
        pagesize=LETTER,
        rightMargin=0.75 * inch,
        leftMargin=0.75 * inch,
        topMargin=0.78 * inch,
        bottomMargin=0.72 * inch,
        title=__title,
        author="Lua Aegis Engineering",
        subject="SDK-to-loader key handoff remediation and acceptance evidence",
    )
    document.build(__story(styles), onFirstPage=__draw_page, onLaterPages=__draw_page)
    os.chmod(output_path, 0o644)


def main() -> None:
    """Resolve the output path and generate the report."""

    output_path = Path(sys.argv[1]).expanduser().resolve() if len(sys.argv) > 1 else __default_output
    generate_report(output_path)
    print(output_path)


if __name__ == "__main__":
    main()
