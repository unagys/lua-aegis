# - rewards hardening report generator. house style: letter, inter, greyscale, rule-only tables,   - \\
# - lower case throughout (see soften()). memorandum form: issue, brief answer, facts, analysis,    - \\
# - conclusion. every number in this report comes from a command run during the work, not an        - \\
# - estimate; the verification table names the command behind each one.                            - \\

import os
import re
import datetime

from reportlab.lib.pagesizes   import LETTER
from reportlab.lib.units       import inch
from reportlab.lib             import colors
from reportlab.lib.styles      import ParagraphStyle
from reportlab.lib.enums       import TA_JUSTIFY
from reportlab.pdfbase         import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen.canvas   import Canvas
from reportlab.platypus        import (SimpleDocTemplate, Paragraph, Spacer, Table,
                                       TableStyle, HRFlowable, KeepTogether)

__here     = os.path.dirname(os.path.abspath(__file__))
__font_dir = os.path.join(__here, "fonts")
__margin_x = 0.9 * inch
__margin_t = 1.0 * inch
__margin_b = 0.85 * inch
__content  = (LETTER[0] - 2 * __margin_x) / inch

__ink   = colors.Color(0.07, 0.07, 0.07)
__mute  = colors.Color(0.42, 0.42, 0.42)
__hair  = colors.Color(0.74, 0.74, 0.74)

__generated = datetime.date.today().isoformat()
GENERATED   = __generated

# - python mangles double-underscore names inside a class body, so the page chrome reads these       - \\
# - single-underscore aliases instead of the module constants above.                                 - \\
CHROME = {"hair": __hair, "mute": __mute, "margin": __margin_x}


def register_fonts():
    """
    @description register the bundled inter family with reportlab, falling back to helvetica.
    @returns {dict} role -> registered font name.
    """

    faces = {
        "body"      : ("inter", "Inter-Regular.ttf", "Helvetica"),
        "medium"    : ("inter-medium", "Inter-Medium.ttf", "Helvetica"),
        "bold"      : ("inter-semibold", "Inter-SemiBold.ttf", "Helvetica-Bold"),
        "italic"    : ("inter-italic", "Inter-Italic.ttf", "Helvetica-Oblique"),
        "bolditalic": ("inter-semibolditalic", "Inter-SemiBoldItalic.ttf", "Helvetica-BoldOblique"),
    }
    picked = {}
    for role, (name, filename, fallback) in faces.items():
        try:
            pdfmetrics.registerFont(TTFont(name, os.path.join(__font_dir, filename)))
            picked[role] = name
        except Exception:
            picked[role] = fallback
    if picked["body"].startswith("inter"):
        pdfmetrics.registerFontFamily(picked["body"], normal=picked["body"], bold=picked["bold"],
                                      italic=picked["italic"], boldItalic=picked["bolditalic"])
    return picked


FONT = register_fonts()


def soften(value):
    """
    @description normalise text for the memorandum: ascii only, lower case only.
    @param {any} value - raw text.
    @returns {str} display-safe text.
    """

    text = str(value)
    swap = {"\u2014": " - ", "\u2013": "-", "\u2011": "-", "\u00b7": " - ", "\u2192": "->",
            "\u2026": "...", "\u00d7": "x", "\u2265": ">=", "\u2264": "<=", "\u2018": "'",
            "\u2019": "'", "\u201c": '"', "\u201d": '"'}
    for bad, good in swap.items():
        text = text.replace(bad, good)
    text = "".join(ch if 32 <= ord(ch) < 127 else " " for ch in text)
    return re.sub(r"\s+", " ", text.lower()).strip()


def esc(value):
    """
    @description soften plus xml escaping, for text handed to a reportlab paragraph.
    @param {any} value - raw text.
    @returns {str} markup-safe text.
    """

    return soften(value).replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


class memo_canvas(Canvas):
    """
    @description canvas that stamps a running head and a page footer on every sheet.
    """

    def __init__(self, *args, **kwargs):

        super().__init__(*args, **kwargs)
        self.__pages = []

    def showPage(self):

        self.__pages.append(dict(self.__dict__))
        self._startPage()

    def save(self):

        total = len(self.__pages)
        for state in self.__pages:
            self.__dict__.update(state)
            self.__chrome(total)
            super().showPage()
        super().save()

    def __chrome(self, total):

        width, height = LETTER
        page = self._pageNumber
        margin = CHROME["margin"]
        self.setStrokeColor(CHROME["hair"])
        self.setLineWidth(0.5)
        self.setFillColor(CHROME["mute"])
        self.setFont(FONT["body"], 7.4)
        if page > 1:
            self.drawString(margin, height - 0.62 * inch, soften("lua aegis - rewards hardening report"))
            self.drawRightString(width - margin, height - 0.62 * inch, soften(GENERATED))
            self.line(margin, height - 0.70 * inch, width - margin, height - 0.70 * inch)
        self.line(margin, 0.62 * inch, width - margin, 0.62 * inch)
        self.drawString(margin, 0.46 * inch, soften("confidential - internal"))
        self.drawRightString(width - margin, 0.46 * inch, soften(f"page {page} of {total}"))


