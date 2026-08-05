#!/usr/bin/env python3

from pathlib import Path

from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER, TA_LEFT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfbase import pdfmetrics
from reportlab.platypus import (
    BaseDocTemplate,
    Frame,
    HRFlowable,
    PageBreak,
    PageTemplate,
    Paragraph,
    Spacer,
    Table,
    TableStyle,
)


ROOT = Path(__file__).resolve().parents[2]
OUTPUT = ROOT / "reports" / "lua_aegis_referral_affiliate_implementation_report.pdf"

INK = colors.HexColor("#17211c")
MUTED = colors.HexColor("#5f6d65")
GREEN = colors.HexColor("#15966d")
PALE_GREEN = colors.HexColor("#eaf7f1")
AMBER = colors.HexColor("#b76a0a")
PALE_AMBER = colors.HexColor("#fff4df")
RED = colors.HexColor("#b84242")
PALE_RED = colors.HexColor("#fff0f0")
SLATE = colors.HexColor("#edf1ee")
WHITE = colors.white


def register_fonts() -> tuple[str, str]:
    regular = "/System/Library/Fonts/SFNS.ttf"
    bold = "/System/Library/Fonts/SFNS.ttf"
    if Path(regular).exists():
        pdfmetrics.registerFont(TTFont("ReportSans", regular))
        return "ReportSans", "ReportSans"
    return "Helvetica", "Helvetica-Bold"


FONT, FONT_BOLD = register_fonts()
STYLES = getSampleStyleSheet()

TITLE = ParagraphStyle(
    "ReportTitle",
    parent=STYLES["Title"],
    fontName=FONT_BOLD,
    fontSize=27,
    leading=31,
    textColor=INK,
    alignment=TA_LEFT,
    spaceAfter=10,
)
SUBTITLE = ParagraphStyle(
    "ReportSubtitle",
    parent=STYLES["BodyText"],
    fontName=FONT,
    fontSize=11,
    leading=17,
    textColor=MUTED,
    spaceAfter=12,
)
H1 = ParagraphStyle(
    "ReportH1",
    parent=STYLES["Heading1"],
    fontName=FONT_BOLD,
    fontSize=18,
    leading=22,
    textColor=INK,
    spaceBefore=4,
    spaceAfter=10,
)
H2 = ParagraphStyle(
    "ReportH2",
    parent=STYLES["Heading2"],
    fontName=FONT_BOLD,
    fontSize=12,
    leading=16,
    textColor=INK,
    spaceBefore=8,
    spaceAfter=5,
)
BODY = ParagraphStyle(
    "ReportBody",
    parent=STYLES["BodyText"],
    fontName=FONT,
    fontSize=9.2,
    leading=14.2,
    textColor=INK,
    spaceAfter=7,
)
SMALL = ParagraphStyle(
    "ReportSmall",
    parent=BODY,
    fontSize=7.7,
    leading=11,
    textColor=MUTED,
    spaceAfter=0,
)
TABLE_HEAD = ParagraphStyle(
    "ReportTableHead",
    parent=SMALL,
    fontName=FONT_BOLD,
    textColor=WHITE,
)
TABLE_BODY = ParagraphStyle(
    "ReportTableBody",
    parent=SMALL,
    textColor=INK,
)
CALLOUT = ParagraphStyle(
    "ReportCallout",
    parent=BODY,
    fontSize=10,
    leading=15,
    textColor=INK,
    leftIndent=8,
    rightIndent=8,
    spaceAfter=0,
)


def p(text: str, style: ParagraphStyle = BODY) -> Paragraph:
    return Paragraph(text, style)


def table(headers: list[str], rows: list[list[str]], widths: list[float]) -> Table:
    data = [[p(value, TABLE_HEAD) for value in headers]]
    data.extend([[p(value, TABLE_BODY) for value in row] for row in rows])
    result = Table(data, colWidths=widths, repeatRows=1, hAlign="LEFT")
    result.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, 0), INK),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("GRID", (0, 0), (-1, -1), 0.35, colors.HexColor("#cad3ce")),
        ("ROWBACKGROUNDS", (0, 1), (-1, -1), [WHITE, colors.HexColor("#f7f9f8")]),
        ("LEFTPADDING", (0, 0), (-1, -1), 6),
        ("RIGHTPADDING", (0, 0), (-1, -1), 6),
        ("TOPPADDING", (0, 0), (-1, -1), 5),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
    ]))
    return result