BODY    = ParagraphStyle("body", fontName=FONT["body"], fontSize=9.6, leading=14.2,
                         alignment=TA_JUSTIFY, textColor=__ink, spaceAfter=6)
LEAD    = ParagraphStyle("lead", parent=BODY, fontSize=10.2, leading=15.2, spaceAfter=8)
TITLE   = ParagraphStyle("title", fontName=FONT["bold"], fontSize=17, leading=20,
                         textColor=__ink, spaceAfter=2)
KICKER  = ParagraphStyle("kicker", fontName=FONT["body"], fontSize=8.6, leading=12,
                         textColor=__mute, spaceAfter=0)
SECTION = ParagraphStyle("section", fontName=FONT["bold"], fontSize=10.6, leading=14,
                         textColor=__ink, spaceBefore=16, spaceAfter=5, keepWithNext=1)
MINOR   = ParagraphStyle("minor", fontName=FONT["medium"], fontSize=9.4, leading=13,
                         textColor=__ink, spaceBefore=9, spaceAfter=3, keepWithNext=1)
CAPTION = ParagraphStyle("caption", fontName=FONT["italic"], fontSize=8.0, leading=11,
                         textColor=__mute, spaceBefore=3, spaceAfter=2)
NOTE    = ParagraphStyle("note", fontName=FONT["body"], fontSize=8.2, leading=11.8,
                         textColor=__mute, alignment=TA_JUSTIFY, spaceBefore=5, spaceAfter=2)
CELL    = ParagraphStyle("cell", fontName=FONT["body"], fontSize=8.4, leading=11.4, textColor=__ink)
CELL_HD = ParagraphStyle("cell_head", parent=CELL, fontName=FONT["medium"], textColor=__mute)

STORY    = []
TABLE_NO = {"n": 0}


def say(text, style=BODY):
    """
    @description append a paragraph to the story.
    @param {str} text - paragraph text.
    @param {ParagraphStyle} style - paragraph style.
    @returns {None}
    """

    STORY.append(Paragraph(esc(text), style))


def rule(space_before=4, space_after=8, color=__ink, thickness=0.7):
    """
    @description append a full width hairline.
    @param {float} space_before - leading space in points.
    @param {float} space_after - trailing space in points.
    @param {Color} color - rule colour.
    @param {float} thickness - rule thickness in points.
    @returns {None}
    """

    STORY.append(HRFlowable(width="100%", thickness=thickness, color=color,
                            spaceBefore=space_before, spaceAfter=space_after))


def data_table(header, rows, widths, aligns=None, caption=None, small=False):
    """
    @description build a rule-only table: one hairline under the header, one under the last row.
    @param {list} header - header cells.
    @param {list} rows - body rows.
    @param {list} widths - column widths in inches.
    @param {list} aligns - per column alignment codes.
    @param {str} caption - optional caption carried as the last row so it never orphans.
    @param {bool} small - use the tighter type size.
    @returns {Table}
    """

    size    = 7.9 if small else 8.4
    head_st = ParagraphStyle("h", parent=CELL_HD, fontSize=size, leading=size + 3.0)
    body_st = ParagraphStyle("b", parent=CELL, fontSize=size, leading=size + 3.0)
    aligns  = aligns or ["LEFT"] * len(widths)

    def cell(value, style, align):
        wrapped = ParagraphStyle(f"{style.name}_{align}", parent=style,
                                 alignment={"LEFT": 0, "CENTER": 1, "RIGHT": 2}[align])
        return Paragraph(esc(value), wrapped)

    body  = [[cell(v, head_st, a) for v, a in zip(header, aligns)]]
    body += [[cell(v, body_st, a) for v, a in zip(row, aligns)] for row in rows]
    last  = len(body) - 1
    if caption:
        body.append([Paragraph(esc(caption), CAPTION)] + [""] * (len(widths) - 1))
    table = Table(body, colWidths=[w * inch for w in widths], repeatRows=1, hAlign="LEFT")
    style = [
        ("TOPPADDING",    (0, 0), (-1, -1), 2.6),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 2.6),
        ("LEFTPADDING",   (0, 0), (-1, -1), 0),
        ("RIGHTPADDING",  (0, 0), (-1, -1), 11),
        ("RIGHTPADDING",  (-1, 0), (-1, -1), 0),
        ("VALIGN",        (0, 0), (-1, -1), "TOP"),
        ("LINEBELOW",     (0, 0), (-1, 0), 0.6, __ink),
        ("LINEBELOW",     (0, 1), (-1, last - 1), 0.25, __hair),
        ("LINEBELOW",     (0, last), (-1, last), 0.6, __ink),
    ]
    if caption:
        style += [("SPAN", (0, -1), (-1, -1)),
                  ("TOPPADDING", (0, -1), (-1, -1), 4.5),
                  ("RIGHTPADDING", (0, -1), (-1, -1), 0)]
    table.setStyle(TableStyle(style))
    return table


def add_table(header, rows, widths, aligns=None, caption=None, small=False, heading=None):
    """
    @description append a numbered table, keeping its heading attached to the first rows.
    @param {list} header - header cells.
    @param {list} rows - body rows.
    @param {list} widths - column widths in inches.
    @param {list} aligns - per column alignment codes.
    @param {str} caption - optional caption.
    @param {bool} small - tighter type size.
    @param {str} heading - optional minor heading placed above the table.
    @returns {None}
    """

    TABLE_NO["n"] += 1
    label = f"table {TABLE_NO['n']}. {caption}" if caption else None
    table = data_table(header, rows, widths, aligns, label, small)

    # - only very short tables stay whole. anything longer is allowed to split, otherwise a table that - \\
    # - cannot fit the remaining space pushes itself to the next page and leaves a half-empty one.      - \\
    if len(rows) <= 4:
        block = ([Paragraph(esc(heading), MINOR)] if heading else []) + [table]
        STORY.append(KeepTogether(block))
    else:
        if heading:
            STORY.append(Paragraph(esc(heading), MINOR))
        STORY.append(table)
    STORY.append(Spacer(1, 8))


# - cover - \\

say("lua aegis", KICKER)
say("rewards hardening: ad rewards and invite rewards", TITLE)
say(f"engineering report - fail-closed posture - {__generated}", KICKER)
rule(space_before=10, space_after=12)

say("issue", SECTION)
say("the two reward subsystems both hand out paid access. ad rewards mints a whitelist key after a "
    "visitor walks a chain of third-party ad lockers, and invite rewards pays an inviter for every "
    "invited account that qualifies. the question put to this work was whether either path could be "
    "made to pay out without the work being done, and whether every advertised provider actually "
    "functions. this report records what was found, what was changed, and what remains open.", LEAD)

say("brief answer", SECTION)
say("both paths could. the ad reward flow treated an unreachable provider exactly like a visitor "
    "caught bypassing, which meant a broken publisher token looked like fraud and a real fraud "
    "attempt looked like a broken token; the linkvertise verification endpoint was in that broken "
    "state and no operator signal said so. the invite flow had no reversal at all: an account could "
    "join, trigger the inviter's reward, and leave with the reward already paid. both are now closed. "
    "the provider contract distinguishes three outcomes instead of two, the callback demands fresh "
    "client evidence collected on that specific hop, and a reversal path with clawback now exists on "
    "the invite side. every gate ships enabled, with an escape hatch scoped per reward rather than "
    "globally.", LEAD)

say("and the deeper one, which is not provider-specific: the provider field on a checkpoint decided how "
    "a completion would be verified, but nothing checked that the saved locker url belonged to that "
    "provider. for the five integrations that have no completion api - lockr and the four shorteners - "
    "that made the field a label: a url pointing anywhere, including straight back at our own callback, "
    "would have satisfied the checkpoint with no locker in the loop. that is now rejected at save time "
    "and re-checked by the connection test for rows saved earlier. alongside it, the per-hop dwell "
    "measurement was a flat five seconds for every provider, work.ink was reading the address and mint "
    "time of each token and discarding both, and a lootlabs postback needed no evidence that the visitor "
    "was ever dispatched to a lootlabs locker.", LEAD)

say("the false-positive incident", SECTION)
say("partway through this work a paying customer reported the opposite failure to the one being hunted: "
    "honest visitors on a shrtfly reward were shown the bypass panel on every attempt. the screenshot "
    "showed a mobile in-app browser. five separate causes were capable of producing that, and each was "
    "corrected rather than argued with. this section is recorded before the rest because a gate that "
    "blocks real customers is not a security win, it is an outage with a security-shaped error "
    "message.", LEAD)

add_table(
    ["cause", "why it fired on honest traffic", "what changed"],
    [
        ["navigation provenance treated an absent header as proof",
         "a trust-redirect callback was blocked whenever sec-fetch-site was anything other than cross-site, "
         "and older mobile in-app webviews, some proxies and some content delivery layers omit that header "
         "entirely. an omitted header describes the client, not the visitor, so the gate fired on every "
         "attempt from those devices",
         "only values the browser actively set now block: a no-initiator navigation, a same-origin jump "
         "straight to the callback, or a known unlocker referer. an absent header is recorded for review "
         "and can be promoted to a block by an owner who serves a desktop-only audience"],
        ["a guessed referer allowlist was switched to enforcing",
         "four shortener domains had been added to the provider referer allowlist and the tier was left "
         "enforcing by default. a shortener frequently issues its final hop from a rotating ad-network "
         "host rather than its own apex, so the allowlist rejected completions that were entirely genuine",
         "the four unconfirmed entries were removed and the tier returned to log-only. it becomes a block "
         "only after real referer hosts are read off verbose signal traffic and an owner opts in"],
        ["a missing client attestation was a block",
         "the client posts its pre-hop attestation as a best-effort beacon on the way out to the provider. "
         "a webview, a content blocker or a flaky mobile network drops that request without any bypass "
         "involved, and the callback then had no record to find",
         "positive evidence blocks and absent evidence does not: a record that reports a webdriver or a "
         "userscript still fails closed, a missing record is logged. strict mode remains available"],
        ["the trust-tier dwell floor sat on top of a common shortener timing",
         "twenty seconds is exactly what a two-page shortener with two ten-second counters produces, so "
         "the floor was deciding honest completions on network jitter",
         "lowered to twelve seconds. the floor only has to make an instant machine hop impossible; the "
         "aggregate velocity check is the wide net"],
        ["every block wore the same accusation",
         "an expired session, a device switch, a roaming phone and a dropped browser check all bounced to "
         "the bypassing-detected panel, so a visitor with an ordinary problem was told they had cheated",
         "the blocking probe now selects the visitor-facing message. only probes that actually observed "
         "tampering keep the accusation; the rest name the cause and say whether retrying helps"],
    ],
    [1.35, 2.6, 2.75],
    caption="the block behaviour for genuine bypass attempts is unchanged in all five rows. what changed "
            "is which inputs are allowed to reach that conclusion, and what the visitor is told.",
)