def callout(label: str, text: str, background: colors.Color, border: colors.Color) -> Table:
    content = p(f"<b>{label}</b><br/>{text}", CALLOUT)
    result = Table([[content]], colWidths=[168 * mm])
    result.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, -1), background),
        ("BOX", (0, 0), (-1, -1), 0.8, border),
        ("LEFTPADDING", (0, 0), (-1, -1), 8),
        ("RIGHTPADDING", (0, 0), (-1, -1), 8),
        ("TOPPADDING", (0, 0), (-1, -1), 8),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 8),
    ]))
    return result


def header_footer(canvas, document) -> None:
    canvas.saveState()
    width, height = A4
    canvas.setStrokeColor(colors.HexColor("#dce3df"))
    canvas.setLineWidth(0.5)
    canvas.line(21 * mm, height - 17 * mm, width - 21 * mm, height - 17 * mm)
    canvas.setFont(FONT, 7.5)
    canvas.setFillColor(MUTED)
    canvas.drawString(21 * mm, height - 13 * mm, "Lua Aegis referral and affiliate implementation")
    canvas.drawRightString(width - 21 * mm, 11 * mm, f"Page {document.page}")
    canvas.restoreState()


def build_story() -> list:
    story: list = []
    story.extend([
        Spacer(1, 13 * mm),
        p("ENGINEERING HANDOFF", ParagraphStyle("Eyebrow", parent=SMALL, fontName=FONT_BOLD, textColor=GREEN, tracking=1.4)),
        Spacer(1, 3 * mm),
        p("Referral and verified affiliate program", TITLE),
        p("Implementation report for Lua Aegis", SUBTITLE),
        HRFlowable(width="100%", thickness=1.2, color=GREEN, spaceBefore=4, spaceAfter=15),
        callout(
            "Current release status: deployed and production-verified",
            "Migrations 133 through 136 are live in the Lua Aegis Supabase project. The referral dashboard, operator queue, payment attribution, atomic refund handling, absolute three-payment commission cap, and payout safeguards are deployed. Production browser and API checks passed. No real capture, refund, subscription, or payout was initiated during QA; those actions move money and remain a controlled PayPal validation step.",
            PALE_GREEN,
            GREEN,
        ),
        Spacer(1, 8 * mm),
        p("Scope decision", H2),
        p("The public <b>/affiliate</b> landing page was removed after the scope changed. It now returns the standard 404 page, and the marketing navigation has no affiliate link. The account dashboard at <b>/settings/referral</b> and the operator page at <b>/sync/affiliate</b> remain part of this release."),
        p("Prepared 1 August 2026, Asia/Jakarta. Linear tracking: BRY-8."),
        Spacer(1, 14 * mm),
        table(
            ["Evidence", "Result"],
            [
                ["Unit and source-contract tests", "76 passed, 0 failed"],
                ["PostgreSQL-compatible DB self-test", "Migrations applied twice; standard, cash, refund, payout, fraud quarantine, cooldown, RLS, and ledger transactions passed"],
                ["TypeScript", "Clean type-check"],
                ["Supabase production", "7 tables, 12 columns, 11 functions, RLS, grants, trigger, and 5 FK indexes verified"],
                ["Production build", "200 routes built from a clean production-base worktree"],
                ["Production runtime", "Health 200; PM2 online with no post-deploy crash loop"],
                ["Browser-use QA", "Live dashboard at 375, 768, 1024, and 1440 px; no horizontal overflow or loading skeletons"],
            ],
            [64 * mm, 104 * mm],
        ),
        PageBreak(),
        p("Program contract", H1),
        p("The economics live in <b>lib/referral/config.ts</b>. Controllers, database calls, UI fallback copy, and tests read the same values."),
        table(
            ["Rule", "Value", "When it applies"],
            [
                ["New developer bonus", "20 obfuscations", "Granted once when signup attribution succeeds"],
                ["First purchase discount", "20%", "Reserved atomically at checkout"],
                ["Standard reward", "$1 credit + 10 obfuscations", "First completed plan payment"],
                ["Affiliate eligibility", "5 cleared customers", "Each remains paid and refund-free for 30 days"],
                ["Cash commission", "10%", "Captured amount on the first three successful payments"],
                ["Maturation", "30 days", "Cash remains unavailable for payout during the hold"],
                ["Minimum payout", "$20 USD", "Manual PayPal payout request"],
                ["Reapplication", "30 days", "After rejection; suspension requires operator review"],
            ],
            [50 * mm, 39 * mm, 79 * mm],
        ),
        Spacer(1, 7 * mm),
        p("Attribution and reward flow", H2),
        table(
            ["Step", "System behavior"],
            [
                ["1. Signup", "The referral code is resolved once. Same-account and same-Discord referrals are rejected. The event stores a hashed IP prefix and snapshots standard or cash mode."],
                ["2. Checkout", "The first discount and available store credit are reserved in one database operation. A cancelled checkout restores the exact reservation once."],
                ["3. Capture", "The server compares the PayPal amount and currency with the stored intent, records hashed payer identity data, grants plan time, then processes the referral."],
                ["4. Commission", "Standard mode pays credit once. Cash mode creates at most one commission per payment and at most three per referred customer."],
                ["5. Refund", "The reversal runs before the payment transition. A transient failure returns HTTP 500 so PayPal can retry without duplicating plan or wallet changes."],
                ["6. Payout", "The RPC locks the affiliate and wallet, subtracts unmatured cash, enforces one pending payout, and reserves only available matured balance."],
            ],
            [36 * mm, 132 * mm],
        ),
        PageBreak(),
        p("Database and API", H1),
        p("Migration <b>133_affiliate_program.sql</b> adds payment identity hashes, referral audit fields, and the affiliate economy tables. Migration <b>134_affiliate_fk_indexes.sql</b> adds five foreign-key indexes. Migration <b>135_atomic_payment_refund.sql</b> moves the payment status change, plan-time revocation, and store-credit restoration into one retry-safe RPC. Migration <b>136_affiliate_absolute_payment_limit.sql</b> keeps the three-payment cash cap absolute after a refund."),
        p("All four migrations are live. Production verification found 7 required tables, 12 required columns, all 11 functions, RLS on every affiliate table, no direct anon or authenticated table grants, the append-only trigger, and all 5 foreign-key indexes. The Supabase security advisor reported no affiliate warning or error."),
        p("A PostgreSQL-compatible PGlite fixture applied migrations 133, 135, and 136 twice, then executed the real RPCs. The run covered reward replay, milestone awards and reacquisition, negative credit adjustments, affiliate application cooldown and reinstatement, payer reuse, IP clustering, payment velocity, refund-rate and missing-payer quarantine, three-payment enforcement after reversal, refunds before and after maturation and after payout, payout constraints, RLS privileges, and the append-only ledger trigger."),
        table(
            ["Interface", "Auth and behavior"],
            [
                ["GET /api/v3/referrals", "Cookie session; account-scoped overview, eligibility, status, and balances; private no-store"],
                ["POST /api/v3/referrals/affiliate/apply", "Cookie session, CSRF, body limit, rate limit, eligibility checked again inside the RPC"],
                ["GET /api/v3/referrals/affiliate/ledger", "Cookie session; account ID comes only from the verified token"],
                ["POST /api/v3/referrals/affiliate/payouts", "Cookie session, CSRF, validated amount and email; email encrypted and hashed before storage"],
                ["GET/PATCH /api/v3/sync/affiliate", "Exact operator Discord ID; private no-store; review, suspension, quarantine release, and payout settlement"],
                ["POST /api/v3/billing/checkout/cancel", "Cookie session and CSRF; only a pending payment owned by that account can be cancelled"],
            ],
            [57 * mm, 111 * mm],
        ),
        Spacer(1, 7 * mm),
        callout(
            "Backup evidence",
            "Before the final database change, the VPS created /srv/lua-aegis/backups/snapshot_2026-08-01T08-42-02. It contains 5,337 rows across 19 tables with zero failed tables, including payments and every affiliate economy table. Earlier snapshots, the source archive, and the prior .next build remain available for rollback.",
            PALE_GREEN,
            GREEN,
        ),
        PageBreak(),
        p("Abuse controls", H1),
        p("The program pays only after captured plan payments. Free product activity cannot qualify a referral."),
        table(
            ["Control", "Implementation"],
            [
                ["Self referral", "Blocks the same account, Discord identity, prior payer ID, prior payer email, and a payout email matching a referred payer"],
                ["Duplicate money events", "Unique provider transaction IDs, one commission per payment, idempotency keys on ledger entries"],
                ["Payment limit", "The database caps cash commission at the first three payment positions; a refund never reopens a later slot"],
                ["Payer reuse", "A payer identity used by multiple referred accounts quarantines commission"],
                ["IP clustering", "The fourth referred signup from one hashed IP prefix within 24 hours is quarantined"],
                ["Velocity", "The tenth affiliate payment within one hour is quarantined"],
                ["Refund rate", "20% or more after at least five payments triggers quarantine"],
                ["Missing payer identity", "Cash commission is quarantined when PayPal provides insufficient payer data"],
                ["Suspension", "New cash commission is quarantined and payout access is locked until operator reinstatement"],
            ],
            [48 * mm, 120 * mm],
        ),
        Spacer(1, 7 * mm),
        p("Sensitive data", H2),
        p("PayPal payer IDs, payer emails, and IP prefixes are never stored in raw form. The code uses an HMAC with the existing server secret. Payout email is encrypted with the existing secret cipher, stored with a separate hash and masked value, and decrypted only for the operator queue. Public DTOs omit encrypted values, hashes, and internal review notes."),
        p("All affiliate tables have RLS enabled. Public, anonymous, and authenticated database roles receive no direct table access or RPC execution. The service role is the only application database principal with access."),
        PageBreak(),
        p("Review findings fixed during QA", H1),
        table(
            ["Finding", "Fix"],
            [
                ["Dashboard showed 0% and zero rewards when the overview API failed", "The page now uses shared configuration for benefit copy, disables link copy, and displays an honest service error"],
                ["First qualified referral without a milestone wrote NULL credit", "The RPC now normalizes a missing milestone match to zero before updating NOT NULL audit columns"],
                ["Refund side effects were split across separate writes", "Migration 135 atomically marks the payment refunded, revokes plan time, and restores spent store credit; retry returns already=true"],
                ["A reversed commission reopened a later payment slot", "Migration 136 counts all prior commission records, so the fourth payment and every later payment always return payment_limit"],
                ["Webhook handler swallowed all processing errors with HTTP 200", "Transient handler errors now return HTTP 500; idempotent payment and ledger boundaries make retries safe"],
                ["A missing payer ID could bypass same-email self-payer checks", "The hard block now runs when either the payer ID hash or payer email hash exists"],
                ["Same-Discord self referral was enforced only by the signup controller", "The attribution RPC now repeats the identity check at the database boundary"],
                ["Application URLs accepted any URL scheme", "Only HTTP and HTTPS source URLs pass validation"],
                ["Cash ledger append-only behavior was conventional, not enforced", "A database trigger rejects UPDATE and DELETE"],
                ["Backup script omitted payment and affiliate economy tables", "The table list now covers payments, referral events, and all seven affiliate tables"],
                ["Internal operator review notes were present in the account DTO", "The public referral response no longer includes review_reason"],
                ["Production HTML mixed an old runtime deployment ID with the new build ID", "PM2 now receives NEXT_DEPLOYMENT_ID from the built artifact; the page hydrates normally and external HTML exposes one ID"],
            ],
            [60 * mm, 108 * mm],
        ),
        Spacer(1, 7 * mm),
        p("Manual security review", H2),
        p("The review checked session verification, CSRF, operator authorization, direct object access, SQL and RPC boundaries, PII handling, webhook replay behavior, payout races, and client rendering. No unresolved high-confidence vulnerability was found in the changed affiliate code. CodeRabbit was not installed in this workspace, so the code review was completed manually and backed by source-contract tests."),
        PageBreak(),
        p("Browser-use QA", H1),
        p("QA used the installed browser-use direct CLI against production with a short-lived operator session. The browser session supplied state, interactions, JavaScript checks, and CDP viewport emulation. The session was closed after validation so its temporary cookie was removed."),
        table(
            ["Check", "Observed result"],
            [
                ["/affiliate", "404 with no affiliate link in the public marketing navigation"],
                ["Unauthenticated affiliate APIs", "401 for overview, ledger, operator queue, apply, payout, and cancel routes"],
                ["Authenticated overview and ledger", "200 with canonical envelopes, exact shared-program values, account scope, and private no-store behavior"],
                ["Operator queue", "200 for the exact operator account; the page rendered empty review, quarantine, and payout states"],
                ["CSRF", "Operator PATCH and payout POST without x-csrf-token returned 403"],
                ["Payout validation", "$0.01 request with a valid CSRF token returned 422 before any database call"],
                ["Responsive layout", "375, 768, 1024, and 1440 px matched viewport width; referral controls remained present; loading skeleton count was zero"],
                ["Keyboard", "Natural Tab order reached the labeled invite-link input with :focus-visible active"],
                ["PayPal webhook", "A fabricated webhook payload returned 400 INVALID_SIGNATURE"],
            ],
            [55 * mm, 113 * mm],
        ),
        Spacer(1, 7 * mm),
        callout(
            "PayPal validation boundary",
            "The VPS contains live PayPal credentials and webhook configuration, but no sandbox credentials or standard/referral subscription plan IDs. The live account reports zero products and zero billing plans. Its credentials are not valid in sandbox: the sandbox token endpoint returned HTTP 401 invalid_client. Production billing therefore remains one-time checkout only. Referred customers retain the 20% discount on that flow, while subscription requests return NOT_CONFIGURED. No real money-moving QA was performed without explicit authorization.",
            PALE_AMBER,
            AMBER,
        ),
        PageBreak(),
        p("Deployment record", H1),
        table(
            ["Order", "Completed action", "Evidence"],
            [
                ["1", "Recovered build secrets from the VPS without writing values to source", "Production build passed with the real environment"],
                ["2", "Backed up the current database and source", "Latest snapshot: 19 tables, 5,337 rows, zero failures; source and build rollback archives retained"],
                ["3", "Applied migrations 133 through 136 to the matched Supabase project", "Schema, atomic refund, absolute payment limit, RLS, grant, trigger, and index checks passed"],
                ["4", "Built from a clean worktree based on the production commit", "Type-check, 76 tests, DB self-test, and 200-route build passed"],
                ["5", "Deployed the explicit feature manifest and atomically swapped .next", "PM2 online, health 200, and no post-deploy crash loop"],
                ["6", "Aligned the runtime deployment ID with the build artifact", "Authenticated referral dashboard hydrated with no skeletons"],
                ["7", "Ran live browser, API, CSRF, payout validation, and webhook-signature checks", "All non-money-moving production checks passed"],
            ],
            [16 * mm, 102 * mm, 50 * mm],
        ),
        Spacer(1, 8 * mm),
        callout(
            "Release recommendation",
            "The referral and affiliate release can remain online. Start with a small verified-affiliate cohort and manual PayPal payouts. If Lua Aegis adds subscriptions later, create both standard and discounted PayPal plans in sandbox first, configure their IDs, and run an authorized matrix for first payment, renewal, duplicate webhook, refund, and payout settlement before enabling them in production.",
            PALE_GREEN,
            GREEN,
        ),
        Spacer(1, 10 * mm),
        p("Key implementation files", H2),
        p("<b>Migrations:</b> core/database/migrations/133_affiliate_program.sql through 136_affiliate_absolute_payment_limit.sql<br/><b>Configuration:</b> lib/referral/config.ts<br/><b>Affiliate DAL:</b> core/database/dal/referral_affiliates.ts<br/><b>User APIs:</b> controller/v3/referrals/v3.referral_affiliate.controller.ts<br/><b>Operator API:</b> controller/v3/sync/v3.affiliate.controller.ts<br/><b>Payment webhook:</b> controller/v3/billing/v3.billing_paypal_webhook.controller.ts<br/><b>User dashboard:</b> app/(dashboard)/settings/referral/page.tsx<br/><b>Operator dashboard:</b> app/(dashboard)/sync/affiliate/page.tsx<br/><b>Source tests:</b> test/referral_affiliate.test.ts<br/><b>Database self-test:</b> scripts/__affiliate_db_selftest.mjs"),
    ])
    return story


def main() -> None:
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    document = BaseDocTemplate(
        str(OUTPUT),
        pagesize=A4,
        rightMargin=21 * mm,
        leftMargin=21 * mm,
        topMargin=23 * mm,
        bottomMargin=18 * mm,
        title="Lua Aegis referral and affiliate implementation report",
        author="Lua Aegis engineering",
        subject="BRY-8 implementation and release evidence",
    )
    frame = Frame(document.leftMargin, document.bottomMargin, document.width, document.height, id="body")
    document.addPageTemplates(PageTemplate(id="report", frames=[frame], onPage=header_footer))
    document.build(build_story())
    print(OUTPUT)


if __name__ == "__main__":
    main()