say("two of these five were introduced by this hardening work itself, which is the honest reading: an "
    "aggressive fail-closed posture applied to a signal that is not always present converts absence into "
    "guilt. the rule adopted going forward is that a gate may only fail closed on evidence the client "
    "actively produced, and the provenance decision now lives in its own function so that rule can be "
    "asserted directly rather than reasoned about.", BODY)

say("scope and method", SECTION)
say("scope covers the ad reward visitor flow, the eight provider integrations exposed to owners, the "
    "server-side bypass probes, and the invite reward economy including wallet, ledger and payout. "
    "the work began with read-only verification: each provider endpoint was called directly with "
    "throwaway credentials to observe its real reply, the public reward surfaces were opened in a "
    "browser, and the invite qualify and payout routines were read line by line. only after that did "
    "any code change. no database migration has been applied; that step is left to the operator and "
    "is described at the end of this report.", BODY)

# - findings - \\

say("what the pre-work verification found", SECTION)
say("the provider probes were the most useful hour of the work. they replaced an assumption held in "
    "the code comments with a measurement, and one of those measurements was wrong in a way that had "
    "been silently costing completions.", BODY)

add_table(
    ["subject", "observed", "consequence"],
    [
        ["linkvertise anti-bypass endpoint",
         "answers 302 to the publisher homepage; an unknown route under the same prefix answers 403, so the route exists",
         "the adapter followed the redirect, received html, and classified it as an unexpected body - so a bad token was never reported as a bad token"],
        ["work.ink token check",
         "answers 200 with a valid flag of false for a throwaway token",
         "contract intact; no change needed beyond the new three-state result"],
        ["lootlabs url encryptor",
         "answers 401 for an invalid token",
         "contract intact; usable as an owner-facing credential test"],
        ["lockr and the four shortener integrations",
         "no completion verification api exists at all",
         "the built-in probes and the minimum-time floor are the only gate for these providers"],
        ["locker url against provider",
         "nothing checked that the saved url belonged to the provider it was filed under",
         "a trust-redirect checkpoint could be pointed at any url, including one that bounces to our own callback - a free key with no locker involved"],
        ["per-hop dwell",
         "a flat five seconds for every provider; the other two time probes measure from session start, so every hop after the first satisfies them for free",
         "the only per-checkpoint timing gate was set at a value an automated hop clears comfortably, and it was the same for providers that prove nothing as for providers that prove everything"],
        ["work.ink token metadata",
         "the api returns the address the token was minted for and when; both were read and thrown away",
         "a captured token stayed usable from another machine for as long as the publisher's expiry allowed"],
        ["lootlabs postback",
         "bound to owner and to a live click, but not to any evidence that the click had been dispatched to a lootlabs locker",
         "a leaked postback token let somebody start a flow on that owner's reward and immediately post their own completion"],
        ["rinku.pro and bstshrt adapters",
         "verification returned a hard failure unconditionally; absent from the owner dropdown but reachable from stored rows",
         "any surviving checkpoint on these providers blocked every visitor with no diagnostic"],
        ["callback error responses",
         "a top-level browser navigation to the callback path received raw json",
         "visitors hit a dead end instead of a page that lets them restart"],
        ["invite attribution reversal",
         "the reversed status exists in the schema and nothing in the codebase ever writes it",
         "join, qualify and leave was free; the inviter kept the payout"],
        ["shortjambo domain",
         "did not resolve during the probe",
         "the integration may be dead; the new connection test surfaces this to the owner"],
    ],
    [1.5, 2.6, 2.6],
    caption="findings from read-only verification performed before any code change.",
)

# - ad rewards changes - \\

say("changes: ad rewards", SECTION)

say("provider result contract", MINOR)
say("verification used to answer yes or no. it now answers verified, rejected, or unavailable. "
    "rejected means the provider actively said the completion was not valid. unavailable means no "
    "usable answer arrived at all: a timeout, a non-success status, a redirect, or a body that does "
    "not match the documented shape. both refuse to mint a key, but unavailable no longer marks the "
    "visitor session as blocked, so an honest visitor can retry the moment the owner fixes the "
    "setup. a missing provider token and a missing callback hash are both reported as unavailable "
    "for the same reason: they are owner configuration gaps, and calling them bypass attempts is how "
    "paying users end up blacklisted.", BODY)

say("linkvertise", MINOR)
say("redirects are no longer followed, any status at or above three hundred is treated as "
    "unavailable, and only the three documented reply bodies are accepted as an answer. this is the "
    "fix for the measured defect above.", BODY)

say("owner-facing connection test", MINOR)
say("each adapter can now expose a connection test, reachable from the checkpoint editor. it probes "
    "the provider with throwaway input and never touches reward state. for linkvertise the test is "
    "diagnostic rather than binary: because a throwaway hash can never be valid, the kind of "
    "rejection returned tells the owner whether the token is wrong or whether the provider contract "
    "has moved. work.ink additionally checks that the saved link carries the token placeholder, "
    "without which verification silently cannot run. the trust-redirect providers are tested by "
    "resolving the locker link, which is the only failure mode they have.", BODY)

say("client attestation replayed at the callback", MINOR)
say("the fingerprint collected when a visitor first lands is a single snapshot taken before they have "
    "been anywhere, so a bypass tool that stays dormant through it passes untouched. the landing page "
    "now re-runs a small probe set immediately before each hop out to a provider and posts the result "
    "to the server, where it is stored against that visitor session and that specific checkpoint, "
    "bound to the network prefix and browser class that produced it. a new hard probe refuses the "
    "callback when no such record exists, when the record is bound to a different network or browser, "
    "or when it reported an automation driver or a userscript manager. the client can lie about what "
    "it saw; what it cannot do is produce a record for a session cookie it does not hold, from a "
    "different machine. that is what makes captured-tuple replay fail.", BODY)

say("timing floors", MINOR)
say("the minimum time on a provider rose from two seconds to five, which is below any real locker "
    "round trip and above the noise of an automated hop. the completion floor at the end of the chain "
    "now applies per checkpoint instead of all or nothing per reward: twenty-five seconds for a "
    "checkpoint with no provider-side proof, ten for one that has proof. previously a mixed chain let "
    "the verified legs contribute nothing at all to the required elapsed time.", BODY)

say("locker url bound to its provider", MINOR)
say("saving a checkpoint now rejects a locker url whose host is not one of the provider's real domains, "
    "and rejects anything that is not an http or https url at all. the check runs against the state the "
    "visitor would actually walk, so switching provider without touching the url is caught as readily as "
    "the reverse. the connection test repeats the same check, which is how an owner learns about a row "
    "saved before the gate existed. this is the change that matters most for lockr and the shorteners: "
    "for them the url is the entire integration, so binding it to the provider removes the only way a "
    "checkpoint could look complete without a locker ever loading.", BODY)

say("per-hop dwell, tiered by evidence", MINOR)
say("the dispatch record written just before each hop out is the only per-checkpoint timing measurement "
    "in the system - the other two time probes and the completion floor all measure from the start of "
    "the session or across the whole chain. it now carries two tiers. a provider that returns a proof a "
    "replayer cannot forge keeps a short floor, because the proof is the evidence and the dwell is only a "
    "sanity check. a trust-redirect provider gets the long floor, because for those the dwell is the "
    "closest thing to evidence that a locker was walked at all.", BODY)

say("lootlabs", MINOR)
say("a postback is now refused unless the visitor is sitting on a lootlabs checkpoint of that reward, "
    "proven by the dispatch record only our own step handler writes. the owner and live-click checks "
    "already blocked cross-owner forgery; this closes the owner's own rewards against a leaked postback "
    "token, which is the realistic leak path because the token is pasted into a third-party dashboard "
    "and displayed in ours. a redis outage degrades to the previous behaviour rather than dropping real "
    "postbacks. separately, a missing encrypted destination is no longer a silent note in a log the "
    "production build strips - it is reported at error level and surfaced as its own line in the "
    "connection test, because without it visitors follow whatever destination the lootlabs dashboard "
    "holds rather than our callback.", BODY)

say("work.ink", MINOR)
say("the address and mint time the api already returns are now used. a token minted for a different "
    "network prefix is rejected, and one older than our own fifteen-minute ceiling is rejected even if "
    "the publisher's expiry is longer. the connection test also checks that the saved link still carries "
    "the token placeholder, without which work.ink sends nothing back and verification silently cannot "
    "run.", BODY)

say("retired integrations and public error pages", MINOR)
say("the two dead adapters are gone from the type union, the registry and the owner dropdown. stored "
    "rows that still name them are answered with a dedicated retired code and an explanation in the "
    "checkpoint editor, rather than an internal error. errors on the public callback and postback "
    "paths now redirect a browser navigation to the themed reward page carrying an error code, while "
    "programmatic callers keep the json envelope.", BODY)

# - invite rewards changes - \\

say("changes: invite rewards", SECTION)

say("reversal and clawback", MINOR)
say("a new migration adds the reversal path the economy never had. reversing a qualified attribution "
    "marks it reversed with a reason, debits the inviter wallet by the amount actually recorded in "
    "the ledger, writes a clawback entry under an idempotency key derived from the attribution, and "
    "releases the reserved budget. the wallet is never driven negative: whatever the inviter already "
    "spent is parked as a deficit and absorbed by their next earning. for the whitelist-days reward "
    "type the granted days are taken back off the extended key with a floor at the present moment, so "
    "a reversal can shorten a key but never retroactively expire one. reversal only applies inside "
    "the maturation window, so an inviter who legitimately held a reward past the hold is not "
    "punished for an invitee who leaves months later.", BODY)

say("triggers", MINOR)
say("the customer-facing bot now reports member departures and bans, which drives the reversal. the "
    "endpoint is idempotent by construction, so a duplicated discord event costs nothing and the bot "
    "needs no deduplication of its own.", BODY)

say("farm caps", MINOR)
say("two caps were added inside the atomic qualify routine, both of which degrade the payout to zero "
    "rather than rejecting the attribution, because the invited account has done nothing wrong. the "
    "cluster cap counts qualified invitees that share a machine identity or a network prefix with the "
    "same inviter, which is the signature of one person cycling alternate accounts. the velocity cap "
    "counts qualified invites per hour for one inviter, because a burst is a script rather than a "
    "community. the machine identity used is the hardware identifier already bound at first "
    "execution, so the cluster cap is meaningful in the mode that qualifies on execution and inert in "
    "the modes that never see the invitee's device.", BODY)

say("cash guardrails", MINOR)
say("payouts now refuse to be enabled without a positive budget cap and a maturation hold of at "
    "least seven days, because a reversal cannot pull money back out of somebody's bank account. the "
    "join qualification mode is locked out of cash and payouts entirely: it pays the instant an "
    "account joins a server and never observes the invitee's device, so it cannot tell alternate "
    "accounts apart. finally, reward fulfilment is awaited rather than fired and forgotten, so an "
    "invite that fails to pay is logged instead of disappearing into an unhandled rejection.", BODY)

# - provider matrix - \\

say("provider status after the change", SECTION)

add_table(
    ["provider", "verification model", "hardening applied", "connection test covers"],
    [
        ["linkvertise", "callback hash against the publisher api",
         "redirects not followed, only documented reply bodies accepted, host bound, three-state result",
         "verified live: link domain passed, the anti-bypass endpoint reported a redirect instead of a verdict"],
        ["work.ink", "callback token exchange",
         "token bound to the minting address, own fifteen-minute age ceiling, host bound, three-state result",
         "verified live: link domain passed, the missing token placeholder was flagged, the endpoint rejected a fabricated token"],
        ["lootlabs", "server to server postback",
         "postback requires a live lootlabs dispatch, missing encrypted destination reported at error level, host bound",
         "verified live: link domain passed, postback off, no encrypted destination and no api token all reported separately"],
        ["lockr", "trust the redirect",
         "host bound, longer per-hop dwell tier, navigation provenance on browser-set values only",
         "verified live: link domain passed, locker link reported live, absence of an api stated plainly"],
        ["shrtfly", "trust the redirect",
         "host bound, longer per-hop dwell tier, navigation provenance on browser-set values only",
         "verified live: link domain passed, a fabricated locker path was correctly reported as a dead page"],
        ["shortjambo", "trust the redirect",
         "host bound, longer per-hop dwell tier; the domain still does not resolve",
         "verified live: link domain passed, locker link unreachable - the integration looks dead"],
        ["cuty.io", "trust the redirect",
         "host bound, longer per-hop dwell tier, navigation provenance on browser-set values only",
         "verified live: link domain passed, locker link reported live"],
        ["shrinkearn", "trust the redirect",
         "host bound, longer per-hop dwell tier, navigation provenance on browser-set values only",
         "verified live: link domain passed, locker link reported live"],
        ["rinku.pro", "never implemented", "retired from the union, registry and dropdown", "reports the retirement to the owner"],
        ["bstshrt",   "never implemented", "retired from the union, registry and dropdown", "reports the retirement to the owner"],
        ["demo",      "automatic pass",    "refused in production builds", "not applicable"],
    ],
    [0.95, 1.35, 2.2, 2.2],
    caption="every row in the connection test column was exercised through the dashboard in a browser "
            "during this work, not inferred. the five trust-redirect integrations have no provider-side "
            "proof; for those the built-in probes, the host binding and the dwell tier are the whole "
            "gate. every row also gains the three-state verification result and the client attestation "
            "probe.",
)

# - verification - \\

say("verification", SECTION)
say("every claim below was produced by running the command named beside it, in the repository, during "
    "this work. nothing in this table is projected.", BODY)

add_table(
    ["check", "command", "result"],
    [
        ["dashboard and public app types", "npx tsc --noemit -p tsconfig.json", "zero errors"],
        ["customer bot types",             "npx tsc --noemit -p tsconfig.json in the user bot package", "zero errors"],
        ["lint",                           "npm run lint", "zero errors; three hundred and fourteen pre-existing warnings, none introduced by this work"],
        ["provider contract suite",        "npm run rewards-selftest", "sixty-one assertions passed, zero failed"],
        ["provenance regression assertions", "npm run rewards-selftest", "an absent sec-fetch-site does not block; a pasted callback, an in-page jump and an unlocker referer all still do"],
        ["visitor message routing",         "npm run rewards-selftest", "a missing browser check reads as a retry, a reported webdriver still reads as a bypass"],
        ["provider connection tests",       "eight checkpoints created and tested through the dashboard", "all eight answered; linkvertise reported the redirect defect and work.ink rejected a fabricated token"],
        ["retired providers absent from the ui", "provider dropdown opened in a browser", "eight live providers plus demo; rinku.pro and bstshrt no longer offered"],
        ["visitor error panels",            "each error code opened on a live reward page", "each code renders its own heading and guidance; only a genuine bypass shows the bypassing-detected panel"],
        ["mobile rendering",                "the same panels at a three hundred and ninety point viewport", "layout holds, copy is legible, no overflow"],
        ["new attestation route",          "post to the reward attestation path", "answers not-found for an unknown reward, so the route is wired and the envelope is correct"],
        ["new signal summary route",       "get on the reward signals path", "answers unauthorised, so the owner gate holds"],
        ["new connection test route",      "post on the checkpoint self-test path", "answers unauthorised, so the owner gate holds"],
        ["new invite reversal route",      "post on the project invite reversal path", "answers unauthorised, so the bot key gate holds"],
        ["callback error page",            "get the callback path with a browser accept header", "redirects to the themed reward not-found page carrying an error code"],
        ["callback error envelope",        "get the callback path with a json accept header", "still answers a json not-found, so machine callers are unaffected"],
        ["dashboard render",               "reward overview opened in a browser", "renders fully with no console errors"],
    ],
    [1.5, 2.4, 2.8],
    caption="verification performed during the work. the self-test suite drives the real adapters "
            "against a throwaway local server, so it needs no publisher account and writes nothing.",
)

say("what the provider suite actually asserts", MINOR)
say("the suite stands a small local server in front of the real adapter and makes it answer each "
    "reply shape in turn. it asserts that a success body verifies, that an explicit denial is "
    "reported as a rejection, and that an invalid token, a redirect, a server error and an html body "
    "are each reported as unavailable rather than as a rejection. it then asserts that the connection "
    "test names a bad token as a token problem and a redirect as contract drift, that the retired "
    "identifiers resolve to no adapter while a live one still resolves, that a trust-redirect "
    "provider passes by trust and that its connection test tells a live locker link from a dead one.", BODY)

say("it also covers the two provider-wide additions. for host binding it asserts that an apex domain "
    "and a subdomain are accepted, that a foreign host, a lookalike host, a javascript url and an "
    "unparseable string are all rejected, that one shortener cannot stand in for another, that an empty "
    "url is left to the other validators, and that a provider with no domain list is not host-checked. "
    "for work.ink it asserts that a fresh token minted for the same address verifies, that a token "
    "minted for another address and a token past our age ceiling are both rejected, and that an outage "
    "is still reported as unavailable rather than as a rejection.", BODY)

say("the suite requires the environment file: several modules in the import chain validate environment "
    "variables at module scope, so a bare invocation dies before the first assertion. no environment "
    "value is used as test input - the session secret only has to exist so address hashing produces the "
    "same value on both sides of a comparison.", NOTE)

# - residual risk - \\

say("residual risk and open items", SECTION)
say("three things are deliberately unfinished, and one carries a real false-positive risk that "
    "deserves the operator's attention before heavy traffic.", BODY)

add_table(
    ["item", "state", "what it needs"],
    [
        ["database migration",
         "written, not applied",
         "take a logical snapshot first, confirm the snapshot directory exists, then apply. the changes are additive and the previous two-argument qualify routine is kept as a delegate, but the routine body is rewritten, so a snapshot is not optional"],
        ["shortener referer allowlist",
         "populated from direct domain checks, not from live traffic",
         "the provenance tier that uses it enforces by default. if a shortener redirects through a host that is not on the list, real visitors are blocked. confirm the observed referer hosts with verbose signal logging before opening the funnel wide"],
        ["locker host allowlist",
         "populated from published and observed domains",
         "these providers rotate alias domains for reputation reasons. a legitimate new alias would be rejected at save time until it is added, which is a visible and immediately fixable failure rather than a silent one - but it does mean the list needs a look whenever a provider announces a new domain"],
        ["bypass signal panel",
         "endpoint complete, no interface",
         "the endpoint returns per-probe counts and a block rate for the last twenty-four hours; it needs a flat list rendered in the reward editor"],
        ["live provider round trips",
         "not performed",
         "no real publisher tokens were available. each provider needs one manual completion with a real account before broad launch"],
        ["database-backed scenarios",
         "not run",
         "replay, timing floor and invite reversal assertions write rows, so they belong against a disposable project rather than the live database"],
    ],
    [1.35, 1.4, 3.95],
    caption="open items at the end of this work, with the action each one needs.",
)

# - migration procedure - \\

say("applying the migration", SECTION)
say("the invite reversal migration is the only step in this work that touches stored data, and it is "
    "left to the operator on purpose. take a logical snapshot first using the project backup script, "
    "confirm that the timestamped snapshot directory was created, and only then run the migration. it "
    "adds four nullable columns to the attribution table, one defaulted counter to the wallet table, "
    "two defaulted caps to the configuration table, two indexes, one new reversal routine, and a "
    "rewritten qualify routine whose previous signature survives as a thin delegate. no column is "
    "dropped and no existing row is rewritten, so a rollback is a matter of restoring the previous "
    "routine definitions.", BODY)

# - inventory - \\

say("where the changes live", SECTION)
say("the inventory below is for the reviewer rather than the operator: it names the file that owns "
    "each behaviour described above, so a change can be read in one place instead of being traced "
    "through the call chain.", BODY)

add_table(
    ["area", "file", "what it owns"],
    [
        ["provider contract", "core/integrations/rewards/types.ts", "the three-state verification result, the connection-test shapes, and the adapter interface"],
        ["provider registry", "core/integrations/rewards/index.ts", "adapter lookup and the retired-integration list"],
        ["locker host binding", "core/integrations/rewards/link_host.ts", "the per-provider domain allowlist check used by both the save path and the connection tests"],
        ["linkvertise", "core/integrations/rewards/providers/linkvertise.ts", "the hardened endpoint call and the diagnostic connection test"],
        ["trust redirect", "core/integrations/rewards/providers/_trust_redirect.ts", "the shared locker-link probe used by the shorteners and lockr"],
        ["client attestation", "core/security/reward_attest.ts", "the attestation record, its binding material and its lifetime"],
        ["client probes", "app/ad-reward/[slug]/_attest.ts", "the pre-hop probe set and the post to the server"],
        ["bypass probes", "core/security/userscript_defense.ts", "the probe set including the new attestation probe and the raised timing floors"],
        ["visitor flow", "controller/v3/rewards/v3.rewards_public.controller.ts", "the callback decision, the attestation endpoint, the completion floor and the public error responses"],
        ["owner surface", "controller/v3/rewards/v3.rewards_crud.controller.ts", "the connection test endpoint and the bypass signal summary"],
        ["checkpoint editor", "app/(dashboard)/rewards/elements/edit_checkpoint_modal.tsx", "the connection test control, its result list and the retirement notice"],
        ["invite schema", "core/database/migrations/131_invite_reversal.sql", "the reversal routine, the clawback deficit and the two farm caps"],
        ["invite fulfilment", "controller/v3/invites/_invite_common.ts", "awaited qualification, cap logging and the reversal helper"],
        ["invite reversal api", "controller/v3/invites/v3.invite_reverse.controller.ts", "the bot-facing reversal endpoint"],
        ["invite configuration", "controller/v3/invites/v3.invite_config.controller.ts", "the payout guardrails and the join-mode restriction"],
        ["bot triggers", "lua-aegis-user-bot/src/shared/managers/invite_tracker.manager.ts", "the departure and ban listeners that drive reversal"],
        ["provider suite", "scripts/__rewards_deep_selftest.ts", "the contract assertions and the throwaway provider server"],
    ],
    [1.25, 2.6, 2.85],
    caption="file inventory for review. paths are relative to the dashboard package unless stated.",
)

# - conclusion - \\

say("conclusion", SECTION)
say("the reward subsystems were not insecure through absence of effort; they were insecure at their "
    "edges. the ad reward flow had a strong probe layer whose evidence was collected too early to "
    "catch a patient attacker, and a provider contract too coarse to tell a broken integration from a "
    "dishonest visitor. the invite economy was atomic and idempotent in the direction of paying out, "
    "and had no direction at all for taking back. the changes in this report close both edges and, "
    "just as importantly, give the owner a way to see which of the two is happening: a connection "
    "test that names the real fault, and a block counter that shows whether the gates are catching "
    "fraud or catching customers. what is left is operational rather than architectural - one "
    "migration to apply under snapshot, one allowlist to confirm against real traffic, and one round "
    "of live provider completions.", LEAD)

say("one theme is worth stating plainly, because it shaped most of this work. the weakest integrations "
    "were not the ones with a complicated api; they were the ones with no api at all. lockr and the four "
    "shorteners return nothing a server can check, so every gate protecting them has to be something we "
    "hold ourselves: the url is bound to the provider's domains, the hop carries the long dwell tier, "
    "the navigation provenance is enforced, and the client attests immediately before leaving. the "
    "providers that do return a proof were hardened by using the proof more completely - the address and "
    "mint time work.ink already sent, the dispatch record lootlabs never had to prove. neither class was "
    "left resting on the assumption that the provider would do the work for us.", LEAD)

rule(space_before=12, space_after=8)
say("all figures in this report are outputs of commands executed during the work described. the "
    "provider observations were taken by calling each provider directly with throwaway credentials "
    "and are dated to the day of this report; provider behaviour can change without notice, which is "
    "the reason the connection test exists. lower case throughout is the house convention for these "
    "memoranda and applies to configuration identifiers as well as prose. "
    f"generated {__generated}.", NOTE)


# - build - \\

PDF_PATH = os.environ.get("AEGIS_REWARDS_REPORT_PDF") or os.path.join(
    __here, "..", "..", "..", "LuaAegis_Rewards_Hardening_Report.pdf")
PDF_PATH = os.path.abspath(PDF_PATH)

doc = SimpleDocTemplate(PDF_PATH, pagesize=LETTER, topMargin=__margin_t, bottomMargin=__margin_b,
                        leftMargin=__margin_x, rightMargin=__margin_x,
                        title="lua aegis rewards hardening report", author="lua aegis engineering",
                        subject="ad rewards and invite rewards: fail-closed hardening, verification and open items")
doc.build(STORY, canvasmaker=memo_canvas)
print("[ - REWARDS REPORT - ] pdf ->", PDF_PATH, os.path.getsize(PDF_PATH), "bytes")
